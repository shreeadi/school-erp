import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildClass, Client, loginAs, PASSWORD, platformLogin, provisionSchool, startServer, uniqueStamp, type FreshSchool, type TestServer } from './helpers.js';

/**
 * Foundation (phase 1) features that the original suites did not reach:
 * health, password changes, platform provisioning and suspension, school
 * settings, the audit log, academic setup, staff, guardians, student status
 * changes and role assignment. Destructive steps run in a freshly provisioned
 * school so the seeded demo schools stay as other suites expect them.
 */
let s: TestServer;
let fresh: FreshSchool;
let cls: Awaited<ReturnType<typeof buildClass>>;
const stamp = uniqueStamp().toLowerCase();

before(async () => {
  s = await startServer();
  fresh = await provisionSchool(s.base);
  cls = await buildClass(s.base, fresh, { students: 2 });
});
after(async () => { await s.app.close(); });

describe('health', () => {
  it('reports the database as up without a session', async () => {
    const r = await new Client(s.base).req('GET', '/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'ok');
    assert.equal(r.body.database, 'up');
  });
});

describe('password changes', () => {
  it('checks the current password and the policy, then signs out other sessions', async () => {
    const email = `pw.${stamp}@${fresh.code.toLowerCase()}.test`;
    const created = await fresh.admin.post('/staff', { fullName: 'Password Tester', email, employeeCode: `P${stamp}`.slice(0, 20), designation: 'Clerk', staffType: 'NON_TEACHING' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const temp = created.body.temporaryPassword as string;
    const first = await loginAs(s.base, fresh.code, email, temp);
    const second = await loginAs(s.base, fresh.code, email, temp);

    assert.equal((await first.post('/auth/change-password', { currentPassword: 'not-the-password1', newPassword: 'Another#Pass99' })).status, 401);
    assert.equal((await first.post('/auth/change-password', { currentPassword: temp, newPassword: 'short1' })).status, 400);
    assert.equal((await first.post('/auth/change-password', { currentPassword: temp, newPassword: 'lettersonlypassword' })).status, 400);
    assert.equal((await first.post('/auth/change-password', { currentPassword: temp, newPassword: 'Another#Pass99' })).status, 204);

    assert.equal((await first.get('/auth/me')).status, 200, 'the session that changed the password stays signed in');
    assert.equal((await second.get('/auth/me')).status, 401, 'other sessions are revoked');
    assert.equal((await new Client(s.base).post('/auth/login', { schoolCode: fresh.code, email, password: temp })).status, 401);
    await loginAs(s.base, fresh.code, email, 'Another#Pass99');
  });
});

describe('platform administration', () => {
  it('provisions a school with system roles, a board template and a working School Admin', async () => {
    const me = (await fresh.admin.get('/auth/me')).body;
    assert.deepEqual(me.roles, ['SCHOOL_ADMIN']);
    const roles = (await fresh.admin.get('/roles')).body.map((r: any) => r.key).sort();
    assert.deepEqual(roles, ['ACADEMIC_COORDINATOR', 'ACCOUNTANT', 'EXAMINATION_CONTROLLER', 'EXAM_COORDINATOR', 'GUARDIAN', 'HR_MANAGER', 'LIBRARIAN', 'PRINCIPAL', 'SCHOOL_ADMIN', 'STUDENT', 'TEACHER', 'TRANSPORT_MANAGER']);
    const scales = (await fresh.admin.get('/grading/scales')).body;
    assert.ok(scales.some((x: any) => x.isDefault && x.bands.length > 0), 'CBSE template adds a default grading scale');
    const cats = (await fresh.admin.get('/grading/exam-categories')).body;
    assert.ok(cats.items.length > 0);
  });

  it('refuses a school code that is already taken, and lists live counts', async () => {
    const platform = await platformLogin(s.base);
    const dup = await platform.post('/platform/schools', { code: fresh.code, name: 'Duplicate', board: 'ICSE', admin: { fullName: 'X Y', email: `x@${stamp}.test` } });
    assert.equal(dup.status, 409);
    const bad = await platform.post('/platform/schools', { code: 'no spaces!', name: 'Bad', board: 'ICSE', admin: { fullName: 'X Y', email: `x@${stamp}.test` } });
    assert.equal(bad.status, 400);
    const one = await platform.get(`/platform/schools/${fresh.id}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.stats.students, 2);
    assert.equal(one.body.stats.sections, 1);
    const all = (await platform.get('/platform/schools')).body;
    assert.ok(all.some((x: any) => x.code === 'GREENWOOD') && all.some((x: any) => x.code === fresh.code));
  });

  it('a generated temporary password is returned once and works', async () => {
    const platform = await platformLogin(s.base);
    const code = `G${uniqueStamp()}`.slice(0, 16);
    const r = await platform.post('/platform/schools', { code, name: 'Generated Password School', board: 'IB', applyBoardTemplate: false, admin: { fullName: 'Gen Admin', email: `gen@${code.toLowerCase()}.test` } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.admin.temporaryPassword, /^[A-Za-z0-9]{7}-[A-Za-z0-9]{7}$/);
    const admin = await loginAs(s.base, code, `gen@${code.toLowerCase()}.test`, r.body.admin.temporaryPassword);
    assert.deepEqual((await admin.get('/grading/scales')).body, [], 'no template when applyBoardTemplate is false');
  });

  it('suspending a school blocks sign-in and ends live sessions; reactivating restores it', async () => {
    const platform = await platformLogin(s.base);
    const school = await provisionSchool(s.base);
    assert.equal((await platform.patch(`/platform/schools/${school.id}/status`, { status: 'SUSPENDED' })).status, 200);
    assert.equal((await school.admin.get('/auth/me')).status, 401, 'existing session stops working');
    assert.equal((await new Client(s.base).post('/auth/login', { schoolCode: school.code, email: school.adminEmail, password: PASSWORD })).status, 401);
    assert.equal((await platform.patch(`/platform/schools/${school.id}/status`, { status: 'ACTIVE' })).status, 200);
    await loginAs(s.base, school.code, school.adminEmail);
  });

  it('platform routes need the platform session; a bad platform password is refused', async () => {
    assert.equal((await new Client(s.base).get('/platform/schools')).status, 401);
    assert.equal((await new Client(s.base).post('/platform/auth/login', { email: 'superadmin@school-erp.demo', password: 'wrong-password1' })).status, 401);
    const platform = await platformLogin(s.base);
    assert.equal((await platform.get('/platform/auth/me')).body.email, 'superadmin@school-erp.demo');
    assert.equal((await platform.post('/platform/auth/logout')).status, 204);
    assert.equal((await platform.get('/platform/schools')).status, 401);
  });
});

describe('school profile and settings', () => {
  it('the School Admin changes allowed settings; unknown keys are ignored', async () => {
    const r = await fresh.admin.patch('/school', { city: 'Hubballi', settings: { attendanceShortagePercent: 80, notARealSetting: 'x' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.city, 'Hubballi');
    assert.equal(r.body.settings.attendanceShortagePercent, 80);
    assert.equal(r.body.settings.notARealSetting, undefined);
    assert.equal(r.body.settings.attendanceMode, 'DAILY', 'existing settings are kept');
  });

  it('a teacher can read but not change the school profile', async () => {
    assert.equal((await cls.teacher.get('/school')).status, 200);
    assert.equal((await cls.teacher.patch('/school', { city: 'Nowhere' })).status, 403);
  });

  it('the management overview counts live records', async () => {
    const o = (await fresh.admin.get('/school/overview')).body;
    assert.equal(o.counts.students, 2);
    assert.equal(o.counts.sections, 1);
    assert.equal(o.enrollmentByGrade.find((g: any) => g.gradeId === cls.gradeId).students, 2);
    assert.equal((await cls.students[0].parent.get('/school/overview')).status, 403);
  });
});

describe('audit log', () => {
  it('is readable only with audit:read, and only for the caller\'s school', async () => {
    assert.equal((await cls.teacher.get('/audit-logs')).status, 403);
    const items = (await fresh.admin.get('/audit-logs?pageSize=100')).body.items;
    assert.ok(items.length > 0);
    assert.ok(items.every((x: any) => x.schoolId === fresh.id));
    assert.ok(items.some((x: any) => x.action === 'school.provisioned'));
  });
});

describe('academic setup', () => {
  it('validates academic year dates on create and on update', async () => {
    assert.equal((await fresh.admin.post('/academics/years', { name: `Bad ${stamp}`, startDate: '2030-04-01', endDate: '2030-03-01' })).status, 400);
    const y = await fresh.admin.post('/academics/years', { name: `Next ${stamp}`, startDate: '2031-04-01', endDate: '2032-03-31' });
    assert.equal(y.status, 201);
    assert.equal(y.body.isCurrent, false);
    assert.equal((await fresh.admin.patch(`/academics/years/${y.body.id}`, { endDate: '2031-01-01' })).status, 400);
    assert.equal((await fresh.admin.patch(`/academics/years/${y.body.id}`, { name: `Renamed ${stamp}` })).status, 200);
  });

  it('keeps exactly one current academic year', async () => {
    const school = await provisionSchool(s.base);
    const a = await school.admin.post('/academics/years', { name: '2040-41', startDate: '2040-04-01', endDate: '2041-03-31', isCurrent: true });
    const b = await school.admin.post('/academics/years', { name: '2041-42', startDate: '2041-04-01', endDate: '2042-03-31', isCurrent: true });
    assert.equal(a.status, 201); assert.equal(b.status, 201);
    let years = (await school.admin.get('/academics/years')).body;
    assert.deepEqual(years.filter((y: any) => y.isCurrent).map((y: any) => y.id), [b.body.id]);
    await school.admin.patch(`/academics/years/${a.body.id}`, { isCurrent: true });
    years = (await school.admin.get('/academics/years')).body;
    assert.deepEqual(years.filter((y: any) => y.isCurrent).map((y: any) => y.id), [a.body.id]);
  });

  it('refuses duplicate class codes and a non-teaching class teacher', async () => {
    assert.equal((await fresh.admin.post('/academics/grades', { name: 'Again', code: '5' })).status, 409);
    const clerk = await fresh.admin.post('/staff', { fullName: 'Office Clerk', email: `clerk.${stamp}@${fresh.code.toLowerCase()}.test`, employeeCode: `C${stamp}`.slice(0, 20), designation: 'Clerk', staffType: 'NON_TEACHING' });
    const r = await fresh.admin.post('/academics/sections', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: 'B', classTeacherId: clerk.body.staff.id });
    assert.equal(r.status, 400);
    const ok = await fresh.admin.post('/academics/sections', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: 'B', capacity: 1 });
    assert.equal(ok.status, 201);
    assert.equal((await fresh.admin.post('/academics/sections', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, name: 'B' })).status, 409);
  });

  it('a full section refuses a new admission', async () => {
    const sections = (await fresh.admin.get(`/academics/sections?gradeId=${cls.gradeId}`)).body;
    const b = sections.find((x: any) => x.name === 'B');
    const first = await fresh.admin.post('/students', { firstName: 'Cap', lastName: 'One', dateOfBirth: '2016-01-01', gender: 'MALE', sectionId: b.id });
    assert.equal(first.status, 201);
    const second = await fresh.admin.post('/students', { firstName: 'Cap', lastName: 'Two', dateOfBirth: '2016-01-01', gender: 'MALE', sectionId: b.id });
    assert.equal(second.status, 409);
  });

  it('sets up departments, subjects and the class curriculum', async () => {
    const dept = await fresh.admin.post('/academics/departments', { name: `Science ${stamp}`, headId: cls.teacherStaffId });
    assert.equal(dept.status, 201, JSON.stringify(dept.body));
    const sub = await fresh.admin.post('/academics/subjects', { code: `ev${stamp}`.slice(0, 16), name: 'EVS', departmentId: dept.body.id });
    assert.equal(sub.status, 201);
    assert.equal(sub.body.code, `EV${stamp.toUpperCase()}`.slice(0, 16), 'codes are upper-cased');
    const cur = await fresh.admin.put('/academics/curriculum', { academicYearId: cls.academicYearId, gradeId: cls.gradeId, subjects: [{ subjectId: sub.body.id, periodsPerWeek: 5 }] });
    assert.equal(cur.status, 200, JSON.stringify(cur.body));
    const read = (await fresh.admin.get(`/academics/curriculum?gradeId=${cls.gradeId}`)).body;
    assert.deepEqual(read.map((x: any) => x.subject.id), [sub.body.id]);
    const depts = (await fresh.admin.get('/academics/departments')).body;
    assert.equal(depts.find((d: any) => d.id === dept.body.id)._count.subjects, 1);
  });

  it('manages exam categories and reports total weightage', async () => {
    const before = (await fresh.admin.get('/grading/exam-categories')).body;
    const c = await fresh.admin.post('/grading/exam-categories', { name: 'Project', code: `pj${stamp}`.slice(0, 12), weightage: 5 });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    let after = (await fresh.admin.get('/grading/exam-categories')).body;
    assert.equal(after.totalWeightage, before.totalWeightage + 5);
    assert.equal((await fresh.admin.patch(`/grading/exam-categories/${c.body.id}`, { weightage: 10 })).status, 200);
    assert.equal((await fresh.admin.post('/grading/exam-categories', { name: 'Too heavy', code: 'TH', weightage: 101 })).status, 400);
    assert.equal((await fresh.admin.req('DELETE', `/api/v1/grading/exam-categories/${c.body.id}`)).status, 204);
    after = (await fresh.admin.get('/grading/exam-categories')).body;
    assert.equal(after.totalWeightage, before.totalWeightage);
    assert.equal((await cls.teacher.post('/grading/exam-categories', { name: 'Nope', code: 'NP', weightage: 1 })).status, 403);
  });

  it('replaces a grading scale\'s bands, still refusing overlaps', async () => {
    const scale = (await fresh.admin.get('/grading/scales')).body[0];
    const bad = await fresh.admin.put(`/grading/scales/${scale.id}`, { name: scale.name, type: scale.type, bands: [{ label: 'A', minPercent: 40, maxPercent: 100 }, { label: 'B', minPercent: 0, maxPercent: 50 }] });
    assert.equal(bad.status, 400);
    const ok = await fresh.admin.put(`/grading/scales/${scale.id}`, { name: scale.name, type: scale.type, passPercent: 35, bands: [{ label: 'Pass', minPercent: 35, maxPercent: 100 }, { label: 'Fail', minPercent: 0, maxPercent: 34.99 }] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.bands.map((b: any) => b.label), ['Pass', 'Fail']);
  });
});

describe('staff', () => {
  it('new teaching staff get the Teacher role and a one-time password; an HR manager cannot hand out admin roles', async () => {
    const hrEmail = `hr.${stamp}@${fresh.code.toLowerCase()}.test`;
    const hr = await fresh.admin.post('/staff', { fullName: 'HR Person', email: hrEmail, employeeCode: `H${stamp}`.slice(0, 20), designation: 'HR', staffType: 'NON_TEACHING', roleKeys: ['HR_MANAGER'] });
    assert.equal(hr.status, 201, JSON.stringify(hr.body));
    const hrClient = await loginAs(s.base, fresh.code, hrEmail, hr.body.temporaryPassword);
    const t = await hrClient.post('/staff', { fullName: 'New Teacher', email: `nt.${stamp}@${fresh.code.toLowerCase()}.test`, employeeCode: `N${stamp}`.slice(0, 20), designation: 'TGT', staffType: 'TEACHING' });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    assert.deepEqual(t.body.staff.user.roles.map((r: any) => r.role.key), ['TEACHER']);
    assert.ok(t.body.temporaryPassword);
    const escalate = await hrClient.post('/staff', { fullName: 'Sneaky', email: `sn.${stamp}@${fresh.code.toLowerCase()}.test`, employeeCode: `S${stamp}`.slice(0, 20), designation: 'X', staffType: 'NON_TEACHING', roleKeys: ['ACCOUNTANT'] });
    assert.equal(escalate.status, 400);
    const appointAdmin = await hrClient.post('/staff', { fullName: 'Sneaky Two', email: `sn2.${stamp}@${fresh.code.toLowerCase()}.test`, employeeCode: `T${stamp}`.slice(0, 20), designation: 'X', staffType: 'NON_TEACHING', roleKeys: ['SCHOOL_ADMIN'] });
    assert.equal(appointAdmin.status, 400);
    const dupCode = await fresh.admin.post('/staff', { fullName: 'Dup Code', email: `dc.${stamp}@${fresh.code.toLowerCase()}.test`, employeeCode: `N${stamp}`.slice(0, 20), designation: 'TGT', staffType: 'TEACHING' });
    assert.equal(dupCode.status, 409);
  });

  it('deactivating a staff member signs them out and blocks sign-in', async () => {
    const email = `leaver.${stamp}@${fresh.code.toLowerCase()}.test`;
    const created = await fresh.admin.post('/staff', { fullName: 'Leaver', email, employeeCode: `X${stamp}`.slice(0, 20), designation: 'TGT', staffType: 'TEACHING' });
    const c = await loginAs(s.base, fresh.code, email, created.body.temporaryPassword);
    const r = await fresh.admin.patch(`/staff/${created.body.staff.id}`, { isActive: false });
    assert.equal(r.status, 200);
    assert.equal(r.body.isActive, false);
    assert.equal((await c.get('/auth/me')).status, 401);
    assert.equal((await new Client(s.base).post('/auth/login', { schoolCode: fresh.code, email, password: created.body.temporaryPassword })).status, 401);
    // Inactive staff cannot be given classes.
    const sub = (await fresh.admin.get('/academics/subjects')).body[0];
    assert.equal((await fresh.admin.post(`/staff/${created.body.staff.id}/assignments`, { sectionId: cls.sectionId, subjectId: sub.id })).status, 400);
  });

  it('assigns and removes a subject teacher, which changes what the teacher can see', async () => {
    const sub = (await fresh.admin.get(`/academics/curriculum?gradeId=${cls.gradeId}`)).body[0].subject;
    const email = `subj.${stamp}@${fresh.code.toLowerCase()}.test`;
    const created = await fresh.admin.post('/staff', { fullName: 'Subject Teacher', email, employeeCode: `Y${stamp}`.slice(0, 20), designation: 'TGT', staffType: 'TEACHING' });
    const t = await loginAs(s.base, fresh.code, email, created.body.temporaryPassword);
    assert.equal((await t.get('/students')).body.total, 0);
    const asg = await fresh.admin.post(`/staff/${created.body.staff.id}/assignments`, { sectionId: cls.sectionId, subjectId: sub.id });
    assert.equal(asg.status, 201, JSON.stringify(asg.body));
    assert.equal((await fresh.admin.post(`/staff/${created.body.staff.id}/assignments`, { sectionId: cls.sectionId, subjectId: sub.id })).status, 409);
    assert.equal((await t.get('/students')).body.total, 2);
    assert.equal((await fresh.admin.req('DELETE', `/api/v1/staff/${created.body.staff.id}/assignments/${asg.body.id}`)).status, 204);
    assert.equal((await t.get('/students')).body.total, 0);
    assert.equal((await t.get(`/staff/${cls.teacherStaffId}`)).status, 404, 'a teacher sees only their own staff record');
    assert.equal((await t.get(`/staff/${created.body.staff.id}`)).status, 200);
  });
});

describe('guardians and students', () => {
  it('links a second guardian, gives them a login, and unlinks them again', async () => {
    const student = cls.students[0];
    const g = await fresh.admin.post('/guardians', { fullName: `Father ${stamp}`, phone: '+919811111111' });
    assert.equal(g.status, 201);
    assert.equal((await fresh.admin.post(`/students/${student.id}/guardians`, { guardianId: g.body.id, relationship: 'FATHER' })).status, 201);
    assert.equal((await fresh.admin.post(`/students/${student.id}/guardians`, { relationship: 'FATHER' })).status, 400);
    const email = `father.${stamp}@${fresh.code.toLowerCase()}.test`;
    const acct = await fresh.admin.post(`/guardians/${g.body.id}/account`, { email });
    assert.equal(acct.status, 201);
    assert.equal((await fresh.admin.post(`/guardians/${g.body.id}/account`, { email: `again.${email}` })).status, 400);
    const father = await loginAs(s.base, fresh.code, email, acct.body.temporaryPassword);
    assert.deepEqual((await father.get('/portal/children')).body.map((c: any) => c.id), [student.id]);
    assert.equal((await father.get(`/guardians/${cls.students[1].guardianId}`)).status, 404, 'a parent cannot read another family');
    assert.equal((await fresh.admin.req('DELETE', `/api/v1/students/${student.id}/guardians/${g.body.id}`)).status, 204);
    assert.deepEqual((await father.get('/portal/children')).body, []);
    assert.equal((await father.get(`/students/${student.id}`)).status, 404);
  });

  it('refuses an email already used in the school', async () => {
    const g = await fresh.admin.post('/guardians', { fullName: `Dup ${stamp}`, phone: '+919822222222' });
    assert.equal((await fresh.admin.post(`/guardians/${g.body.id}/account`, { email: cls.students[0].parentEmail })).status, 409);
  });

  it('creates a student login that sees only that student', async () => {
    const email = `kid.${stamp}@${fresh.code.toLowerCase()}.test`;
    const acct = await fresh.admin.post(`/students/${cls.students[1].id}/account`, { email });
    assert.equal(acct.status, 201);
    const kid = await loginAs(s.base, fresh.code, email, acct.body.temporaryPassword);
    const list = (await kid.get('/students')).body;
    assert.deepEqual(list.items.map((x: any) => x.id), [cls.students[1].id]);
    assert.equal((await kid.post(`/students/${cls.students[1].id}/account`, { email: 'x@y.test' })).status, 403);
  });

  it('withdrawing a student closes the enrollment and disables their login', async () => {
    const school = await provisionSchool(s.base);
    const c = await buildClass(s.base, school, { students: 1 });
    const id = c.students[0].id;
    const email = `w.${stamp}@${school.code.toLowerCase()}.test`;
    const acct = await school.admin.post(`/students/${id}/account`, { email });
    const kid = await loginAs(s.base, school.code, email, acct.body.temporaryPassword);
    const r = await school.admin.patch(`/students/${id}`, { status: 'WITHDRAWN' });
    assert.equal(r.status, 200);
    assert.equal((await kid.get('/auth/me')).status, 401);
    const detail = (await school.admin.get(`/students/${id}`)).body;
    assert.equal(detail.status, 'WITHDRAWN');
    assert.equal(detail.enrollments[0].status, 'WITHDRAWN');
    assert.equal((await school.admin.get(`/students?status=ACTIVE`)).body.total, 0);
    // Re-enrolling makes the enrollment active again.
    const back = await school.admin.post(`/students/${id}/enrollment`, { sectionId: c.sectionId, rollNumber: 9 });
    assert.equal(back.status, 201, JSON.stringify(back.body));
    assert.equal(back.body.status, 'ACTIVE');
    assert.equal(back.body.rollNumber, 9);
  });

  it('student search and filters', async () => {
    const byName = (await fresh.admin.get(`/students?search=Pupil1`)).body;
    assert.ok(byName.items.every((x: any) => x.firstName === 'Pupil1'));
    const bySection = (await fresh.admin.get(`/students?sectionId=${cls.sectionId}`)).body;
    assert.equal(bySection.total, 2);
    assert.equal((await fresh.admin.get('/students?pageSize=500')).status, 400);
  });
});

describe('roles', () => {
  it('a custom role can be created, given permissions and assigned', async () => {
    const role = await fresh.admin.post('/roles', { key: `CLERK_${stamp}`.toUpperCase().slice(0, 40), name: 'Front office clerk' });
    assert.equal(role.status, 201, JSON.stringify(role.body));
    const set = await fresh.admin.put(`/roles/${role.body.id}/permissions`, { grants: [{ permission: 'students:read', scope: 'ALL' }, { permission: 'guardians:read', scope: 'ALL' }] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal((await fresh.admin.put(`/roles/${role.body.id}/permissions`, { grants: [{ permission: 'made:up', scope: 'ALL' }] })).status, 400);

    const email = `clerk2.${stamp}@${fresh.code.toLowerCase()}.test`;
    const staff = await fresh.admin.post('/staff', { fullName: 'Clerk Two', email, employeeCode: `K${stamp}`.slice(0, 20), designation: 'Clerk', staffType: 'NON_TEACHING' });
    const c = await loginAs(s.base, fresh.code, email, staff.body.temporaryPassword);
    assert.equal((await c.get('/students')).status, 403);
    assert.equal((await fresh.admin.post(`/users/${staff.body.staff.user.id}/roles`, { roleId: role.body.id })).status, 201);
    const total = (await fresh.admin.get('/students')).body.total;
    assert.equal((await c.get('/students')).body.total, total, 'new permissions apply on the next request');
    assert.equal((await fresh.admin.req('DELETE', `/api/v1/users/${staff.body.staff.user.id}/roles/${role.body.id}`)).status, 204);
    assert.equal((await c.get('/students')).status, 403);
  });

  it('a role manager cannot assign a role that carries permissions they do not hold', async () => {
    // A delegated "access manager" may manage roles but holds nothing else.
    const mgrRole = await fresh.admin.post('/roles', { key: `ACCESS_${stamp}`.toUpperCase().slice(0, 40), name: 'Access manager' });
    await fresh.admin.put(`/roles/${mgrRole.body.id}/permissions`, { grants: [{ permission: 'roles:read', scope: 'ALL' }, { permission: 'roles:manage', scope: 'ALL' }] });
    const email = `mgr.${stamp}@${fresh.code.toLowerCase()}.test`;
    const staff = await fresh.admin.post('/staff', { fullName: 'Access Manager', email, employeeCode: `M${stamp}`.slice(0, 20), designation: 'IT', staffType: 'NON_TEACHING' });
    await fresh.admin.post(`/users/${staff.body.staff.user.id}/roles`, { roleId: mgrRole.body.id });
    const mgr = await loginAs(s.base, fresh.code, email, staff.body.temporaryPassword);

    const roles = (await mgr.get('/roles')).body;
    const accountant = roles.find((r: any) => r.key === 'ACCOUNTANT');
    const r = await mgr.post(`/users/${staff.body.staff.user.id}/roles`, { roleId: accountant.id });
    assert.equal(r.status, 403, 'assigning the Accountant role to yourself would grant fees permissions you do not hold');
    const admin = roles.find((x: any) => x.key === 'SCHOOL_ADMIN');
    assert.equal((await mgr.post(`/users/${staff.body.staff.user.id}/roles`, { roleId: admin.id })).status, 403);
  });

  it('the last School Admin cannot be removed', async () => {
    const roles = (await fresh.admin.get('/roles')).body;
    const adminRole = roles.find((r: any) => r.key === 'SCHOOL_ADMIN');
    const me = (await fresh.admin.get('/auth/me')).body;
    assert.equal((await fresh.admin.req('DELETE', `/api/v1/users/${me.user.id}/roles/${adminRole.id}`)).status, 400);
  });
});

describe('teacher remarks', () => {
  it('the class teacher adds remarks; only shared ones reach the family', async () => {
    const st = cls.students[0];
    assert.equal((await cls.teacher.post(`/students/${st.id}/remarks`, { category: 'ACHIEVEMENT', text: 'Won the quiz', sharedWithFamily: true })).status, 201);
    assert.equal((await cls.teacher.post(`/students/${st.id}/remarks`, { category: 'SUPPORT_NEEDED', text: 'Needs reading help' })).status, 201);
    const forFamily = (await st.parent.get(`/students/${st.id}/remarks`)).body;
    assert.deepEqual(forFamily.map((r: any) => r.text), ['Won the quiz']);
    assert.equal((await cls.teacher.get(`/students/${st.id}/remarks`)).body.length, 2);
    assert.equal((await st.parent.post(`/students/${st.id}/remarks`, { category: 'ACADEMIC', text: 'x' })).status, 403);
    assert.equal((await cls.students[1].parent.get(`/students/${st.id}/remarks`)).status, 404);
  });
});
