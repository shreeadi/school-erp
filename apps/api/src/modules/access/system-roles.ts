import type { PermissionScope } from '../../generated/prisma/enums.js';
import { ALL_PERMISSIONS, type Permission } from './permissions.js';

type Grant = Permission | [Permission, PermissionScope];

export interface SystemRoleDefinition {
  key: string;
  name: string;
  description: string;
  grants: Grant[];
}

const readAll: Permission[] = [
  'school.settings:read', 'roles:read', 'dashboard:read', 'academics:read', 'grading:read',
  'staff:read', 'students:read', 'guardians:read', 'attendance:read', 'homework:read',
  'exams:read', 'fees:read', 'hr.leave:read',
  'timetable:read', 'materials:read', 'announcements:read', 'student_leave:read', 'remarks:read',
  'hr.attendance:read', 'library:read', 'transport:read', 'admissions:read',
];

/** Every staff member applies for their own leave and sees their own leave and attendance. */
const staffSelf: Grant[] = [['hr.leave:apply', 'OWN'], ['hr.leave:read', 'OWN'], ['hr.attendance:read', 'OWN']];
const staffSelfApply: Grant[] = [['hr.leave:apply', 'OWN']];
/** Staff see their own payslips (roles that run payroll see everyone's instead). */
const ownPayslips: Grant[] = [['payroll:read', 'OWN']];

// Phase 2-7 grants are mirrored in prisma/migrations/20261208030000_portals, 20261213150000_fees, 20261214090000_management, 20261215090000_ai, 20261216090000_notifications and 20261217090000_payroll_and_fees for
// schools provisioned before that migration. Keep the two in step.

/**
 * Roles every school gets on provisioning. A school can edit their permissions
 * (except SCHOOL_ADMIN) and add custom roles. The platform Super Admin is not a
 * school role: it lives in platform_admins and has no school membership.
 *
 * Teacher sub-roles (Class Teacher, Subject Teacher, Head of Department) are not
 * separate roles: they are derived from actual assignments (sections.class_teacher_id,
 * teaching_assignments, departments.head_id) through the ASSIGNED scope.
 */
