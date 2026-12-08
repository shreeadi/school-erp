import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PermissionScope } from '../../generated/prisma/enums.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Tx } from '../../prisma/tenant-db.service.js';
import type { Permission } from './permissions.js';

/** Matches nothing. Used when a user holds a scope that cannot apply to them. */
const NONE = { id: { in: [] as string[] } };

/**
 * Attribute-based, record-level access. Tenant isolation is already enforced by
 * RLS; these filters decide *which* of the school's records a user may see.
 *
 * Each helper returns a Prisma `where` fragment that is the OR of every scope
 * the user holds for the permission. A user without the permission gets NONE.
 */
@Injectable()
export class AccessScopeService {
  scopes(actor: SchoolActor, permission: Permission): Set<PermissionScope> {
    return actor.permissions.get(permission) ?? new Set();
  }

  has(actor: SchoolActor, permission: Permission, scope?: PermissionScope): boolean {
    const s = this.scopes(actor, permission);
    return scope ? s.has(scope) : s.size > 0;
  }

  /** Sections a staff member is linked to this academic year (class teacher, subject teacher, or HOD). */
  private assignedSectionWhere(staffId: string): Prisma.SectionWhereInput {
    return {
      academicYear: { isCurrent: true },
      OR: [
        { classTeacherId: staffId },
        { teachingAssignments: { some: { staffId } } },
        { teachingAssignments: { some: { subject: { department: { headId: staffId } } } } },
      ],
    };
  }

  studentWhere(actor: SchoolActor, permission: Permission = 'students:read'): Prisma.StudentWhereInput {
    const scopes = this.scopes(actor, permission);
    if (scopes.has('ALL')) return {};
    const or: Prisma.StudentWhereInput[] = [];
    if (scopes.has('ASSIGNED') && actor.staffId) {
      or.push({ enrollments: { some: { status: 'ACTIVE', section: this.assignedSectionWhere(actor.staffId) } } });
    }
    if (scopes.has('LINKED') && actor.guardianId) {
      or.push({ guardians: { some: { guardianId: actor.guardianId } } });
    }
    if (scopes.has('OWN') && actor.studentId) {
      or.push({ id: actor.studentId });
    }
    return or.length ? { OR: or } : NONE;
  }

  guardianWhere(actor: SchoolActor, permission: Permission = 'guardians:read'): Prisma.GuardianWhereInput {
    const scopes = this.scopes(actor, permission);
    if (scopes.has('ALL')) return {};
    const or: Prisma.GuardianWhereInput[] = [];
    if (scopes.has('ASSIGNED') && actor.staffId) {
      or.push({
        students: {
          some: { student: { enrollments: { some: { status: 'ACTIVE', section: this.assignedSectionWhere(actor.staffId) } } } },
        },
      });
    }
    if ((scopes.has('OWN') || scopes.has('LINKED')) && actor.guardianId) {
      or.push({ id: actor.guardianId });
    }
    return or.length ? { OR: or } : NONE;
  }

  staffWhere(actor: SchoolActor, permission: Permission = 'staff:read'): Prisma.StaffProfileWhereInput {
    const scopes = this.scopes(actor, permission);
    if (scopes.has('ALL')) return {};
    const or: Prisma.StaffProfileWhereInput[] = [];
    if (actor.staffId && (scopes.has('ASSIGNED') || scopes.has('OWN'))) {
      or.push({ id: actor.staffId });
    }
    if (scopes.has('ASSIGNED') && actor.staffId) {
      // A head of department sees the members of the departments they head.
      or.push({ department: { headId: actor.staffId } });
    }
    return or.length ? { OR: or } : NONE;
  }

  /**
   * Sections (current academic year) whose records the user may see for a
   * permission: everything (ALL), sections they teach or lead (ASSIGNED), their
   * children's sections (LINKED) or their own section (OWN).
   */
  sectionWhere(actor: SchoolActor, permission: Permission): Prisma.SectionWhereInput {
    const scopes = this.scopes(actor, permission);
    if (scopes.has('ALL')) return {};
    const or: Prisma.SectionWhereInput[] = [];
    if (scopes.has('ASSIGNED') && actor.staffId) or.push(this.assignedSectionWhere(actor.staffId));
    if (scopes.has('LINKED') && actor.guardianId) {
      or.push({ enrollments: { some: { status: 'ACTIVE', student: { guardians: { some: { guardianId: actor.guardianId } } } } } });
    }
    if (scopes.has('OWN') && actor.studentId) {
      or.push({ enrollments: { some: { status: 'ACTIVE', studentId: actor.studentId } } });
    }
    return or.length ? { OR: or } : NONE;
  }

  /** Homework the user may see: in visible sections, or set by the user. */
  homeworkWhere(actor: SchoolActor, permission: Permission = 'homework:read'): Prisma.HomeworkWhereInput {
    if (this.has(actor, permission, 'ALL')) return {};
    const or: Prisma.HomeworkWhereInput[] = [{ section: this.sectionWhere(actor, permission) }];
    if (actor.staffId && this.has(actor, permission)) or.push({ createdById: actor.staffId });
    return { OR: or };
  }

