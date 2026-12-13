/**
 * Permission catalog: "<module>:<action>".
 *
 * Permissions are checked at two levels:
 *   1. Module level: the route guard requires the permission (any scope).
 *   2. Record level: services narrow queries by the scopes the user holds
 *      (ALL / ASSIGNED / LINKED / OWN), see access-scope.service.ts.
 *
 * Modules marked "later phases" are declared now so that the role matrix is
 * complete and editable; their routes arrive with the module.
 */
export const PERMISSIONS = {
  // School configuration & access control
  'school.settings:read': 'View school profile and settings',
  'school.settings:manage': 'Change school profile and settings',
  'roles:read': 'View roles and their permissions',
  'roles:manage': 'Create roles, change permissions, assign roles to users',
  'audit:read': 'View the audit log',
  'dashboard:read': 'View the management overview',

  // Academic structure
  'academics:read': 'View academic years, classes, sections, subjects, curriculum',
  'academics:manage': 'Configure academic years, classes, sections, subjects, curriculum',
  'grading:read': 'View grading scales and exam categories',
  'grading:manage': 'Configure grading scales and exam categories',
  'assignments:manage': 'Assign class teachers and subject teachers',

  // People
  'staff:read': 'View staff profiles',
  'staff:manage': 'Add and edit staff',
  'students:read': 'View student records',
  'students:manage': 'Admit, edit, transfer and withdraw students',
  'guardians:read': 'View guardian records',
  'guardians:manage': 'Add, edit and link guardians',
  'accounts:manage': 'Create and disable portal login accounts',

  // Portals (phase 2)
  'timetable:read': 'View timetables and the bell schedule',
  'timetable:manage': 'Configure periods and edit timetables',
  'attendance:read': 'View attendance',
  'attendance:mark': 'Mark and edit attendance',
  'homework:read': 'View homework',
  'homework:manage': 'Create and evaluate homework',
  'homework:submit': 'Submit homework',
  'materials:read': 'View notes and study materials',
  'materials:manage': 'Upload and manage notes and study materials',
  'exams:read': 'View examinations and results',
  'exams:manage': 'Create examinations and schedules',
  'exams:enter_marks': 'Enter marks',
  'exams:publish': 'Approve and publish results and report cards',
  'announcements:read': 'Read announcements and events',
  'announcements:manage': 'Publish announcements',
  'student_leave:apply': 'Apply for a student\'s leave',
  'student_leave:read': 'View student leave applications',
  'student_leave:review': 'Approve or reject student leave',
  'remarks:read': 'View teacher remarks on students',
  'remarks:manage': 'Add teacher remarks on students',

  // Fees (phase 3)
  'fees:read': 'View fee structures, invoices, dues and receipts',
  'fees:manage': 'Configure fees, concessions, waivers and refunds',
  'fees:collect': 'Record and reconcile payments',
  'fees:pay': 'Pay fees online',

  // Management modules (phase 4)
  'hr.leave:read': 'View staff leave applications and balances',
  'hr.leave:apply': 'Apply for staff leave',
  'hr.leave:approve': 'Approve or reject staff leave and set leave types',
  'hr.attendance:read': 'View staff attendance',
  'hr.attendance:mark': 'Mark staff attendance',
  'library:read': 'Search the library catalogue and see library loans',
  'library:manage': 'Manage the library: books, copies, issues, returns and fines',
  'transport:read': 'View transport routes, stops and seat assignments',
  'transport:manage': 'Manage transport routes and vehicles',
  'admissions:read': 'View admission enquiries and applications',
  'admissions:manage': 'Process admission applications',

  // AI layer (phase 5)
  'ai.assistant:use': 'Ask the study assistant about shared study materials',
  'ai.insights:read': 'See which students need attention, from attendance, marks and homework',
  'ai.analytics:read': 'See school analytics and the AI briefing',
  'ai:manage': 'Turn AI features on or off and index study materials',

  // Notifications (phase 6). Every user reads their own inbox without a permission.
  'notifications:manage': 'Choose notification channels, see the delivery log and send reminders',

  // Payroll (phase 7)
  'payroll:read': 'View salaries, payroll runs and payslips (OWN: your own payslips)',
  'payroll:manage': 'Set salaries, prepare, finalise and pay monthly payroll',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}