export const SYSTEM_ROLES: SystemRoleDefinition[] = [
  {
    key: 'SCHOOL_ADMIN',
    name: 'School Admin',
    description: 'Full administration of this school',
    grants: ALL_PERMISSIONS,
  },
  {
    key: 'PRINCIPAL',
    name: 'Principal',
    description: 'Academic and administrative overview',
    grants: [...readAll, 'audit:read', 'academics:manage', 'assignments:manage', 'exams:publish', 'hr.leave:approve', 'announcements:manage',
      'timetable:manage', 'student_leave:review', 'admissions:manage', ...staffSelfApply,
      'ai.assistant:use', 'ai.insights:read', 'ai.analytics:read', 'notifications:manage', 'payroll:read'],
  },
  {
    key: 'ACADEMIC_COORDINATOR',
    name: 'Academic Coordinator',
    description: 'Curriculum and academic management',
    grants: ['school.settings:read', 'dashboard:read', 'academics:read', 'academics:manage', 'grading:read', 'grading:manage',
      'assignments:manage', 'staff:read', 'students:read', 'guardians:read', 'attendance:read', 'homework:read', 'exams:read',
      'timetable:read', 'timetable:manage', 'materials:read', 'materials:manage', 'announcements:read', 'remarks:read', ...staffSelf, ...ownPayslips,
      'ai.assistant:use', 'ai.insights:read', 'ai.analytics:read', 'ai:manage'],
  },
  {
    key: 'ACCOUNTANT',
    name: 'Accountant',
    description: 'Fee and financial management',
    grants: ['school.settings:read', 'academics:read', 'students:read', 'guardians:read', 'fees:read', 'fees:manage', 'fees:collect', 'announcements:read', ...staffSelf,
      'payroll:read', 'payroll:manage'],
  },
  {
    key: 'HR_MANAGER',
    name: 'HR Manager',
    description: 'Staff and leave management',
    grants: ['school.settings:read', 'academics:read', 'staff:read', 'staff:manage', 'accounts:manage', 'hr.leave:read', 'hr.leave:approve',
      'hr.attendance:read', 'hr.attendance:mark', 'announcements:read', ...staffSelfApply, 'payroll:read', 'payroll:manage'],
  },
  {
    key: 'LIBRARIAN',
    name: 'Librarian',
    description: 'Library management',
    grants: ['school.settings:read', 'academics:read', 'students:read', 'staff:read', 'library:read', 'library:manage', 'announcements:read', ...staffSelf, ...ownPayslips],
  },
  {
    key: 'TRANSPORT_MANAGER',
    name: 'Transport Manager',
    description: 'Transport operations',
    grants: ['school.settings:read', 'academics:read', 'students:read', 'guardians:read', 'transport:read', 'transport:manage', 'announcements:read', ...staffSelf, ...ownPayslips],
  },
  {
    key: 'EXAMINATION_CONTROLLER',
    name: 'Examination Controller',
    description: 'Examination administration',
    grants: ['school.settings:read', 'academics:read', 'grading:read', 'grading:manage', 'students:read',
      'exams:read', 'exams:manage', 'exams:enter_marks', 'exams:publish', 'announcements:read', 'timetable:read', ...staffSelf, ...ownPayslips],
  },
  {
    key: 'TEACHER',
    name: 'Teacher',
    description: 'Access follows the teacher\'s class, subject and department assignments',
    grants: ['school.settings:read', 'academics:read', 'grading:read',
      ['students:read', 'ASSIGNED'], ['guardians:read', 'ASSIGNED'], ['staff:read', 'ASSIGNED'],
      ['attendance:read', 'ASSIGNED'], ['attendance:mark', 'ASSIGNED'],
      ['homework:read', 'ASSIGNED'], ['homework:manage', 'ASSIGNED'],
      ['exams:read', 'ASSIGNED'], ['exams:enter_marks', 'ASSIGNED'],
      'timetable:read', 'announcements:read', ['announcements:manage', 'ASSIGNED'],
      ['materials:read', 'ASSIGNED'], ['materials:manage', 'ASSIGNED'],
      ['student_leave:read', 'ASSIGNED'], ['student_leave:review', 'ASSIGNED'],
      ['remarks:read', 'ASSIGNED'], ['remarks:manage', 'ASSIGNED'],
      ...staffSelf, ...ownPayslips, ['library:read', 'OWN'], ['transport:read', 'ASSIGNED'],
      ['ai.assistant:use', 'ASSIGNED'], ['ai.insights:read', 'ASSIGNED']],
  },
  {
    key: 'EXAM_COORDINATOR',
    name: 'Examination Coordinator',
    description: 'Teacher who coordinates examination schedules',
    grants: ['exams:read', 'exams:manage', 'grading:read', 'announcements:read'],
  },
  {
    key: 'STUDENT',
    name: 'Student',
    description: 'Own academic records only',
    grants: ['school.settings:read', 'academics:read', 'grading:read', ['students:read', 'OWN'],
      ['attendance:read', 'OWN'], ['homework:read', 'OWN'], ['exams:read', 'OWN'],
      ['timetable:read', 'OWN'], ['materials:read', 'OWN'], ['homework:submit', 'OWN'], 'announcements:read', ['remarks:read', 'OWN'],
      ['library:read', 'OWN'], ['transport:read', 'OWN'], ['ai.assistant:use', 'OWN']],
  },
  {
    key: 'GUARDIAN',
    name: 'Parent / Guardian',
    description: 'Records of linked children only',
    grants: ['school.settings:read', 'academics:read', 'grading:read', ['students:read', 'LINKED'], ['guardians:read', 'OWN'],
      ['attendance:read', 'LINKED'], ['homework:read', 'LINKED'], ['exams:read', 'LINKED'], ['fees:read', 'LINKED'], ['fees:pay', 'LINKED'],
      ['timetable:read', 'LINKED'], ['materials:read', 'LINKED'], 'announcements:read',
      ['student_leave:apply', 'LINKED'], ['student_leave:read', 'LINKED'], ['remarks:read', 'LINKED'],
      ['library:read', 'LINKED'], ['transport:read', 'LINKED']],
  },
];

/** Roles whose permissions cannot be edited by a school (prevents lock-out). */
export const LOCKED_ROLE_KEYS = new Set(['SCHOOL_ADMIN']);

export function expandGrants(grants: Grant[]): { permission: Permission; scope: PermissionScope }[] {
  return grants.map((g) => (Array.isArray(g) ? { permission: g[0], scope: g[1] } : { permission: g, scope: 'ALL' }));
}