  /**
   * Submissions the user may see. Unlike homework, a student sees only their own
   * submission and a parent only their children's, never classmates'.
   */
  submissionWhere(actor: SchoolActor, permission: Permission = 'homework:read'): Prisma.HomeworkSubmissionWhereInput {
    const scopes = this.scopes(actor, permission);
    if (scopes.has('ALL')) return {};
    const or: Prisma.HomeworkSubmissionWhereInput[] = [];
    if (scopes.has('ASSIGNED') && actor.staffId) {
      or.push({ homework: { OR: [{ section: this.assignedSectionWhere(actor.staffId) }, { createdById: actor.staffId }] } });
    }
    if (scopes.has('LINKED') && actor.guardianId) or.push({ student: { guardians: { some: { guardianId: actor.guardianId } } } });
    if (scopes.has('OWN') && actor.studentId) or.push({ studentId: actor.studentId });
    return or.length ? { OR: or } : NONE;
  }

  /** Study materials shared with a visible section, or uploaded by the user. */
  materialWhere(actor: SchoolActor, permission: Permission = 'materials:read'): Prisma.StudyMaterialWhereInput {
    if (this.has(actor, permission, 'ALL')) return {};
    const or: Prisma.StudyMaterialWhereInput[] = [{ sections: { some: { section: this.sectionWhere(actor, permission) } } }];
    if (actor.staffId && this.has(actor, permission)) or.push({ createdById: actor.staffId });
    return { OR: or };
  }

  /** Ids of the sections from sectionWhere, for filtering child tables. `null` means no restriction (ALL). */
  async sectionIds(tx: Tx, actor: SchoolActor, permission: Permission): Promise<string[] | null> {
    if (this.has(actor, permission, 'ALL')) return null;
    const rows = await tx.section.findMany({ where: this.sectionWhere(actor, permission), select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** Whether a staff member teaches a subject to a section in the current academic year. */
  async teaches(tx: Tx, staffId: string | null, sectionId: string, subjectId: string): Promise<boolean> {
    if (!staffId) return false;
    const n = await tx.teachingAssignment.count({ where: { staffId, sectionId, subjectId, academicYear: { isCurrent: true } } });
    return n > 0;
  }

  async isClassTeacher(tx: Tx, staffId: string | null, sectionId: string): Promise<boolean> {
    if (!staffId) return false;
    const n = await tx.section.count({ where: { id: sectionId, classTeacherId: staffId, academicYear: { isCurrent: true } } });
    return n > 0;
  }

  /**
   * Write guard for subject work (homework, materials, marks). ALL may act on
   * any section; ASSIGNED only where the user actually teaches the subject.
   */
  async assertTeaches(tx: Tx, actor: SchoolActor, permission: Permission, sectionId: string, subjectId: string) {
    const section = await tx.section.findUnique({ where: { id: sectionId }, select: { id: true, name: true, grade: { select: { name: true } } } });
    if (!section) throw new NotFoundException('Section not found');
    if (this.has(actor, permission, 'ALL')) return section;
    if (this.has(actor, permission, 'ASSIGNED') && (await this.teaches(tx, actor.staffId, sectionId, subjectId))) return section;
    throw new ForbiddenException(`You do not teach this subject in ${section.grade.name} ${section.name}`);
  }

  /** Write guard for class-level work (daily attendance, leave review): class teacher or ALL. */
  async assertClassTeacher(tx: Tx, actor: SchoolActor, permission: Permission, sectionId: string) {
    const section = await tx.section.findUnique({ where: { id: sectionId }, select: { id: true, name: true, grade: { select: { name: true } } } });
    if (!section) throw new NotFoundException('Section not found');
    if (this.has(actor, permission, 'ALL')) return section;
    if (this.has(actor, permission, 'ASSIGNED') && (await this.isClassTeacher(tx, actor.staffId, sectionId))) return section;
    throw new ForbiddenException(`Only the class teacher of ${section.grade.name} ${section.name} can do this`);
  }

  /** The student's active enrollment in the current academic year, if any. */
  currentEnrollment(tx: Tx, studentId: string) {
    return tx.enrollment.findFirst({
      where: { studentId, status: 'ACTIVE', academicYear: { isCurrent: true } },
      select: {
        id: true, rollNumber: true, sectionId: true, academicYearId: true,
        section: { select: { id: true, name: true, gradeId: true, classTeacherId: true, grade: { select: { id: true, name: true } } } },
        academicYear: { select: { id: true, name: true, startDate: true, endDate: true } },
      },
    });
  }

  /** Record-level guard for a single student. Returns 404 (not 403) to avoid confirming existence. */
  async assertStudent(tx: Tx, actor: SchoolActor, studentId: string, permission: Permission = 'students:read') {
    const found = await tx.student.findFirst({
      where: { AND: [{ id: studentId }, this.studentWhere(actor, permission)] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('Student not found');
  }

  /** Write operations require the ALL scope unless a module explicitly supports narrower writes. */
  requireAll(actor: SchoolActor, permission: Permission) {
    if (!this.has(actor, permission, 'ALL')) {
      throw new ForbiddenException(`'${permission}' with school-wide scope is required`);
    }
  }
}
