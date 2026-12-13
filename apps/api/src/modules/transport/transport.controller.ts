import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { addDays, dateOnly } from '../../common/dates.js';
import { guardPrisma } from '../../common/errors.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb, inSequence, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { FeesService } from '../fees/fees.service.js';
import { AssignDto, CreateRouteDto, CreateVehicleDto, ReplaceStopsDto, RiderQueryDto, StopDto, UpdateRouteDto, UpdateVehicleDto } from './dto.js';

const VEHICLE_SELECT = {
  id: true, registrationNumber: true, capacity: true, driverName: true, driverPhone: true, attendantName: true, attendantPhone: true,
  insuranceValidTill: true, fitnessValidTill: true, isActive: true,
} satisfies Prisma.TransportVehicleSelect;

const STOP_SELECT = { id: true, name: true, sequence: true, pickupTime: true, dropTime: true, termFeePaise: true } satisfies Prisma.TransportStopSelect;

const RIDER_SELECT = {
  id: true,
  student: {
    select: {
      id: true, firstName: true, lastName: true, admissionNumber: true,
      enrollments: { where: { status: 'ACTIVE', academicYear: { isCurrent: true } }, select: { section: { select: { id: true, name: true, grade: { select: { name: true } } } } } },
      guardians: { where: { isPrimary: true }, select: { guardian: { select: { fullName: true, phone: true } } } },
    },
  },
  route: { select: { id: true, code: true, name: true } },
  stop: { select: STOP_SELECT },
} satisfies Prisma.TransportAssignmentSelect;
type RiderRow = Prisma.TransportAssignmentGetPayload<{ select: typeof RIDER_SELECT }>;

function presentRider(r: RiderRow) {
  const sec = r.student.enrollments[0]?.section;
  return {
    id: r.id, route: r.route, stop: r.stop,
    student: { id: r.student.id, name: [r.student.firstName, r.student.lastName].filter(Boolean).join(' '), admissionNumber: r.student.admissionNumber, section: sec ? `${sec.grade.name} ${sec.name}` : null },
    guardian: r.student.guardians[0]?.guardian ?? null,
  };
}

/**
 * School transport: vehicles (with document expiry), routes with ordered stops,
 * and each student's seat for the year. Seats on a route never exceed its
 * vehicle's capacity. Families see their own child's bus, stop and timings.
 */
