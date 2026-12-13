import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { buildClass, Client, loginAs, PASSWORD, provisionSchool, startServer, todayIst, uniqueStamp, type FreshSchool, type TestServer } from './helpers.js';

/**
 * Phase 4: HR (staff leave and attendance), library, transport and admissions.
 * Workflow tests run in freshly provisioned schools so they never depend on, or
 * disturb, the seeded demo data. Role checks use the seeded GREENWOOD accounts.
 */
type Tx = import('../src/prisma/tenant-db.service.js').Tx;
type Built = Awaited<ReturnType<typeof buildClass>>;

let s: TestServer;
let school: FreshSchool;
let cls: Built;
let runFor: <T>(schoolId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;
let ids: { greenwood: string; stmarys: string };

/** The next date (from `from`, inclusive) that falls on an ISO weekday (1 = Monday … 7 = Sunday). */
function nextWeekday(iso: number, from = todayIst(1)) {
  const d = new Date(`${from}T00:00:00Z`);
  while ((d.getUTCDay() || 7) !== iso) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const plus = (date: string, days: number) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  s = await startServer();
  const { PrismaService } = await import('../src/prisma/prisma.service.js');
  const { TenantDb } = await import('../src/prisma/tenant-db.service.js');
  const prisma = s.app.get(PrismaService);
  const db = s.app.get(TenantDb);
  runFor = (schoolId, fn) => db.runFor(schoolId, fn);
  ids = {
    greenwood: (await prisma.school.findUniqueOrThrow({ where: { code: 'GREENWOOD' } })).id,
    stmarys: (await prisma.school.findUniqueOrThrow({ where: { code: 'STMARYS' } })).id,
  };
  school = await provisionSchool(s.base);
  cls = await buildClass(s.base, school, { students: 3 });
});
after(async () => { await s.app.close(); });

