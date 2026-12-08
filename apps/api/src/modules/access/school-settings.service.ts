import { Injectable } from '@nestjs/common';
import { schoolToday } from '../../common/dates.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface PortalSettings {
  timezone: string;
  /** DAILY: the class teacher takes one roll call a day. PERIOD: subject teachers take one per period. */
  attendanceMode: 'DAILY' | 'PERIOD';
  /** How many days back a teacher may still mark or correct attendance. School-wide roles are not limited. */
  attendanceEditWindowDays: number;
  /** Below this percentage a student is flagged for attendance shortage. */
  attendanceShortagePercent: number;
  /** ISO weekdays the school works (1 = Monday). */
  workingDays: number[];
}

/** Per-school settings that the portals need, with safe defaults. */
@Injectable()
export class SchoolSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(schoolId: string): Promise<PortalSettings> {
    const school = await this.prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { timezone: true, settings: true } });
    const s = (school.settings ?? {}) as Record<string, unknown>;
    const num = (v: unknown, d: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : d);
    const days = Array.isArray(s.workingDays) && s.workingDays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) ? (s.workingDays as number[]) : [1, 2, 3, 4, 5, 6];
    return {
      timezone: school.timezone,
      attendanceMode: s.attendanceMode === 'PERIOD' ? 'PERIOD' : 'DAILY',
      attendanceEditWindowDays: num(s.attendanceEditWindowDays, 3, 0, 60),
      attendanceShortagePercent: num(s.attendanceShortagePercent, 75, 0, 100),
      workingDays: days,
    };
  }

  async today(schoolId: string): Promise<Date> {
    return schoolToday((await this.get(schoolId)).timezone);
  }
}
