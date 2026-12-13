import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentSchoolActor, RequirePermissions } from '../../common/decorators.js';
import { addDays, dateOnly, isoDate } from '../../common/dates.js';
import { guardPrisma } from '../../common/errors.js';
import { paged } from '../../common/pagination.js';
import type { SchoolActor } from '../../common/request-context.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { TenantDb, inSequence, type Tx } from '../../prisma/tenant-db.service.js';
import { AccessScopeService } from '../access/access-scope.service.js';
import { SchoolSettingsService, type LibrarySettings } from '../access/school-settings.service.js';
import { AuditService } from '../audit/audit.service.js';
import { FeesService } from '../fees/fees.service.js';
import { AddCopiesDto, BookQueryDto, CreateBookDto, IssueDto, LoanQueryDto, ReturnDto, UpdateBookDto, UpdateCopyDto } from './dto.js';
import { daysOverdue, isValidIsbn, libraryFine, nextAccession } from './library-math.js';

const LOAN_SELECT = {
  id: true, issuedOn: true, dueOn: true, returnedOn: true, renewals: true, finePaise: true, fineWaived: true, lost: true, payslipId: true,
  feeInvoice: { select: { id: true, status: true, netPaise: true, paidPaise: true } },
  copy: { select: { id: true, accessionNumber: true, book: { select: { id: true, title: true, author: true } } } },
  student: { select: { id: true, firstName: true, lastName: true, admissionNumber: true } },
  staff: { select: { id: true, employeeCode: true, user: { select: { fullName: true } } } },
} satisfies Prisma.LibraryLoanSelect;
type LoanRow = Prisma.LibraryLoanGetPayload<{ select: typeof LOAN_SELECT }>;

/**
 * The school library: a catalogue of titles with numbered copies, issue and
 * return at the desk, renewals and late fines. The librarian manages it;
 * students, parents and staff search the catalogue and see their own loans.
 */
@ApiTags('Library')
@ApiCookieAuth()
@Controller('library')
export class LibraryController {
  constructor(private readonly db: TenantDb, private readonly scope: AccessScopeService, private readonly settings: SchoolSettingsService, private readonly audit: AuditService, private readonly fees: FeesService) {}

