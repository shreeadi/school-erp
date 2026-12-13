/**
 * Phase 4 demo data: staff leave and attendance, a school library with loans,
 * bus routes with students on them, and an admissions pipeline. Everything is
 * synthetic. The demo accounts get something to see: teacher@ has leave and a
 * library book, student@ has a bus seat and a book, parent@'s Class 9 child has
 * an overdue book, and both children ride the same route.
 */
import { fakerEN_IN as faker } from '@faker-js/faker';

type TenantDb = import('../src/prisma/tenant-db.service.js').TenantDb;
type Tx = import('../src/prisma/tenant-db.service.js').Tx;
type PrismaService = import('../src/prisma/prisma.service.js').PrismaService;

const { addDays, isoWeekday, schoolToday } = await import('../src/common/dates.js');
const { leaveDays } = await import('../src/modules/hr/hr-math.js');
const { libraryFine, nextAccession } = await import('../src/modules/library/library-math.js');
const { applicationNumber } = await import('../src/modules/admissions/admissions-flow.js');

const WORKING = [1, 2, 3, 4, 5, 6];

const BOOKS: [string, string, string][] = [
  ['Malgudi Days', 'R. K. Narayan', 'Fiction'], ['Swami and Friends', 'R. K. Narayan', 'Fiction'], ['The Room on the Roof', 'Ruskin Bond', 'Fiction'],
  ['The Blue Umbrella', 'Ruskin Bond', 'Fiction'], ['Panchatantra Tales', 'Vishnu Sharma (retold)', 'Fiction'], ['The Jungle Book', 'Rudyard Kipling', 'Fiction'],
  ['Wings of Fire', 'A. P. J. Abdul Kalam', 'Biography'], ['My Experiments with Truth', 'M. K. Gandhi', 'Biography'], ['The Story of My Life', 'Helen Keller', 'Biography'],
  ['Discovery of India', 'Jawaharlal Nehru', 'History'], ['India After Gandhi', 'Ramachandra Guha', 'History'], ['A Brief History of Time', 'Stephen Hawking', 'Science'],
  ['The Selfish Gene', 'Richard Dawkins', 'Science'], ['Cosmos', 'Carl Sagan', 'Science'], ['The Man Who Knew Infinity', 'Robert Kanigel', 'Biography'],
  ['Mathematical Puzzles', 'Shakuntala Devi', 'Mathematics'], ['Figuring', 'Shakuntala Devi', 'Mathematics'], ['The Joy of x', 'Steven Strogatz', 'Mathematics'],
  ['Oxford Student Atlas for India', 'Oxford', 'Reference'], ['Concise Oxford English Dictionary', 'Oxford', 'Reference'], ['Children\'s Encyclopedia of Science', 'Various', 'Reference'],
  ['Godaan', 'Premchand', 'Hindi'], ['Panch Parmeshwar', 'Premchand', 'Hindi'], ['Madhushala', 'Harivansh Rai Bachchan', 'Hindi'],
  ['Charlotte\'s Web', 'E. B. White', 'Fiction'], ['Matilda', 'Roald Dahl', 'Fiction'], ['The Little Prince', 'Antoine de Saint-Exupéry', 'Fiction'],
  ['Harry and the Chess Club', 'Anita Rao', 'Fiction'], ['Coding for Kids', 'Meera Iyer', 'Computers'], ['Python for Young Minds', 'Arjun Menon', 'Computers'],
  ['Birds of India', 'Salim Ali', 'Nature'], ['Trees of Delhi', 'Pradip Krishen', 'Nature'], ['The Monsoon Book', 'Kavita Nair', 'Nature'],
  ['Sports Legends of India', 'Ravi Kumar', 'Sports'], ['The Art of Drawing', 'Leela Das', 'Arts'], ['Indian Classical Music', 'S. Subramaniam', 'Arts'],
];

const STOPS = ['Main Gate', 'Bus Stand', 'Temple Road', 'Market Circle', 'Park Junction', 'Railway Station', 'Lake View', 'Hospital Cross', 'College Road', 'Ring Road', 'Water Tank', 'Police Station'];