@ApiTags('Transport')
@ApiCookieAuth()
@Controller('transport')
export class TransportController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService, private readonly fees: FeesService) {}

  // ───────── Vehicles ─────────
  @Get('vehicles')
  @RequirePermissions('transport:read')
  vehicles(@CurrentSchoolActor() a: SchoolActor) {
    this.scope.requireAll(a, 'transport:read');
    return this.db.run(async (tx) => {
      const rows = await tx.transportVehicle.findMany({ select: { ...VEHICLE_SELECT, routes: { select: { id: true, code: true, name: true } } }, orderBy: [{ isActive: 'desc' }, { registrationNumber: 'asc' }] });
      const today = await this.settings.today(a.schoolId);
      return rows.map((v) => ({ ...v, alerts: this.documentAlerts(v, today) }));
    });
  }

  @Post('vehicles')
  @RequirePermissions('transport:manage')
  createVehicle(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateVehicleDto) {
    this.scope.requireAll(a, 'transport:manage');
    return this.db.run(async (tx) => {
      const v = await guardPrisma(tx.transportVehicle.create({ data: { schoolId: a.schoolId, ...dto, ...this.vehicleDates(dto) }, select: VEHICLE_SELECT }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'transport.vehicle_added', entityType: 'transport_vehicle', entityId: v.id });
      return v;
    });
  }

  @Patch('vehicles/:id')
  @RequirePermissions('transport:manage')
  updateVehicle(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleDto) {
    this.scope.requireAll(a, 'transport:manage');
    return this.db.run(async (tx) => {
      if (dto.capacity !== undefined) {
        const busiest = await this.busiestRouteOn(tx, id);
        if (busiest > dto.capacity) throw new ConflictException(`A route on this vehicle has ${busiest} students; the capacity cannot be lower`);
      }
      const v = await guardPrisma(tx.transportVehicle.update({ where: { id }, data: { ...dto, ...this.vehicleDates(dto) }, select: VEHICLE_SELECT }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'transport.vehicle_updated', entityType: 'transport_vehicle', entityId: id, metadata: { ...dto } });
      return v;
    });
  }

  // ───────── Routes and stops ─────────
  @Get('routes')
  @RequirePermissions('transport:read')
  @ApiOperation({ summary: 'Routes with their vehicle, stops and seats taken this year' })
  routes(@CurrentSchoolActor() a: SchoolActor) {
    this.scope.requireAll(a, 'transport:read');
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, false);
      const rows = await tx.transportRoute.findMany({
        orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
        select: {
          id: true, code: true, name: true, isActive: true, termFeePaise: true, vehicle: { select: VEHICLE_SELECT },
          stops: { select: { ...STOP_SELECT, _count: { select: { assignments: year ? { where: { academicYearId: year.id } } : true } } }, orderBy: { sequence: 'asc' } },
          _count: { select: { assignments: year ? { where: { academicYearId: year.id } } : true } },
        },
      });
      return rows.map(({ _count, stops, ...r }) => ({
        ...r, riders: _count.assignments, seats: r.vehicle?.capacity ?? 0,
        stops: stops.map(({ _count: c, ...s }) => ({ ...s, riders: c.assignments })),
      }));
    });
  }

  @Get('routes/:id')
  @RequirePermissions('transport:read')
  route(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'transport:read');
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, false);
      const r = await tx.transportRoute.findUnique({ where: { id }, select: { id: true, code: true, name: true, isActive: true, termFeePaise: true, vehicle: { select: VEHICLE_SELECT }, stops: { select: STOP_SELECT, orderBy: { sequence: 'asc' } } } });
      if (!r) throw new NotFoundException('Route not found');
      const riders = year ? await tx.transportAssignment.findMany({ where: { routeId: id, academicYearId: year.id }, select: RIDER_SELECT, orderBy: [{ stop: { sequence: 'asc' } }, { student: { firstName: 'asc' } }] }) : [];
      return { ...r, riders: riders.map(presentRider) };
    });
  }

  @Post('routes')
  @RequirePermissions('transport:manage')
  createRoute(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateRouteDto) {
    this.scope.requireAll(a, 'transport:manage');
    return this.db.run(async (tx) => {
      if (dto.vehicleId) await this.activeVehicle(tx, dto.vehicleId);
      const r = await guardPrisma(tx.transportRoute.create({ data: { schoolId: a.schoolId, code: dto.code, name: dto.name, vehicleId: dto.vehicleId, termFeePaise: dto.termFeePaise ?? 0 } }));
      if (dto.stops?.length) await this.writeStops(tx, a, r.id, dto.stops);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'transport.route_added', entityType: 'transport_route', entityId: r.id });
      return tx.transportRoute.findUniqueOrThrow({ where: { id: r.id }, select: { id: true, code: true, name: true, isActive: true, termFeePaise: true, vehicle: { select: VEHICLE_SELECT }, stops: { select: STOP_SELECT, orderBy: { sequence: 'asc' } } } });
    });
  }

  @Patch('routes/:id')
  @RequirePermissions('transport:manage')
  @ApiOperation({ summary: 'Rename, change the vehicle (it must seat everyone on the route) or close a route' })
  updateRoute(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRouteDto) {
    this.scope.requireAll(a, 'transport:manage');
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, false);
      const riders = year ? await tx.transportAssignment.count({ where: { routeId: id, academicYearId: year.id } }) : 0;
      if (dto.vehicleId) {
        const v = await this.activeVehicle(tx, dto.vehicleId);
        if (v.capacity < riders) throw new ConflictException(`This route has ${riders} students but ${v.registrationNumber} seats ${v.capacity}`);
      }
      if (dto.isActive === false && riders) throw new ConflictException(`Move the ${riders} students on this route first`);
      const r = await guardPrisma(tx.transportRoute.update({ where: { id }, data: dto }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'transport.route_updated', entityType: 'transport_route', entityId: id, metadata: { ...dto } });
      return r;
    });
  }

  @Put('routes/:id/stops')
  @RequirePermissions('transport:manage')
  @ApiOperation({ summary: 'Replace the stops of a route, in order. A stop with students on it cannot be removed.' })
  replaceStops(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplaceStopsDto) {
    this.scope.requireAll(a, 'transport:manage');
    return this.db.run(async (tx) => {
      if (!(await tx.transportRoute.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Route not found');
      await this.writeStops(tx, a, id, dto.stops);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'transport.stops_updated', entityType: 'transport_route', entityId: id, metadata: { stops: dto.stops.length } });
      return tx.transportStop.findMany({ where: { routeId: id }, select: STOP_SELECT, orderBy: { sequence: 'asc' } });
    });
  }

  // ───────── Seats ─────────
  @Get('riders')
  @RequirePermissions('transport:read')
  @ApiOperation({ summary: 'Students using school transport this year (teachers see their own classes)' })
  riders(@CurrentSchoolActor() a: SchoolActor, @Query() q: RiderQueryDto) {
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, false);
      if (!year) return [];
      const rows = await tx.transportAssignment.findMany({
        where: {
          AND: [
            { academicYearId: year.id }, { student: this.scope.studentWhere(a, 'transport:read') },
            q.routeId ? { routeId: q.routeId } : {},
            q.sectionId ? { student: { enrollments: { some: { sectionId: q.sectionId, status: 'ACTIVE' } } } } : {},
          ],
        },
        select: RIDER_SELECT, orderBy: [{ route: { code: 'asc' } }, { stop: { sequence: 'asc' } }], take: 2000,
      });
      return rows.map(presentRider);
    });
  }

  @Post('assignments')
  @RequirePermissions('transport:manage')
  @ApiOperation({ summary: 'Give a student a seat on a route and stop for this year (moves them if they already have one)' })
  assign(@CurrentSchoolActor() a: SchoolActor, @Body() dto: AssignDto) {
    this.scope.requireAll(a, 'transport:manage');
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, true);
      const enr = await this.scope.currentEnrollment(tx, dto.studentId);
      if (!enr) throw new NotFoundException('The student is not enrolled this year');
      // Lock the route so two seats cannot be given at once past capacity.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM transport_routes WHERE id = ${dto.routeId}::uuid FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Route not found');
      const route = await tx.transportRoute.findUniqueOrThrow({ where: { id: dto.routeId }, select: { isActive: true, name: true, vehicle: { select: { capacity: true, isActive: true } } } });
      if (!route.isActive) throw new ConflictException('This route is closed');
      if (!route.vehicle || !route.vehicle.isActive) throw new ConflictException('This route has no vehicle in service');
      const stop = await tx.transportStop.findFirst({ where: { id: dto.stopId, routeId: dto.routeId } });
      if (!stop) throw new BadRequestException('That stop is not on this route');
      const existing = await tx.transportAssignment.findUnique({ where: { studentId_academicYearId: { studentId: dto.studentId, academicYearId: year.id } } });
      if (existing?.routeId !== dto.routeId) {
        const taken = await tx.transportAssignment.count({ where: { routeId: dto.routeId, academicYearId: year.id } });
        if (taken >= route.vehicle.capacity) throw new ConflictException(`${route.name} is full (${route.vehicle.capacity} seats)`);
      }
      const row = await tx.transportAssignment.upsert({
        where: { studentId_academicYearId: { studentId: dto.studentId, academicYearId: year.id } },
        create: { schoolId: a.schoolId, academicYearId: year.id, studentId: dto.studentId, routeId: dto.routeId, stopId: dto.stopId },
        update: { routeId: dto.routeId, stopId: dto.stopId },
        select: RIDER_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: existing ? 'transport.seat_moved' : 'transport.seat_given', entityType: 'student', entityId: dto.studentId, metadata: { routeId: dto.routeId, stopId: dto.stopId } });
      return presentRider(row);
    });
  }

  @Delete('assignments/:studentId')
  @HttpCode(204)
  @RequirePermissions('transport:manage')
  @ApiOperation({ summary: 'Take a student off school transport for this year' })
  unassign(@CurrentSchoolActor() a: SchoolActor, @Param('studentId', ParseUUIDPipe) studentId: string) {
    this.scope.requireAll(a, 'transport:manage');
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, true);
      const { count } = await tx.transportAssignment.deleteMany({ where: { studentId, academicYearId: year.id } });
      if (!count) throw new NotFoundException('This student has no seat this year');
      // Phase 7: transport invoices for terms not yet due, and not paid, no longer apply.
      const cancelled = await this.fees.cancelUpcomingTransportInvoices(tx, a.schoolId, studentId, year.id, await this.settings.today(a.schoolId));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'transport.seat_removed', entityType: 'student', entityId: studentId, metadata: { cancelledInvoices: cancelled } });
    });
  }

  // ───────── Families ─────────
  @Get('my')
  @RequirePermissions('transport:read')
  @ApiOperation({ summary: 'For a student or parent: each child\'s route, stop, timings, vehicle and driver' })
  mine(@CurrentSchoolActor() a: SchoolActor) {
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, false);
      const students = await tx.student.findMany({
        where: { AND: [{ status: 'ACTIVE' }, a.guardianId || a.studentId ? this.scope.studentWhere(a, 'transport:read') : { id: { in: [] } }] },
        select: {
          id: true, firstName: true, lastName: true,
          transportAssignments: {
            where: year ? { academicYearId: year.id } : { id: { in: [] } },
            select: {
              stop: { select: STOP_SELECT },
              route: { select: { code: true, name: true, vehicle: { select: { registrationNumber: true, driverName: true, driverPhone: true, attendantName: true, attendantPhone: true } }, stops: { select: STOP_SELECT, orderBy: { sequence: 'asc' } } } },
            },
          },
        },
        orderBy: { firstName: 'asc' },
      });
      return students.map((s) => ({ studentId: s.id, name: [s.firstName, s.lastName].filter(Boolean).join(' '), transport: s.transportAssignments[0] ?? null }));
    });
  }

  @Get('summary')
  @RequirePermissions('transport:read')
  @ApiOperation({ summary: 'Transport overview: routes, vehicles, riders, free seats and vehicle documents expiring within 30 days' })
  summary(@CurrentSchoolActor() a: SchoolActor) {
    this.scope.requireAll(a, 'transport:read');
    return this.db.run(async (tx) => {
      const year = await this.currentYear(tx, false);
      const today = await this.settings.today(a.schoolId);
      const [routes, vehicles, riders] = await inSequence(
        () => tx.transportRoute.findMany({ where: { isActive: true }, select: { id: true, vehicle: { select: { capacity: true } } } }),
        () => tx.transportVehicle.findMany({ where: { isActive: true }, select: VEHICLE_SELECT }),
        () => (year ? tx.transportAssignment.count({ where: { academicYearId: year.id } }) : Promise.resolve(0)),
      );
      const seats = routes.reduce((n, r) => n + (r.vehicle?.capacity ?? 0), 0);
      const alerts = vehicles.flatMap((v) => this.documentAlerts(v, today).map((al) => ({ vehicleId: v.id, registrationNumber: v.registrationNumber, ...al })));
      return { routes: routes.length, vehicles: vehicles.length, riders, seats, freeSeats: Math.max(0, seats - riders), alerts };
    });
  }

  // ───────── Helpers ─────────
  private vehicleDates(dto: { insuranceValidTill?: string; fitnessValidTill?: string }) {
    return {
      insuranceValidTill: dto.insuranceValidTill ? dateOnly(dto.insuranceValidTill) : undefined,
      fitnessValidTill: dto.fitnessValidTill ? dateOnly(dto.fitnessValidTill) : undefined,
    };
  }

  /** Insurance or fitness certificate that has expired or expires within 30 days. */
  private documentAlerts(v: { insuranceValidTill: Date | null; fitnessValidTill: Date | null }, today: Date) {
    const out: { document: 'INSURANCE' | 'FITNESS'; validTill: Date; expired: boolean }[] = [];
    for (const [document, d] of [['INSURANCE', v.insuranceValidTill], ['FITNESS', v.fitnessValidTill]] as const) {
      if (d && d <= addDays(today, 30)) out.push({ document, validTill: d, expired: d < today });
    }
    return out;
  }

  private async currentYear(tx: Tx, required: true): Promise<{ id: string }>;
  private async currentYear(tx: Tx, required: false): Promise<{ id: string } | null>;
  private async currentYear(tx: Tx, required: boolean) {
    const y = await tx.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    if (!y && required) throw new ConflictException('Set a current academic year first');
    return y;
  }

  private async activeVehicle(tx: Tx, id: string) {
    const v = await tx.transportVehicle.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Vehicle not found');
    if (!v.isActive) throw new ConflictException('This vehicle is out of service');
    return v;
  }

  private async busiestRouteOn(tx: Tx, vehicleId: string) {
    const year = await this.currentYear(tx, false);
    if (!year) return 0;
    const groups = await tx.transportAssignment.groupBy({ by: ['routeId'], where: { academicYearId: year.id, route: { vehicleId } }, _count: { _all: true } });
    return Math.max(0, ...groups.map((g) => g._count._all));
  }

  private async writeStops(tx: Tx, a: SchoolActor, routeId: string, stops: StopDto[]) {
    const names = stops.map((s) => s.name.trim().toLowerCase());
    if (new Set(names).size !== names.length) throw new BadRequestException('Two stops have the same name');
    const existing = await tx.transportStop.findMany({ where: { routeId }, select: { id: true, name: true, _count: { select: { assignments: true } } } });
    const keep = new Set(stops.map((s) => s.id).filter(Boolean) as string[]);
    for (const id of keep) if (!existing.some((e) => e.id === id)) throw new BadRequestException('A stop belongs to another route');
    const removed = existing.filter((e) => !keep.has(e.id));
    const busy = removed.find((e) => e._count.assignments > 0);
    if (busy) throw new ConflictException(`${busy.name} has students; move them before removing the stop`);
    if (removed.length) await tx.transportStop.deleteMany({ where: { id: { in: removed.map((e) => e.id) } } });
    // Move kept stops out of the way first, so the unique (route, sequence) never clashes while renumbering.
    if (keep.size) await tx.$executeRaw`UPDATE transport_stops SET sequence = sequence + 1000 WHERE route_id = ${routeId}::uuid`;
    for (const [i, s] of stops.entries()) {
      const data = { name: s.name.trim(), sequence: i + 1, pickupTime: s.pickupTime ?? null, dropTime: s.dropTime ?? null, termFeePaise: s.termFeePaise ?? null };
      if (s.id) await tx.transportStop.update({ where: { id: s.id }, data });
      else await tx.transportStop.create({ data: { schoolId: a.schoolId, routeId, ...data } });
    }
  }
}