  // ───────── Catalogue ─────────
  @Get('books')
  @RequirePermissions('library:read')
  @ApiOperation({ summary: 'Search the catalogue, with copies on the shelf' })
  books(@CurrentSchoolActor() _a: SchoolActor, @Query() q: BookQueryDto) {
    return this.db.run(async (tx) => {
      const and: Prisma.LibraryBookWhereInput[] = [];
      if (q.search) {
        const s = q.search.trim();
        and.push({ OR: [
          { title: { contains: s, mode: 'insensitive' } }, { author: { contains: s, mode: 'insensitive' } },
          { isbn: { contains: s.replace(/[-\s]/g, '') } }, { copies: { some: { accessionNumber: { equals: s.toUpperCase() } } } },
        ] });
      }
      if (q.category) and.push({ category: { equals: q.category, mode: 'insensitive' } });
      if (q.available) and.push({ copies: { some: { status: 'AVAILABLE' } } });
      const where = { AND: and };
      const [items, total, categories] = await inSequence(
        () => tx.libraryBook.findMany({
          where, orderBy: { title: 'asc' }, skip: q.skip, take: q.take,
          select: { id: true, title: true, author: true, isbn: true, publisher: true, category: true, shelf: true, copies: { select: { status: true } } },
        }),
        () => tx.libraryBook.count({ where }),
        () => tx.libraryBook.findMany({ where: { category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
      );
      return {
        ...paged(items.map(({ copies, ...b }) => ({ ...b, totalCopies: copies.filter((c) => c.status !== 'WITHDRAWN').length, availableCopies: copies.filter((c) => c.status === 'AVAILABLE').length })), total, q),
        categories: categories.map((c) => c.category),
      };
    });
  }

  @Get('books/:id')
  @RequirePermissions('library:read')
  book(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    const desk = this.scope.has(a, 'library:manage', 'ALL');
    return this.db.run(async (tx) => {
      const b = await tx.libraryBook.findUnique({
        where: { id },
        include: {
          copies: {
            orderBy: { accessionNumber: 'asc' },
            select: { id: true, accessionNumber: true, status: true, loans: desk ? { where: { returnedOn: null }, select: LOAN_SELECT } : false },
          },
        },
      });
      if (!b) throw new NotFoundException('Book not found');
      return b;
    });
  }

  @Post('books')
  @RequirePermissions('library:manage')
  @ApiOperation({ summary: 'Add a title with its copies' })
  createBook(@CurrentSchoolActor() a: SchoolActor, @Body() dto: CreateBookDto) {
    this.scope.requireAll(a, 'library:manage');
    if (dto.isbn && !isValidIsbn(dto.isbn)) throw new BadRequestException('That ISBN has a wrong check digit');
    return this.db.run(async (tx) => {
      const { copies, accessionNumbers, ...fields } = dto;
      const book = await tx.libraryBook.create({ data: { schoolId: a.schoolId, ...fields, isbn: dto.isbn?.replace(/[-\s]/g, '').toUpperCase() } });
      await this.addCopiesTo(tx, a, book.id, accessionNumbers?.length ? { accessionNumbers } : { count: copies ?? 1 });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'library.book_added', entityType: 'library_book', entityId: book.id });
      return tx.libraryBook.findUniqueOrThrow({ where: { id: book.id }, include: { copies: { orderBy: { accessionNumber: 'asc' } } } });
    });
  }

  @Patch('books/:id')
  @RequirePermissions('library:manage')
  updateBook(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBookDto) {
    this.scope.requireAll(a, 'library:manage');
    if (dto.isbn && !isValidIsbn(dto.isbn)) throw new BadRequestException('That ISBN has a wrong check digit');
    return this.db.run(async (tx) => {
      const b = await guardPrisma(tx.libraryBook.update({ where: { id }, data: { ...dto, isbn: dto.isbn?.replace(/[-\s]/g, '').toUpperCase() } }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'library.book_updated', entityType: 'library_book', entityId: id });
      return b;
    });
  }

  @Post('books/:id/copies')
  @RequirePermissions('library:manage')
  addCopies(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddCopiesDto) {
    this.scope.requireAll(a, 'library:manage');
    if (!dto.count && !dto.accessionNumbers?.length) throw new BadRequestException('Give a number of copies or their accession numbers');
    return this.db.run(async (tx) => {
      if (!(await tx.libraryBook.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Book not found');
      const added = await this.addCopiesTo(tx, a, id, dto);
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'library.copies_added', entityType: 'library_book', entityId: id, metadata: { count: added.length } });
      return added;
    });
  }

  @Patch('copies/:id')
  @RequirePermissions('library:manage')
  @ApiOperation({ summary: 'Mark a copy lost, withdrawn, or back on the shelf (not while it is issued)' })
  updateCopy(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCopyDto) {
    this.scope.requireAll(a, 'library:manage');
    return this.db.run(async (tx) => {
      const c = await tx.libraryCopy.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Copy not found');
      if (c.status === 'ISSUED') throw new ConflictException('This copy is issued; return it first');
      const updated = await tx.libraryCopy.update({ where: { id }, data: { status: dto.status } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'library.copy_status', entityType: 'library_copy', entityId: id, metadata: { status: dto.status } });
      return updated;
    });
  }

  // ───────── Loans ─────────
  @Get('loans')
  @RequirePermissions('library:read')
  @ApiOperation({ summary: 'Loans: everything at the desk; your own (or your children\'s) otherwise' })
  loans(@CurrentSchoolActor() a: SchoolActor, @Query() q: LoanQueryDto) {
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const rules = await this.settings.library(a.schoolId);
      const and: Prisma.LibraryLoanWhereInput[] = [this.loanWhere(a)];
      if (q.state === 'open') and.push({ returnedOn: null });
      if (q.state === 'overdue') and.push({ returnedOn: null, dueOn: { lt: today } });
      if (q.state === 'returned') and.push({ returnedOn: { not: null } });
      if (q.studentId) and.push({ studentId: q.studentId });
      if (q.staffId) and.push({ staffId: q.staffId });
      if (q.accessionNumber) and.push({ copy: { accessionNumber: q.accessionNumber.toUpperCase() } });
      const where = { AND: and };
      const [items, total] = await inSequence(
        () => tx.libraryLoan.findMany({ where, select: LOAN_SELECT, orderBy: q.state === 'returned' ? { returnedOn: 'desc' } : { dueOn: 'asc' }, skip: q.skip, take: q.take }),
        () => tx.libraryLoan.count({ where }),
      );
      return paged(items.map((l) => this.present(l, today, rules)), total, q);
    });
  }

  @Post('loans')
  @RequirePermissions('library:manage')
  @ApiOperation({ summary: 'Issue a copy to a student or staff member' })
  issue(@CurrentSchoolActor() a: SchoolActor, @Body() dto: IssueDto) {
    this.scope.requireAll(a, 'library:manage');
    if (Boolean(dto.studentId) === Boolean(dto.staffId)) throw new BadRequestException('Issue to either a student or a staff member');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const rules = await this.settings.library(a.schoolId);
      const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
        SELECT id, status::text FROM library_copies WHERE accession_number = ${dto.accessionNumber.toUpperCase()} FOR UPDATE`;
      const copy = rows[0];
      if (!copy) throw new NotFoundException(`No copy with accession number ${dto.accessionNumber}`);
      if (copy.status !== 'AVAILABLE') throw new ConflictException(`Copy ${dto.accessionNumber} is ${copy.status.toLowerCase()}, not on the shelf`);

      let limit: number;
      let days: number;
      if (dto.studentId) {
        const st = await tx.student.findUnique({ where: { id: dto.studentId }, select: { status: true } });
        if (!st) throw new NotFoundException('Student not found');
        if (st.status !== 'ACTIVE') throw new ConflictException('Only current students can borrow');
        [limit, days] = [rules.maxBooksStudent, rules.loanDaysStudent];
      } else {
        const sf = await tx.staffProfile.findUnique({ where: { id: dto.staffId! }, select: { isActive: true } });
        if (!sf) throw new NotFoundException('Staff member not found');
        if (!sf.isActive) throw new ConflictException('Only current staff can borrow');
        [limit, days] = [rules.maxBooksStaff, rules.loanDaysStaff];
      }
      const borrower = dto.studentId ? { studentId: dto.studentId } : { staffId: dto.staffId! };
      const open = await tx.libraryLoan.findMany({ where: { ...borrower, returnedOn: null }, select: { dueOn: true } });
      if (open.some((l) => l.dueOn < today)) throw new ConflictException('This borrower has an overdue book; return it first');
      if (open.length >= limit) throw new ConflictException(`This borrower already has ${open.length} book${open.length === 1 ? '' : 's'} (the limit is ${limit})`);
      const dueOn = dto.dueOn ? dateOnly(dto.dueOn) : addDays(today, days);
      if (dueOn < today) throw new BadRequestException('The due date is in the past');
      if (dueOn > addDays(today, 365)) throw new BadRequestException('The due date is too far ahead');

      await tx.libraryCopy.update({ where: { id: copy.id }, data: { status: 'ISSUED' } });
      const loan = await guardPrisma(tx.libraryLoan.create({
        data: { schoolId: a.schoolId, copyId: copy.id, ...borrower, issuedOn: today, dueOn, issuedById: a.userId }, select: LOAN_SELECT,
      }));
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'library.issued', entityType: 'library_loan', entityId: loan.id, metadata: { accessionNumber: dto.accessionNumber.toUpperCase(), ...borrower } });
      return this.present(loan, today, rules);
    });
  }

  @Post('loans/:id/return')
  @RequirePermissions('library:manage')
  @ApiOperation({ summary: 'Return a copy (or record it lost); the late fine is fixed now' })
  giveBack(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnDto) {
    this.scope.requireAll(a, 'library:manage');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const rules = await this.settings.library(a.schoolId);
      const loan = await this.lockOpenLoan(tx, id);
      const fine = libraryFine(loan.dueOn, today, rules.finePerDayPaise, rules.fineCapPaise);
      const updated = await tx.libraryLoan.update({
        where: { id },
        data: { returnedOn: today, returnedById: a.userId, finePaise: dto.waiveFine ? 0 : fine, fineWaived: Boolean(dto.waiveFine) && fine > 0, lost: Boolean(dto.lost) },
        select: LOAN_SELECT,
      });
      await tx.libraryCopy.update({ where: { id: loan.copyId }, data: { status: dto.lost ? 'LOST' : 'AVAILABLE' } });
      await this.audit.record(tx, { schoolId: a.schoolId, action: dto.lost ? 'library.lost' : 'library.returned', entityType: 'library_loan', entityId: id, metadata: { finePaise: fine, waived: Boolean(dto.waiveFine) } });
      // Phase 7: a student's charge goes to the fee desk as an invoice; a staff member's is deducted in the next payroll run.
      const lostPaise = dto.lost ? rules.lostCopyChargePaise : 0;
      const billed = loan.studentId && rules.billFinesToFees
        ? await this.fees.billLibraryCharge(tx, a.schoolId, {
          loanId: id, studentId: loan.studentId, bookTitle: updated.copy.book.title, finePaise: dto.waiveFine ? 0 : fine, lostPaise, today, actorUserId: a.userId,
        })
        : null;
      return {
        ...this.present(updated, today, rules), fineDuePaise: fine, waivedPaise: dto.waiveFine ? fine : 0, lostChargePaise: billed ? lostPaise : 0,
        feeInvoice: billed, payrollDeduction: Boolean(loan.staffId) && !dto.waiveFine && fine > 0,
      };
    });
  }

  @Post('loans/:id/renew')
  @RequirePermissions('library:manage')
  @ApiOperation({ summary: 'Renew a loan that is not overdue, for another loan period from today' })
  renew(@CurrentSchoolActor() a: SchoolActor, @Param('id', ParseUUIDPipe) id: string) {
    this.scope.requireAll(a, 'library:manage');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const rules = await this.settings.library(a.schoolId);
      const loan = await this.lockOpenLoan(tx, id);
      if (loan.dueOn < today) throw new ConflictException('An overdue book must be returned, not renewed');
      if (loan.renewals >= rules.maxRenewals) throw new ConflictException(`This loan has been renewed ${loan.renewals} times, the most allowed`);
      const updated = await tx.libraryLoan.update({
        where: { id }, data: { renewals: { increment: 1 }, dueOn: addDays(today, loan.studentId ? rules.loanDaysStudent : rules.loanDaysStaff) }, select: LOAN_SELECT,
      });
      await this.audit.record(tx, { schoolId: a.schoolId, action: 'library.renewed', entityType: 'library_loan', entityId: id });
      return this.present(updated, today, rules);
    });
  }

  @Get('summary')
  @RequirePermissions('library:read')
  @ApiOperation({ summary: 'Desk overview: titles, copies, books out, overdue, fines this month, most borrowed' })
  summary(@CurrentSchoolActor() a: SchoolActor) {
    this.scope.requireAll(a, 'library:read');
    return this.db.run(async (tx) => {
      const today = await this.settings.today(a.schoolId);
      const monthStart = dateOnly(`${isoDate(today).slice(0, 7)}-01`);
      const [titles, copies, issued, overdue, fines, popular] = await inSequence(
        () => tx.libraryBook.count(),
        () => tx.libraryCopy.groupBy({ by: ['status'], _count: { _all: true } }),
        () => tx.libraryLoan.count({ where: { returnedOn: null } }),
        () => tx.libraryLoan.count({ where: { returnedOn: null, dueOn: { lt: today } } }),
        () => tx.libraryLoan.aggregate({ where: { returnedOn: { gte: monthStart } }, _sum: { finePaise: true } }),
        () => tx.$queryRaw<{ book_id: string; title: string; loans: bigint }[]>`
          SELECT b.id AS book_id, b.title, count(*) AS loans FROM library_loans l
          JOIN library_copies c ON c.id = l.copy_id JOIN library_books b ON b.id = c.book_id
          WHERE l.issued_on >= ${addDays(today, -180)} GROUP BY b.id, b.title ORDER BY loans DESC, b.title LIMIT 5`,
      );
      const n = (s: string) => copies.find((c) => c.status === s)?._count._all ?? 0;
      return {
        titles, copies: { available: n('AVAILABLE'), issued: n('ISSUED'), lost: n('LOST'), withdrawn: n('WITHDRAWN') },
        booksOut: issued, overdue, finesThisMonthPaise: fines._sum.finePaise ?? 0,
        popular: popular.map((p) => ({ bookId: p.book_id, title: p.title, loans: Number(p.loans) })),
      };
    });
  }

  // ───────── Helpers ─────────
  /** Loans the caller may see: all at the desk; otherwise their own, their children's or (for staff) their own staff loans. */
  private loanWhere(a: SchoolActor): Prisma.LibraryLoanWhereInput {
    if (this.scope.has(a, 'library:read', 'ALL') || this.scope.has(a, 'library:manage', 'ALL')) return {};
    const or: Prisma.LibraryLoanWhereInput[] = [{ student: this.scope.studentWhere(a, 'library:read') }];
    if (this.scope.has(a, 'library:read', 'OWN') && a.staffId) or.push({ staffId: a.staffId });
    return { OR: or };
  }

  private present(l: LoanRow, today: Date, rules: LibrarySettings) {
    const open = !l.returnedOn;
    return {
      ...l,
      borrower: l.student
        ? { kind: 'STUDENT' as const, id: l.student.id, name: [l.student.firstName, l.student.lastName].filter(Boolean).join(' '), number: l.student.admissionNumber }
        : { kind: 'STAFF' as const, id: l.staff!.id, name: l.staff!.user.fullName, number: l.staff!.employeeCode },
      overdueDays: open ? daysOverdue(l.dueOn, today) : 0,
      fineSoFarPaise: open ? libraryFine(l.dueOn, today, rules.finePerDayPaise, rules.fineCapPaise) : l.finePaise,
    };
  }

  private async lockOpenLoan(tx: Tx, id: string) {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM library_loans WHERE id = ${id}::uuid FOR UPDATE`;
    if (!locked.length) throw new NotFoundException('Loan not found');
    const loan = await tx.libraryLoan.findUniqueOrThrow({ where: { id } });
    if (loan.returnedOn) throw new ConflictException('This book has already been returned');
    return loan;
  }

  private async addCopiesTo(tx: Tx, a: SchoolActor, bookId: string, dto: { count?: number; accessionNumbers?: string[] }) {
    let numbers = dto.accessionNumbers?.map((n) => n.toUpperCase());
    if (numbers?.length) {
      if (new Set(numbers).size !== numbers.length) throw new BadRequestException('An accession number is repeated');
      const taken = await tx.libraryCopy.findMany({ where: { accessionNumber: { in: numbers } }, select: { accessionNumber: true } });
      if (taken.length) throw new ConflictException(`Accession number ${taken[0].accessionNumber} is already used`);
    } else {
      // Number automatically, serialised per school so two librarians cannot take the same numbers.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`library-accession:${a.schoolId}`}))`;
      const [last] = await tx.$queryRaw<{ accession_number: string }[]>`
        SELECT accession_number FROM library_copies WHERE accession_number ~ '^A[0-9]+$'
        ORDER BY length(accession_number) DESC, accession_number DESC LIMIT 1`;
      numbers = [];
      let prev = last?.accession_number ?? null;
      for (let i = 0; i < (dto.count ?? 0); i++) { prev = nextAccession(prev); numbers.push(prev); }
    }
    if (!numbers.length) return [];
    await guardPrisma(tx.libraryCopy.createMany({ data: numbers.map((accessionNumber) => ({ schoolId: a.schoolId, bookId, accessionNumber })) }));
    return tx.libraryCopy.findMany({ where: { bookId, accessionNumber: { in: numbers } }, orderBy: { accessionNumber: 'asc' } });
  }
}