// ═══════════════════════════════ Database ═══════════════════════════════
describe('phase 4 database rules', () => {
  it('the new tables return nothing without a tenant and nothing from another school', async () => {
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const prisma = s.app.get(PrismaService);
    for (const n of [
      await prisma.staffLeaveRequest.count(), await prisma.staffAttendance.count(), await prisma.libraryBook.count(), await prisma.libraryLoan.count(),
      await prisma.transportRoute.count(), await prisma.transportAssignment.count(), await prisma.admissionApplication.count(),
    ]) assert.equal(n, 0);
    assert.equal(await runFor(ids.greenwood, (tx) => tx.libraryBook.count({ where: { schoolId: ids.stmarys } })), 0);
    await assert.rejects(runFor(ids.greenwood, (tx) => tx.transportVehicle.create({ data: { schoolId: ids.stmarys, registrationNumber: 'XX00X0000', capacity: 10 } })));
  });

  it('the migration that upgrades existing schools grants the same phase 4 permissions as new schools get', async () => {
    const { SYSTEM_ROLES, expandGrants } = await import('../src/modules/access/system-roles.js');
    const sql = readFileSync(new URL('../../prisma/migrations/20261214090000_management/migration.sql', import.meta.url), 'utf8');
    const fromSql = new Set([...sql.matchAll(/\('([A-Z_]+)', '([a-z_.]+:[a-z_]+)', '([A-Z]+)'\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`));
    // Grants that existed before phase 4 (they were in the catalogue from the start).
    const before = new Set(['PRINCIPAL hr.leave:read ALL', 'PRINCIPAL hr.leave:approve ALL', 'HR_MANAGER hr.leave:read ALL', 'HR_MANAGER hr.leave:approve ALL',
      'LIBRARIAN library:manage ALL', 'TRANSPORT_MANAGER transport:manage ALL', 'SCHOOL_ADMIN hr.leave:read ALL', 'SCHOOL_ADMIN hr.leave:approve ALL',
      'SCHOOL_ADMIN library:manage ALL', 'SCHOOL_ADMIN transport:manage ALL']);
    const phase4 = /^(hr\.|library:|transport:|admissions:)/;
    const fromCode = new Set(SYSTEM_ROLES.flatMap((r) => expandGrants(r.grants).filter((g) => phase4.test(g.permission)).map((g) => `${r.key} ${g.permission} ${g.scope}`)).filter((k) => !before.has(k)));
    assert.deepEqual([...fromSql].sort(), [...fromCode].sort());
  });

  it('a seeded school (upgraded by the migration) gives its roles the phase 4 permissions', async () => {
    const teacher = await loginAs(s.base, 'GREENWOOD', 'teacher@greenwood.demo');
    const me = (await teacher.get('/auth/me')).body;
    const perms: string[] = Array.isArray(me.permissions) ? me.permissions.map((p: any) => (typeof p === 'string' ? p : p.permission)) : Object.keys(me.permissions);
    for (const p of ['hr.leave:apply', 'hr.leave:read', 'library:read', 'transport:read']) assert.ok(perms.some((x) => x.startsWith(p)), `${p} missing in ${JSON.stringify(me.permissions)}`);
  });
});

// ═══════════════════════════════ HR ═══════════════════════════════
describe('staff leave', () => {
  let cl: string;
  let lop: string;
  let leaveId: string;

  it('HR sets leave types; staff cannot', async () => {
    const r = await school.admin.post('/hr/leave-types', { code: 'cl', name: 'Casual leave', annualDays: 3 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.code, 'CL');
    cl = r.body.id;
    lop = (await school.admin.post('/hr/leave-types', { code: 'LOP', name: 'Leave without pay', isPaid: false })).body.id;
    assert.equal((await school.admin.post('/hr/leave-types', { code: 'CL', name: 'Again' })).status, 409);
    assert.equal((await cls.teacher.post('/hr/leave-types', { code: 'XL', name: 'Extra' })).status, 403);
    const types = (await cls.teacher.get('/hr/leave-types')).body;
    assert.deepEqual(types.map((t: any) => t.code).sort(), ['CL', 'LOP']);
  });

  it('a teacher applies for their own leave; working days only are counted', async () => {
    const monday = nextWeekday(1);
    const r = await cls.teacher.post('/hr/leave', { leaveTypeId: cl, fromDate: plus(monday, -1), toDate: plus(monday, 1), reason: 'Family function' }); // Sunday to Tuesday
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.days, 2, 'Sunday is not a working day');
    assert.equal(r.body.status, 'PENDING');
    assert.equal(r.body.canReview, false);
    leaveId = r.body.id;
    const bal = (await cls.teacher.get('/hr/leave/balance')).body.find((b: any) => b.leaveType.code === 'CL');
    assert.deepEqual([bal.annualDays, bal.pending, bal.approved, bal.remaining], [3, 2, 0, 1]);
  });

  it('refuses overlaps, ranges with no working day, bad half days and going over the allowance', async () => {
    const monday = nextWeekday(1);
    const overlap = await cls.teacher.post('/hr/leave', { leaveTypeId: lop, fromDate: plus(monday, 1), toDate: plus(monday, 1), reason: 'Overlap' });
    assert.equal(overlap.status, 409);
    const sunday = nextWeekday(7, plus(monday, 7));
    assert.equal((await cls.teacher.post('/hr/leave', { leaveTypeId: lop, fromDate: sunday, toDate: sunday, reason: 'Sunday' })).status, 400);
    assert.equal((await cls.teacher.post('/hr/leave', { leaveTypeId: lop, fromDate: plus(monday, 8), toDate: plus(monday, 9), halfDay: true, reason: 'Half' })).status, 400);
    const over = await cls.teacher.post('/hr/leave', { leaveTypeId: cl, fromDate: plus(monday, 8), toDate: plus(monday, 9), reason: 'Too much' });
    assert.equal(over.status, 409);
    assert.match(over.body.message, /Only 1 day of Casual leave left/);
    const half = await cls.teacher.post('/hr/leave', { leaveTypeId: cl, fromDate: plus(monday, 8), toDate: plus(monday, 8), halfDay: true, reason: 'Half day' });
    assert.equal(half.status, 201, JSON.stringify(half.body));
    assert.equal(half.body.days, 0.5);
    assert.equal((await cls.teacher.post(`/hr/leave/${half.body.id}/cancel`)).status, 201);
    const unpaid = await cls.teacher.post('/hr/leave', { leaveTypeId: lop, fromDate: plus(monday, 14), toDate: plus(monday, 19), reason: 'Long trip' });
    assert.equal(unpaid.status, 201, 'no allowance limit on unpaid leave');
    assert.equal((await cls.teacher.post(`/hr/leave/${unpaid.body.id}/cancel`)).status, 201);
  });

  it('only HR decides; staff see only their own applications', async () => {
    assert.equal((await cls.teacher.post(`/hr/leave/${leaveId}/review`, { decision: 'APPROVED' })).status, 403);
    const mine = (await cls.teacher.get('/hr/leave')).body;
    assert.ok(mine.length >= 1 && mine.every((x: any) => x.staff.id === cls.teacherStaffId));
    const all = (await school.admin.get('/hr/leave?status=PENDING')).body;
    const row = all.find((x: any) => x.id === leaveId);
    assert.equal(row.canReview, true);
    const r = await school.admin.post(`/hr/leave/${leaveId}/review`, { decision: 'APPROVED', note: 'Enjoy' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'APPROVED');
    assert.equal((await school.admin.post(`/hr/leave/${leaveId}/review`, { decision: 'REJECTED' })).status, 409, 'decided once');
    const bal = (await cls.teacher.get('/hr/leave/balance')).body.find((b: any) => b.leaveType.code === 'CL');
    assert.deepEqual([bal.approved, bal.pending, bal.remaining], [2, 0, 1]);
  });

  it('nobody approves their own leave, not even HR', async () => {
    const hr = await loginAs(s.base, 'GREENWOOD', 'hr@greenwood.demo');
    const type = (await hr.get('/hr/leave-types')).body.find((t: any) => t.code === 'LOP');
    const day = nextWeekday(3, todayIst(60));
    const mine = await hr.post('/hr/leave', { leaveTypeId: type.id, fromDate: day, toDate: day, reason: 'Own leave test' });
    assert.equal(mine.status, 201, JSON.stringify(mine.body));
    assert.equal(mine.body.canReview, false);
    assert.equal((await hr.post(`/hr/leave/${mine.body.id}/review`, { decision: 'APPROVED' })).status, 403);
    assert.equal((await hr.post(`/hr/leave/${mine.body.id}/cancel`)).status, 201);
  });

  it('approving leave turns days already marked absent into leave', async () => {
    const day = nextWeekday(2, todayIst(-9));
    assert.equal((await school.admin.put('/hr/attendance', { date: day, entries: [{ staffId: cls.teacherStaffId, status: 'ABSENT' }] })).status, 200);
    const late = await cls.teacher.post('/hr/leave', { leaveTypeId: lop, fromDate: day, toDate: day, reason: 'Was unwell' });
    assert.equal(late.status, 201, JSON.stringify(late.body));
    assert.equal(late.body.canCancel, true, 'still pending');
    await school.admin.post(`/hr/leave/${late.body.id}/review`, { decision: 'APPROVED' });
    const roll = (await school.admin.get(`/hr/attendance?date=${day}`)).body;
    const me = roll.rows.find((r: any) => r.staffId === cls.teacherStaffId);
    assert.equal(me.status, 'ON_LEAVE');
    assert.equal(me.leave.type, 'Leave without pay');
    const cancel = await cls.teacher.post(`/hr/leave/${late.body.id}/cancel`);
    assert.equal(cancel.status, 409, 'leave that has started cannot be withdrawn');
  });

  it('families and other schools see no staff leave', async () => {
    assert.equal((await cls.students[0].parent.get('/hr/leave')).status, 403);
    assert.equal((await cls.students[0].parent.get('/hr/leave-types')).status, 403);
    const other = await loginAs(s.base, 'STMARYS', 'hr@stmarys.demo');
    assert.equal((await other.post(`/hr/leave/${leaveId}/review`, { decision: 'REJECTED' })).status, 404);
    assert.ok(!(await other.get('/hr/leave')).body.some((x: any) => x.id === leaveId));
  });
});

describe('staff attendance', () => {
  it('HR marks the roll; the future, unknown staff and duplicates are refused', async () => {
    const today = todayIst();
    const roll = (await school.admin.get(`/hr/attendance?date=${today}`)).body;
    assert.ok(roll.rows.some((r: any) => r.staffId === cls.teacherStaffId));
    const entries = roll.rows.map((r: any) => ({ staffId: r.staffId, status: 'PRESENT' }));
    const r = await school.admin.put('/hr/attendance', { date: today, entries });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.saved, entries.length);
    const after = (await school.admin.get(`/hr/attendance?date=${today}`)).body;
    assert.equal(after.summary.present, entries.length);
    assert.equal((await school.admin.put('/hr/attendance', { date: todayIst(1), entries })).status, 400);
    assert.equal((await school.admin.put('/hr/attendance', { date: today, entries: [...entries, entries[0]] })).status, 400);
    assert.equal((await school.admin.put('/hr/attendance', { date: today, entries: [{ staffId: '00000000-0000-4000-8000-000000000000', status: 'PRESENT' }] })).status, 404);
  });

  it('a teacher sees their own month but not the roll, and cannot mark', async () => {
    const mine = await cls.teacher.get(`/hr/attendance/month?month=${todayIst().slice(0, 7)}`);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.ok(mine.body.days.some((d: any) => d.date === todayIst() && d.status === 'PRESENT'));
    assert.equal((await cls.teacher.get('/hr/attendance')).status, 403);
    assert.equal((await cls.teacher.put('/hr/attendance', { date: todayIst(), entries: [{ staffId: cls.teacherStaffId, status: 'PRESENT' }] })).status, 403);
    const someoneElse = (await school.admin.get('/hr/attendance')).body.rows.find((r: any) => r.staffId !== cls.teacherStaffId);
    if (someoneElse) assert.equal((await cls.teacher.get(`/hr/attendance/month?staffId=${someoneElse.staffId}`)).status, 404);
    const report = (await school.admin.get(`/hr/attendance/report?month=${todayIst().slice(0, 7)}`)).body;
    assert.ok(report.rows.find((r: any) => r.staffId === cls.teacherStaffId).present >= 1);
  });
});

// ═══════════════════════════════ Library ═══════════════════════════════
describe('library', () => {
  let book: any;
  const [s1, s2] = [0, 1];

  it('the librarian adds a title with numbered copies; a bad ISBN is refused', async () => {
    assert.equal((await school.admin.post('/library/books', { title: 'Bad', isbn: '978-0-00-000000-1' })).status, 400);
    const r = await school.admin.post('/library/books', { title: 'Malgudi Days', author: 'R. K. Narayan', isbn: '978-0-14-303965-5', category: 'Fiction', copies: 3 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    book = r.body;
    assert.deepEqual(book.copies.map((c: any) => c.accessionNumber), ['A00001', 'A00002', 'A00003']);
    assert.equal(book.isbn, '9780143039655');
    const more = await school.admin.post(`/library/books/${book.id}/copies`, { count: 1 });
    assert.equal(more.body[0].accessionNumber, 'A00004');
    assert.equal((await school.admin.post(`/library/books/${book.id}/copies`, { accessionNumbers: ['A00001'] })).status, 409);
    await school.admin.post('/library/books', { title: 'Wings of Fire', author: 'A. P. J. Abdul Kalam', category: 'Biography', copies: 1 });
  });

  it('families search the catalogue but cannot run the desk', async () => {
    const p = cls.students[s1].parent;
    const found = await p.get('/library/books?search=malgudi');
    assert.equal(found.status, 200);
    assert.equal(found.body.items[0].availableCopies, 4);
    assert.equal((await p.get('/library/books?search=A00002')).body.items[0].id, book.id, 'search by accession number');
    assert.ok(found.body.categories.includes('Biography'));
    assert.equal((await p.post('/library/loans', { accessionNumber: 'A00001', studentId: cls.students[s1].id })).status, 403);
    assert.equal((await p.get('/library/summary')).status, 403);
  });

  it('issues a copy once; limits and copy status are enforced', async () => {
    const r = await school.admin.post('/library/loans', { accessionNumber: 'a00001', studentId: cls.students[s1].id });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.borrower.kind, 'STUDENT');
    assert.equal(r.body.dueOn.slice(0, 10), todayIst(14));
    assert.equal((await school.admin.post('/library/loans', { accessionNumber: 'A00001', studentId: cls.students[s2].id })).status, 409, 'already issued');
    assert.equal((await school.admin.post('/library/loans', { accessionNumber: 'A00002', studentId: cls.students[s1].id })).status, 201);
    const third = await school.admin.post('/library/loans', { accessionNumber: 'A00003', studentId: cls.students[s1].id });
    assert.equal(third.status, 409);
    assert.match(third.body.message, /limit is 2/);
    assert.equal((await school.admin.post('/library/loans', { accessionNumber: 'A00003', studentId: cls.students[s1].id, staffId: cls.teacherStaffId })).status, 400, 'one borrower');
    const copy4 = book.copies.length ? (await school.admin.get(`/library/books/${book.id}`)).body.copies.find((c: any) => c.accessionNumber === 'A00004') : null;
    assert.equal((await school.admin.patch(`/library/copies/${copy4.id}`, { status: 'WITHDRAWN' })).status, 200);
    assert.equal((await school.admin.post('/library/loans', { accessionNumber: 'A00004', staffId: cls.teacherStaffId })).status, 409, 'withdrawn copy');
    assert.equal((await school.admin.post('/library/loans', { accessionNumber: 'NOPE1', staffId: cls.teacherStaffId })).status, 404);
  });

  it('two desks issuing the same copy at once: exactly one succeeds', async () => {
    const [a, b] = await Promise.all([
      school.admin.post('/library/loans', { accessionNumber: 'A00003', studentId: cls.students[s2].id }),
      school.admin.post('/library/loans', { accessionNumber: 'A00003', staffId: cls.teacherStaffId }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    const loans = (await school.admin.get('/library/loans?accessionNumber=A00003')).body.items;
    assert.equal(loans.length, 1);
  });

  it('parents see only their own child\'s loans', async () => {
    const mine = (await cls.students[s1].parent.get('/library/loans')).body.items;
    assert.equal(mine.length, 2);
    assert.ok(mine.every((l: any) => l.borrower.id === cls.students[s1].id));
    const other = (await cls.students[2].parent.get('/library/loans')).body.items;
    assert.equal(other.length, 0);
    assert.equal((await cls.students[2].parent.get(`/library/loans?studentId=${cls.students[s1].id}`)).body.items.length, 0);
  });

  it('an overdue book shows its fine, blocks new loans and cannot be renewed; returning fixes the fine', async () => {
    const loan = (await school.admin.get(`/library/loans?studentId=${cls.students[s1].id}&accessionNumber=A00001`)).body.items[0];
    await runFor(school.id, (tx) => tx.libraryLoan.update({ where: { id: loan.id }, data: { issuedOn: new Date(`${todayIst(-20)}T00:00:00Z`), dueOn: new Date(`${todayIst(-6)}T00:00:00Z`) } }));
    const overdue = (await school.admin.get('/library/loans?state=overdue')).body.items.find((l: any) => l.id === loan.id);
    assert.deepEqual([overdue.overdueDays, overdue.fineSoFarPaise], [6, 1_200]);
    assert.equal((await school.admin.post(`/library/loans/${loan.id}/renew`)).status, 409);
    await school.admin.post(`/library/loans/${(await school.admin.get(`/library/loans?accessionNumber=A00002`)).body.items[0].id}/return`, {});
    const blocked = await school.admin.post('/library/loans', { accessionNumber: 'A00002', studentId: cls.students[s1].id });
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /overdue/);
    const back = await school.admin.post(`/library/loans/${loan.id}/return`, {});
    assert.equal(back.status, 201, JSON.stringify(back.body));
    assert.deepEqual([back.body.finePaise, back.body.fineDuePaise, back.body.fineWaived], [1_200, 1_200, false]);
    assert.equal((await school.admin.post(`/library/loans/${loan.id}/return`, {})).status, 409, 'returned once');
    const summary = (await school.admin.get('/library/summary')).body;
    assert.ok(summary.finesThisMonthPaise >= 1_200);
  });

  it('renewals extend the loan up to the limit; a waived fine is recorded as waived; a lost copy leaves the shelf', async () => {
    const issued = await school.admin.post('/library/loans', { accessionNumber: 'A00001', staffId: cls.teacherStaffId });
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    assert.equal(issued.body.dueOn.slice(0, 10), todayIst(30), 'staff borrow for 30 days');
    assert.equal((await school.admin.post(`/library/loans/${issued.body.id}/renew`)).status, 201);
    assert.equal((await school.admin.post(`/library/loans/${issued.body.id}/renew`)).status, 201);
    assert.equal((await school.admin.post(`/library/loans/${issued.body.id}/renew`)).status, 409, 'two renewals at most');
    await runFor(school.id, (tx) => tx.libraryLoan.update({ where: { id: issued.body.id }, data: { dueOn: new Date(`${todayIst(-3)}T00:00:00Z`), issuedOn: new Date(`${todayIst(-40)}T00:00:00Z`) } }));
    const waived = await school.admin.post(`/library/loans/${issued.body.id}/return`, { waiveFine: true });
    assert.deepEqual([waived.body.finePaise, waived.body.fineWaived, waived.body.waivedPaise], [0, true, 600]);
    const lostLoan = await school.admin.post('/library/loans', { accessionNumber: 'A00002', staffId: cls.teacherStaffId });
    const lost = await school.admin.post(`/library/loans/${lostLoan.body.id}/return`, { lost: true });
    assert.equal(lost.body.lost, true);
    const copies = (await school.admin.get(`/library/books/${book.id}`)).body.copies;
    assert.equal(copies.find((c: any) => c.accessionNumber === 'A00002').status, 'LOST');
    assert.equal(copies.find((c: any) => c.accessionNumber === 'A00001').status, 'AVAILABLE');
  });

  it('another school\'s librarian cannot see or lend these books', async () => {
    const other = await loginAs(s.base, 'STMARYS', 'library@stmarys.demo');
    assert.equal((await other.get(`/library/books/${book.id}`)).status, 404);
    assert.equal((await other.post('/library/loans', { accessionNumber: 'A00099', studentId: cls.students[0].id })).status, 404);
  });
});

// ═══════════════════════════════ Transport ═══════════════════════════════
describe('transport', () => {
  let small: any;
  let big: any;
  let route: any;

  it('sets up vehicles and a route with ordered stops', async () => {
    small = (await school.admin.post('/transport/vehicles', { registrationNumber: 'ka 01 f 1001', capacity: 1, driverName: 'Ravi Kumar', driverPhone: '+919800000001', insuranceValidTill: todayIst(10) })).body;
    assert.equal(small.registrationNumber, 'KA 01 F 1001');
    big = (await school.admin.post('/transport/vehicles', { registrationNumber: 'KA01F2002', capacity: 30 })).body;
    assert.equal((await school.admin.post('/transport/vehicles', { registrationNumber: 'KA01F2002', capacity: 30 })).status, 409);
    const r = await school.admin.post('/transport/routes', {
      code: 'r1', name: 'Lake View – School', vehicleId: small.id,
      stops: [{ name: 'Lake View', pickupTime: '07:10', dropTime: '15:40' }, { name: 'Market', pickupTime: '07:25', dropTime: '15:25' }],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    route = r.body;
    assert.deepEqual(route.stops.map((x: any) => [x.sequence, x.name]), [[1, 'Lake View'], [2, 'Market']]);
    assert.equal((await school.admin.post('/transport/routes', { code: 'R2', name: 'Bad time', stops: [{ name: 'X', pickupTime: '25:00' }] })).status, 400);
  });

  it('seats never exceed the vehicle\'s capacity', async () => {
    const first = await school.admin.post('/transport/assignments', { studentId: cls.students[0].id, routeId: route.id, stopId: route.stops[1].id });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.stop.name, 'Market');
    const full = await school.admin.post('/transport/assignments', { studentId: cls.students[1].id, routeId: route.id, stopId: route.stops[0].id });
    assert.equal(full.status, 409);
    assert.match(full.body.message, /full/);
    const moved = await school.admin.post('/transport/assignments', { studentId: cls.students[0].id, routeId: route.id, stopId: route.stops[0].id });
    assert.equal(moved.status, 201, 'changing stop on the same route needs no new seat');
    assert.equal((await school.admin.patch(`/transport/vehicles/${big.id}`, { capacity: 1 })).status, 200);
    assert.equal((await school.admin.patch(`/transport/vehicles/${small.id}`, { capacity: 0 })).status, 400);
  });

  it('two seats given at once on the last place: only one succeeds', async () => {
    await school.admin.patch(`/transport/routes/${route.id}`, { vehicleId: big.id });
    await school.admin.patch(`/transport/vehicles/${big.id}`, { capacity: 2 });
    const [a, b] = await Promise.all([
      school.admin.post('/transport/assignments', { studentId: cls.students[1].id, routeId: route.id, stopId: route.stops[0].id }),
      school.admin.post('/transport/assignments', { studentId: cls.students[2].id, routeId: route.id, stopId: route.stops[0].id }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    const loser = a.status === 409 ? cls.students[1].id : cls.students[2].id;
    assert.equal((await school.admin.patch(`/transport/vehicles/${big.id}`, { capacity: 1 })).status, 409, 'two riders on the route');
    assert.equal((await school.admin.patch(`/transport/routes/${route.id}`, { vehicleId: small.id })).status, 409, 'smaller vehicle cannot take the route');
    assert.equal((await school.admin.delete(`/transport/assignments/${a.status === 201 ? cls.students[1].id : cls.students[2].id}`)).status, 204);
    assert.equal((await school.admin.delete(`/transport/assignments/${loser}`)).status, 404);
  });

  it('a stop with students cannot be removed; stops can be reordered and added', async () => {
    const [lake, market] = route.stops;
    const refused = await school.admin.put(`/transport/routes/${route.id}/stops`, { stops: [{ id: market.id, name: 'Market' }] });
    assert.equal(refused.status, 409);
    const r = await school.admin.put(`/transport/routes/${route.id}/stops`, { stops: [{ id: market.id, name: 'Market', pickupTime: '07:05' }, { name: 'Temple Road', pickupTime: '07:15' }, { id: lake.id, name: 'Lake View', pickupTime: '07:30' }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.map((x: any) => x.name), ['Market', 'Temple Road', 'Lake View']);
    assert.equal((await school.admin.put(`/transport/routes/${route.id}/stops`, { stops: [{ name: 'A' }, { name: 'a' }] })).status, 400, 'duplicate names');
    const wrongStop = await school.admin.post('/transport/assignments', { studentId: cls.students[1].id, routeId: route.id, stopId: '00000000-0000-4000-8000-000000000000' });
    assert.equal(wrongStop.status, 400);
  });

  it('a parent sees their child\'s bus, stop, timings and driver, and nothing else', async () => {
    const mine = await cls.students[0].parent.get('/transport/my');
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.length, 1);
    assert.equal(mine.body[0].transport.stop.name, 'Lake View');
    assert.equal(mine.body[0].transport.stop.pickupTime, '07:30');
    assert.equal(mine.body[0].transport.route.vehicle.registrationNumber, 'KA01F2002');
    const other = (await cls.students[1].parent.get('/transport/my')).body;
    assert.deepEqual([other.length, other[0].transport], [1, null]);
    assert.equal((await cls.students[0].parent.get('/transport/routes')).status, 403);
    assert.equal((await cls.students[0].parent.post('/transport/assignments', { studentId: cls.students[0].id, routeId: route.id, stopId: route.stops[0].id })).status, 403);
    const riders = (await cls.students[1].parent.get('/transport/riders')).body;
    assert.deepEqual(riders, [], 'riders list only shows their own child');
  });

  it('the class teacher sees who in their class takes the bus; the summary flags vehicle documents', async () => {
    const riders = (await cls.teacher.get('/transport/riders')).body;
    assert.deepEqual(riders.map((r: any) => r.student.id), [cls.students[0].id]);
    const sum = (await school.admin.get('/transport/summary')).body;
    assert.equal(sum.riders, 1);
    assert.ok(sum.alerts.some((x: any) => x.registrationNumber === 'KA 01 F 1001' && x.document === 'INSURANCE' && !x.expired));
    assert.equal((await cls.teacher.get('/transport/summary')).status, 403);
  });
});

// ═══════════════════════════════ Admissions ═══════════════════════════════
describe('admissions', () => {
  let form: any;
  let enquiry: { applicationNumber: string };
  let appId: string;
  const dob = `${Number(todayIst().slice(0, 4)) - 10}-05-10`; // about ten at the start of the year
  const publicBody = () => ({
    academicYearId: cls.academicYearId, gradeId: cls.gradeId, firstName: 'Asha', lastName: 'Rao', dateOfBirth: dob, gender: 'FEMALE',
    guardianName: 'Kiran Rao', guardianRelation: 'MOTHER', guardianPhone: '+91 98450 12345', guardianEmail: 'Kiran@Example.com',
  });

  it('the public form is closed until the school turns it on', async () => {
    const anon = new Client(s.base);
    assert.equal((await anon.get(`/admissions/public/${school.code}`)).status, 404);
    assert.equal((await anon.post(`/admissions/public/${school.code}/enquiries`, publicBody())).status, 404);
    assert.equal((await school.admin.patch('/school', { settings: { onlineAdmissions: true } })).status, 200);
    const r = await anon.get(`/admissions/public/${school.code.toLowerCase()}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    form = r.body;
    assert.ok(form.grades.some((g: any) => g.id === cls.gradeId));
    assert.ok(form.years.some((y: any) => y.id === cls.academicYearId));
    assert.equal((await anon.get('/admissions/public/NO_SUCH_SCHOOL')).status, 404);
  });

  it('a parent sends an enquiry without signing in; sending it twice keeps one', async () => {
    const anon = new Client(s.base);
    const r = await anon.post(`/admissions/public/${school.code}/enquiries`, publicBody());
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.applicationNumber, /^ADM-\d{4}-0001$/);
    assert.equal(r.body.alreadyReceived, false);
    enquiry = r.body;
    const again = await anon.post(`/admissions/public/${school.code}/enquiries`, { ...publicBody(), firstName: 'ASHA' });
    assert.deepEqual([again.body.applicationNumber, again.body.alreadyReceived], [enquiry.applicationNumber, true]);
    assert.equal((await anon.post(`/admissions/public/${school.code}/enquiries`, { ...publicBody(), guardianPhone: '12' })).status, 400);
    assert.equal((await anon.post(`/admissions/public/${school.code}/enquiries`, { ...publicBody(), gradeId: '00000000-0000-4000-8000-000000000000' })).status, 404);
    assert.equal((await anon.post(`/admissions/public/${school.code}/enquiries`, { ...publicBody(), dateOfBirth: todayIst() })).status, 400, 'a newborn');
    // The form cannot plant data in another school by passing that school's class.
    const gwGrade = await runFor(ids.greenwood, (tx) => tx.grade.findFirstOrThrow());
    assert.equal((await anon.post(`/admissions/public/${school.code}/enquiries`, { ...publicBody(), gradeId: gwGrade.id, firstName: 'Other' })).status, 404);
  });

  it('the office moves it through the pipeline; impossible moves are refused', async () => {
    const list = (await school.admin.get('/admissions')).body;
    assert.equal(list.counts.ENQUIRY, 1);
    assert.equal(list.onlineForm, true);
    const app = list.items.find((x: any) => x.applicationNumber === enquiry.applicationNumber);
    appId = app.id;
    assert.deepEqual([app.source, app.guardianPhone, app.guardianEmail, app.ageAtStart >= 9], ['ONLINE', '+919845012345', 'kiran@example.com', true]);
    assert.deepEqual(app.nextSteps, ['APPLIED', 'REJECTED', 'WITHDRAWN']);
    assert.equal((await school.admin.post(`/admissions/${appId}/status`, { status: 'OFFERED' })).status, 409);
    assert.equal((await school.admin.post(`/admissions/${appId}/status`, { status: 'APPLIED' })).status, 201);
    assert.equal((await school.admin.post(`/admissions/${appId}/status`, { status: 'INTERVIEW' })).status, 400, 'needs a time');
    const iv = await school.admin.post(`/admissions/${appId}/status`, { status: 'INTERVIEW', interviewAt: `${todayIst(3)}T10:30:00+05:30` });
    assert.equal(iv.status, 201, JSON.stringify(iv.body));
    assert.equal(new Date(iv.body.interviewAt).toISOString(), new Date(`${todayIst(3)}T05:00:00Z`).toISOString());
    assert.equal(iv.body.canAdmit, false);
    const offer = await school.admin.post(`/admissions/${appId}/status`, { status: 'OFFERED', note: 'Good interview' });
    assert.deepEqual([offer.body.status, offer.body.decisionNote, offer.body.canAdmit], ['OFFERED', 'Good interview', true]);
    const detail = (await school.admin.get(`/admissions/${appId}`)).body;
    assert.deepEqual(detail.history.map((h: any) => h.action), ['enquiry_received', 'applied', 'interview', 'offered']);
    assert.equal(detail.history[0].by, 'Online form');
    assert.ok(detail.sections.some((x: any) => x.id === cls.sectionId));
  });

  it('admitting creates the student, enrollment and guardian, once', async () => {
    const otherGrade = await school.admin.post('/academics/grades', { name: `Class X${uniqueStamp()}`.slice(0, 20), code: `X${uniqueStamp()}`.slice(0, 8), sortOrder: 50 });
    const otherSection = await school.admin.post('/academics/sections', { academicYearId: cls.academicYearId, gradeId: otherGrade.body.id, name: 'A' });
    assert.equal((await school.admin.post(`/admissions/${appId}/admit`, { sectionId: otherSection.body.id })).status, 400, 'wrong class');
    const r = await school.admin.post(`/admissions/${appId}/admit`, { sectionId: cls.sectionId, rollNumber: 40 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'ADMITTED');
    assert.equal(r.body.linkedExistingGuardian, false);
    const student = (await school.admin.get(`/students/${r.body.student.id}`)).body;
    assert.deepEqual([student.firstName, student.lastName, student.dateOfBirth.slice(0, 10)], ['Asha', 'Rao', dob]);
    assert.equal(student.enrollments[0].section.id, cls.sectionId);
    assert.deepEqual([student.guardians[0].guardian.fullName, student.guardians[0].guardian.phone, student.guardians[0].relationship], ['Kiran Rao', '+919845012345', 'MOTHER']);
    assert.equal((await school.admin.post(`/admissions/${appId}/admit`, { sectionId: cls.sectionId })).status, 409, 'admitted once');
    assert.equal((await school.admin.patch(`/admissions/${appId}`, { notes: 'late edit' })).status, 409, 'closed');
  });

  it('a sibling is linked to the parent the school already has (matched by phone)', async () => {
    const existing = (await school.admin.get(`/students/${cls.students[0].id}`)).body.guardians[0].guardian;
    const created = await school.admin.post('/admissions', { ...publicBody(), firstName: 'Sibling', guardianName: existing.fullName, guardianPhone: existing.phone, status: 'APPLIED' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.source, 'OFFICE');
    assert.equal((await school.admin.post('/admissions', { ...publicBody(), firstName: 'Sibling', guardianName: existing.fullName, guardianPhone: existing.phone })).status, 409, 'already open');
    await school.admin.post(`/admissions/${created.body.id}/status`, { status: 'OFFERED' });
    const admitted = await school.admin.post(`/admissions/${created.body.id}/admit`, { sectionId: cls.sectionId });
    assert.equal(admitted.status, 201, JSON.stringify(admitted.body));
    assert.equal(admitted.body.linkedExistingGuardian, true);
    const children = (await cls.students[0].parent.get('/portal/children')).body.map((c: any) => c.id);
    assert.ok(children.includes(admitted.body.student.id), 'the parent\'s login now shows both children');
  });

  it('the principal runs the pipeline but cannot admit; other staff and families see nothing', async () => {
    const principal = await loginAs(s.base, 'GREENWOOD', 'principal@greenwood.demo');
    const list = await principal.get('/admissions?status=OFFERED');
    assert.equal(list.status, 200);
    const offered = list.body.items[0];
    assert.equal(offered.canAdmit, false);
    const section = await runFor(ids.greenwood, (tx) => tx.section.findFirstOrThrow({ where: { gradeId: offered.grade.id, academicYearId: offered.academicYear.id } }).catch(() => null));
    assert.equal((await principal.post(`/admissions/${offered.id}/admit`, { sectionId: section?.id ?? offered.id })).status, 403);
    assert.equal((await (await loginAs(s.base, 'GREENWOOD', 'accounts@greenwood.demo')).get('/admissions')).status, 403);
    assert.equal((await (await loginAs(s.base, 'GREENWOOD', 'parent@greenwood.demo')).get('/admissions')).status, 403);
    assert.equal((await (await loginAs(s.base, 'STMARYS', 'admin@stmarys.demo')).get(`/admissions/${appId}`)).status, 404);
  });
});

// ═══════════════════════════════ Seeded demo ═══════════════════════════════
describe('phase 4 demo data', () => {
  it('each demo role opens its module with data', async () => {
    const hr = await loginAs(s.base, 'GREENWOOD', 'hr@greenwood.demo');
    assert.ok((await hr.get('/hr/leave?status=PENDING')).body.length > 0);
    const lib = await loginAs(s.base, 'GREENWOOD', 'library@greenwood.demo');
    const sum = (await lib.get('/library/summary')).body;
    assert.ok(sum.titles > 20 && sum.booksOut > 5 && sum.overdue > 0, JSON.stringify(sum));
    const tr = await loginAs(s.base, 'GREENWOOD', 'transport@greenwood.demo');
    const ts = (await tr.get('/transport/summary')).body;
    assert.ok(ts.routes >= 4 && ts.riders > 10 && ts.alerts.length >= 1, JSON.stringify(ts));
    const parent = await loginAs(s.base, 'GREENWOOD', 'parent@greenwood.demo');
    const bus = (await parent.get('/transport/my')).body;
    assert.ok(bus.length === 2 && bus.every((c: any) => c.transport), 'both children ride');
    const loans = (await parent.get('/library/loans')).body.items;
    assert.ok(loans.some((l: any) => l.overdueDays > 0), 'the Class 9 child has an overdue book');
    const teacher = await loginAs(s.base, 'GREENWOOD', 'teacher@greenwood.demo');
    assert.ok((await teacher.get('/hr/leave/balance')).body.some((b: any) => b.approved > 0));
    const anon = new Client(s.base);
    assert.equal((await anon.get('/admissions/public/GREENWOOD')).status, 200);
    void PASSWORD;
  });
});