export async function seedManagement(db: TenantDb, prisma: PrismaService, schoolId: string, seed: number, timezone: string, domain: string) {
  faker.seed(seed);
  const today = schoolToday(timezone);
  const school = await prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { settings: true } });
  await prisma.school.update({ where: { id: schoolId }, data: { settings: { ...((school.settings ?? {}) as object), onlineAdmissions: true } } });

  await db.runFor(schoolId, async (tx: Tx) => {
    const year = await tx.academicYear.findFirstOrThrow({ where: { isCurrent: true } });
    const userByEmail = async (local: string) => tx.user.findFirstOrThrow({ where: { email: `${local}@${domain}` }, include: { staffProfile: true, student: true, guardian: true } });
    const [hr, librarian, admin, principal, teacher, studentUser, parent] = [
      await userByEmail('hr'), await userByEmail('library'), await userByEmail('admin'), await userByEmail('principal'), await userByEmail('teacher'), await userByEmail('student'), await userByEmail('parent'),
    ];
    const staff = await tx.staffProfile.findMany({ where: { isActive: true }, select: { id: true, userId: true } });

    // ───────── HR ─────────
    const types = {
      CL: await tx.staffLeaveType.create({ data: { schoolId, code: 'CL', name: 'Casual leave', annualDays: 12 } }),
      SL: await tx.staffLeaveType.create({ data: { schoolId, code: 'SL', name: 'Sick leave', annualDays: 10 } }),
      EL: await tx.staffLeaveType.create({ data: { schoolId, code: 'EL', name: 'Earned leave', annualDays: 15 } }),
      LOP: await tx.staffLeaveType.create({ data: { schoolId, code: 'LOP', name: 'Leave without pay', annualDays: null, isPaid: false } }),
    };
    const reasons = ['Family function', 'Fever', 'Medical appointment', 'Personal work', 'Travelling home', 'Child unwell', 'Wedding in the family'];
    const leaveOn = new Map<string, Set<number>>(); // staffId -> days (ms) on approved leave
    const addLeave = async (staffId: string, type: keyof typeof types, from: Date, to: Date, status: 'APPROVED' | 'PENDING' | 'REJECTED', halfDay = false) => {
      const days = leaveDays(from, to, halfDay, WORKING);
      if (!days) return;
      await tx.staffLeaveRequest.create({
        data: {
          schoolId, staffId, leaveTypeId: types[type].id, fromDate: from, toDate: to, halfDay, days, reason: faker.helpers.arrayElement(reasons), status,
          ...(status !== 'PENDING' ? { reviewedById: hr.id, reviewedAt: addDays(from, -2), reviewNote: status === 'REJECTED' ? 'Exams week; please choose other dates' : null } : {}),
        },
      });
      if (status === 'APPROVED') for (let d = from; d <= to; d = addDays(d, 1)) leaveOn.set(staffId, (leaveOn.get(staffId) ?? new Set()).add(d.getTime()));
    };
    const others = faker.helpers.shuffle(staff.filter((s) => s.id !== teacher.staffProfile!.id && s.id !== hr.staffProfile!.id));
    for (const s of others.slice(0, 10)) {
      const start = addDays(today, -faker.number.int({ min: 3, max: 25 }));
      await addLeave(s.id, faker.helpers.arrayElement(['CL', 'SL', 'CL', 'EL'] as const), start, addDays(start, faker.number.int({ min: 0, max: 2 })), 'APPROVED');
    }
    for (const s of others.slice(10, 15)) {
      const start = addDays(today, faker.number.int({ min: 3, max: 20 }));
      await addLeave(s.id, faker.helpers.arrayElement(['CL', 'EL'] as const), start, addDays(start, faker.number.int({ min: 0, max: 3 })), 'PENDING');
    }
    await addLeave(others[15].id, 'CL', addDays(today, 6), addDays(today, 7), 'REJECTED');
    const tId = teacher.staffProfile!.id;
    await addLeave(tId, 'SL', addDays(today, -12), addDays(today, -11), 'APPROVED');
    await addLeave(tId, 'CL', addDays(today, -5), addDays(today, -5), 'APPROVED', true);
    await addLeave(tId, 'CL', addDays(today, 9), addDays(today, 10), 'PENDING');

    // Staff attendance for the last three weeks of working days (today is left for the demo to mark).
    for (let back = 21; back >= 1; back--) {
      const date = addDays(today, -back);
      if (!WORKING.includes(isoWeekday(date))) continue;
      const rows = staff.map((s) => {
        const onLeave = leaveOn.get(s.id)?.has(date.getTime());
        const roll = faker.number.int({ min: 1, max: 100 });
        return { schoolId, staffId: s.id, date, markedById: hr.id, status: onLeave ? 'ON_LEAVE' as const : roll <= 3 ? 'ABSENT' as const : roll <= 5 ? 'HALF_DAY' as const : 'PRESENT' as const };
      });
      await tx.staffAttendance.createMany({ data: rows });
    }

    // ───────── Library ─────────
    let acc: string | null = null;
    const copies: { id: string; bookId: string }[] = [];
    for (const [i, [title, author, category]] of BOOKS.entries()) {
      const book = await tx.libraryBook.create({ data: { schoolId, title, author, category, shelf: `${category.slice(0, 3).toUpperCase()}-${(i % 6) + 1}`, publisher: faker.helpers.arrayElement(['Penguin India', 'Rupa', 'HarperCollins India', 'NBT India', 'Scholastic India']) } });
      const n = category === 'Reference' ? 1 : faker.number.int({ min: 2, max: 4 });
      for (let c = 0; c < n; c++) {
        acc = nextAccession(acc);
        const copy = await tx.libraryCopy.create({ data: { schoolId, bookId: book.id, accessionNumber: acc } });
        copies.push({ id: copy.id, bookId: book.id });
      }
    }
    const pool = faker.helpers.shuffle(copies);
    const students = await tx.student.findMany({ where: { status: 'ACTIVE', enrollments: { some: { academicYearId: year.id, status: 'ACTIVE' } } }, select: { id: true } });
    const borrowers = faker.helpers.shuffle(students.map((s) => s.id)).slice(0, 60);
    const fine = (due: Date, on: Date) => libraryFine(due, on, 200, 20_000);
    const lend = async (copyId: string, who: { studentId?: string; staffId?: string }, issuedOn: Date, returnedOn: Date | null) => {
      const dueOn = addDays(issuedOn, who.studentId ? 14 : 30);
      await tx.libraryLoan.create({ data: { schoolId, copyId, ...who, issuedOn, dueOn, returnedOn, finePaise: returnedOn ? fine(dueOn, returnedOn) : 0, issuedById: librarian.id, returnedById: returnedOn ? librarian.id : null } });
      if (!returnedOn) await tx.libraryCopy.update({ where: { id: copyId }, data: { status: 'ISSUED' } });
    };
    // Past loans, returned (some late).
    for (const [i, sid] of borrowers.entries()) {
      const issued = addDays(today, -faker.number.int({ min: 30, max: 150 }));
      await lend(pool[i % pool.length].id, { studentId: sid }, issued, addDays(issued, faker.number.int({ min: 5, max: 22 })));
    }
    // Open loans: a few overdue.
    let k = 0;
    const take = () => pool[pool.length - 1 - k++].id;
    for (const sid of borrowers.slice(0, 18)) await lend(take(), { studentId: sid }, addDays(today, -faker.number.int({ min: 2, max: 24 })), null);
    await lend(take(), { staffId: tId }, addDays(today, -10), null);
    if (studentUser.student) await lend(take(), { studentId: studentUser.student.id }, addDays(today, -4), null);
    const children = await tx.student.findMany({ where: { guardians: { some: { guardianId: parent.guardian!.id } } }, select: { id: true, enrollments: { where: { academicYearId: year.id }, select: { section: { select: { grade: { select: { sortOrder: true } } } } } } } });
    const older = children.find((c) => c.enrollments[0]?.section.grade.sortOrder === 9) ?? children[0];
    await lend(take(), { studentId: older.id }, addDays(today, -20), null); // 6 days overdue

    // ───────── Transport ─────────
    const insuranceSoon = addDays(today, 20);
    const vehicles: { id: string; capacity: number }[] = [];
    for (let v = 0; v < 4; v++) {
      vehicles.push(await tx.transportVehicle.create({
        data: {
          schoolId, registrationNumber: `KA01F${String(1201 + v * 37)}`, capacity: v === 3 ? 24 : 40,
          driverName: faker.person.fullName({ sex: 'male' }), driverPhone: `+91${faker.string.numeric({ length: 10, allowLeadingZeros: false })}`,
          attendantName: faker.person.fullName({ sex: 'female' }), attendantPhone: `+91${faker.string.numeric({ length: 10, allowLeadingZeros: false })}`,
          insuranceValidTill: v === 1 ? insuranceSoon : addDays(today, 200 + v * 30), fitnessValidTill: v === 2 ? addDays(today, -3) : addDays(today, 300),
        },
      }));
    }
    const routes: { route: { id: string }; stops: { id: string }[]; capacity: number }[] = [];
    for (let r = 0; r < 4; r++) {
      const stopNames = faker.helpers.shuffle(STOPS).slice(0, 5);
      const route = await tx.transportRoute.create({ data: { schoolId, code: `R${r + 1}`, name: `Route ${r + 1}: ${stopNames[0]} – School`, vehicleId: vehicles[r].id } });
      const stops: { id: string }[] = [];
      for (const [i, name] of stopNames.entries()) {
        const mins = 7 * 60 + i * 8;
        const dropMins = 15 * 60 + 10 + (stopNames.length - 1 - i) * 8;
        const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        stops.push(await tx.transportStop.create({ data: { schoolId, routeId: route.id, name, sequence: i + 1, pickupTime: hhmm(mins), dropTime: hhmm(dropMins) } }));
      }
      routes.push({ route, stops, capacity: vehicles[r].capacity });
    }
    const seated = new Set<string>();
    const seat = async (studentId: string, r: number) => {
      if (seated.has(studentId)) return;
      const { route, stops } = routes[r];
      await tx.transportAssignment.create({ data: { schoolId, academicYearId: year.id, studentId, routeId: route.id, stopId: faker.helpers.arrayElement(stops).id } });
      seated.add(studentId);
    };
    for (const c of children) await seat(c.id, 0);
    if (studentUser.student) await seat(studentUser.student.id, 1);
    const riders = faker.helpers.shuffle(students.map((s) => s.id)).slice(0, Math.min(100, Math.floor(students.length / 4)));
    for (const [i, sid] of riders.entries()) {
      const r = i % 4;
      const used = await tx.transportAssignment.count({ where: { routeId: routes[r].route.id } });
      if (used < routes[r].capacity - 2) await seat(sid, r);
    }

    // ───────── Admissions ─────────
    let next = await tx.academicYear.findFirst({ where: { startDate: { gt: year.startDate } }, orderBy: { startDate: 'asc' } });
    if (!next) {
      const s = new Date(Date.UTC(year.endDate.getUTCFullYear(), 3, 1));
      next = await tx.academicYear.create({ data: { schoolId, name: `${s.getUTCFullYear()}-${String((s.getUTCFullYear() + 1) % 100).padStart(2, '0')}`, startDate: s, endDate: new Date(Date.UTC(s.getUTCFullYear() + 1, 2, 31)) } });
    }
    const grades = await tx.grade.findMany({ orderBy: { sortOrder: 'asc' } });
    const plan: { status: 'ENQUIRY' | 'APPLIED' | 'INTERVIEW' | 'OFFERED' | 'REJECTED' | 'WITHDRAWN'; n: number; current?: boolean }[] = [
      { status: 'ENQUIRY', n: 7 }, { status: 'APPLIED', n: 5 }, { status: 'INTERVIEW', n: 3 }, { status: 'OFFERED', n: 2 }, { status: 'OFFERED', n: 2, current: true },
      { status: 'REJECTED', n: 1 }, { status: 'WITHDRAWN', n: 1 },
    ];
    let seq = 0;
    const calYear = new Date().getUTCFullYear();
    for (const p of plan) {
      for (let i = 0; i < p.n; i++) {
        const target = p.current ? year : next;
        const grade = faker.helpers.arrayElement(grades.slice(0, 8));
        const age = Math.max(3, grade.sortOrder + 5);
        const dob = new Date(Date.UTC(target.startDate.getUTCFullYear() - age, faker.number.int({ min: 0, max: 11 }), faker.number.int({ min: 1, max: 28 })));
        const sex = faker.helpers.arrayElement(['male', 'female'] as const);
        const last = faker.person.lastName();
        await tx.admissionApplication.create({
          data: {
            schoolId, applicationNumber: applicationNumber(calYear, ++seq), academicYearId: target.id, gradeId: grade.id,
            firstName: faker.person.firstName(sex), lastName: last, dateOfBirth: dob, gender: sex === 'male' ? 'MALE' : 'FEMALE',
            previousSchool: grade.sortOrder > 1 ? `${faker.location.city()} Public School` : null,
            guardianName: `${faker.person.firstName('male')} ${last}`, guardianRelation: 'FATHER', guardianPhone: `+91${faker.string.numeric({ length: 10, allowLeadingZeros: false })}`,
            guardianEmail: faker.internet.email({ lastName: last, provider: 'example.com' }).toLowerCase(), address: faker.location.streetAddress(),
            source: faker.helpers.arrayElement(['ONLINE', 'OFFICE'] as const), status: p.status,
            interviewAt: p.status === 'INTERVIEW' ? new Date(addDays(today, 2 + i).getTime() + 4.5 * 3_600_000) : null,
            decisionNote: p.status === 'REJECTED' ? 'No seats left in this class' : p.status === 'WITHDRAWN' ? 'Family moved to another city' : null,
          },
        });
      }
    }
    void admin; void principal;
  }, { timeoutMs: 180_000 });
}
