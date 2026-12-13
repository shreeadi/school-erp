# School ERP

A multi-tenant, AI-ready school management platform for schools of any board (CBSE, ICSE, State Boards, IB, Cambridge or a custom structure). One deployment serves many schools; each school's data is isolated in the database itself.

This repository holds the complete roadmap: the **foundation** (tenancy, security, the configurable academic structure and core people records), **phase 2** (student, teacher and parent portals), **phase 3** (fees with Razorpay), **phase 4** (HR, library, transport and admissions), **phase 5** (the AI layer: study assistant, class insights and school analytics), **phase 6** (notifications by email, SMS and WhatsApp, and a multilingual interface) and **phase 7** (payroll, transport fees and library fines through the fee desk).

## What's in the foundation

| Area | What works today |
|---|---|
| **Multi-tenancy** | Shared PostgreSQL with `school_id` on every school-owned row and **Row-Level Security** on every tenant table. The API connects as a role that cannot bypass RLS. The school is derived from the session, never from the request. |
| **Platform vs school** | Super Admins live in their own table, sessions and cookie. They provision, list, suspend and reactivate schools. |
| **Authentication** | Argon2id passwords, opaque server-side sessions (only a SHA-256 hash is stored), httpOnly cookies, account lockout, login rate limiting, origin checks on cookie writes, session revocation on logout and password change. |
| **RBAC + ABAC** | A permission catalog (`module:action`), 11 system roles per school (the 8 school-level admin roles from the brief, plus Teacher, Exam Coordinator, Student and Guardian) and custom roles. Each permission carries a record scope: `ALL`, `ASSIGNED` (teacher's real class / subject / department assignments), `LINKED` (a parent's children) or `OWN`. |
| **Academic structure** | Academic years, classes, sections, departments, subjects, curriculum per class and year, grading scales with bands, and assessment categories with weightage. Board templates seed a starting point, and every value is editable per school. |
| **People** | Staff (with portal accounts and teaching assignments), students (admission with auto admission numbers, enrollment per year, status changes), guardians (several children per guardian, several guardians per child). |
| **Audit** | An append-only audit log, written in the same transaction as each change. |
| **Background jobs** | BullMQ on Redis. An hourly job purges expired sessions. |
| **AI service** | A separate FastAPI app. The API sends it an HMAC-signed tenant context, and every database read runs under the same RLS. |
| **Web app** | Next.js, Tailwind and shadcn-style components. It has sign-in, a role-aware overview built from live data, students (search, filters, admission, detail), staff, academic setup, the role matrix and the Super Admin console. |

## Phase 2: portals

Every portal feature goes through the same RLS and scoped permissions as the foundation. Teachers act only on sections and subjects they teach (or lead as class teacher), parents only on their linked children, and students only on themselves.

| Portal | What works |
|---|---|
| **Student** | Dashboard (today's classes, pending homework, attendance with a shortage alert, latest result, teacher remarks, notices and events), weekly timetable, homework with file submissions, notes and study material by chapter, attendance history, exam schedule, results with class averages and a weighted report card. |
| **Parent** | Everything the student sees, for each child, with a child switcher. Leave applications (apply, withdraw, see the class teacher's decision). |
| **Teacher** | Dashboard (today's periods, rolls to mark, submissions to grade, marks to enter), daily or per-period attendance with an edit window, monthly class report, homework creation and grading, sharing notes and files, marks entry per paper, class results with subject averages, pass rates and students whose marks dropped 10 points or more, notices to their own sections, leave review for their class, student remarks. |
| **School office** | Periods and timetable editor with clash checks, exams and papers, publishing schedules and results (marks lock once published), school-wide attendance overview, notices and events for any audience. |

**Files** are uploaded once, checked by type and content (magic bytes), and attached to homework, submissions or materials. Downloads use short-lived signed links, authorised through the record the file belongs to. Set `STORAGE_DRIVER=local` (default, files under `STORAGE_DIR`) or `s3` with the `S3_*` variables, and set `STORAGE_SIGNING_SECRET` (32+ characters) in production.

**School settings** used by the portals: `attendanceMode` (`DAILY` or `PERIOD`), `attendanceEditWindowDays` (default 3) and `attendanceShortagePercent` (default 75).

## Phase 4: management modules

| Module | Who | What works |
|---|---|---|
| **HR: staff leave** | Every staff member; HR and the principal decide | Leave types with a yearly allowance (casual, sick, earned, unpaid…), balances per academic year (pending applications count), applications counted in working days only (half days too), overlap checks, approval or rejection with a note. Nobody decides their own leave. Staff can withdraw an application until the leave starts. |
| **HR: staff attendance** | HR marks; staff see their own | A daily roll of all staff (present, absent, half day, on leave) that shows approved leave, a monthly report, and each person's own month. Approving leave turns days already marked absent into leave. |
| **Library** | Librarian; students, parents and teachers read | Catalogue with numbered copies (accession numbers, ISBN check), issue by accession number to a student or staff member, borrowing limits, return, renewals (not when overdue), late fines (₹2 a day, capped at ₹200 a loan, with waivers), lost copies, overdue list and an overview. Families see their children's books and due dates. |
| **Transport** | Transport manager; parents, students and class teachers read | Vehicles with insurance and fitness expiry alerts, routes with ordered stops and pickup/drop times, one seat per student a year that never exceeds the vehicle's capacity (also under concurrent requests), and a "School bus" page for families with the stop, timings, driver and attendant. Class teachers see which of their students take the bus. |
| **Admissions** | School office (admin runs it end to end; the principal manages the pipeline) | A public enquiry form per school (`/apply/<SCHOOL CODE>`, off until `onlineAdmissions` is turned on), office applications, a pipeline (enquiry, applied, interview, offered, admitted, rejected, withdrawn) with a history, duplicate detection, and **Admit**, which creates the student, enrollment and guardian. A parent the school already has (same phone) is linked, so siblings share one login. |

School settings used by phase 4: `onlineAdmissions` (true/false) and `library` (`loanDaysStudent`, `loanDaysStaff`, `maxBooksStudent`, `maxBooksStaff`, `maxRenewals`, `finePerDayPaise`, `fineCapPaise`). `PUBLIC_FORM_RATE_LIMIT` (default 5 per minute per IP) limits the public enquiry form.

Demo data: staff leave and three weeks of staff attendance, 36 library titles with loans (some overdue), four bus routes with about a quarter of students, and 21 admission applications. `hr@`, `library@` and `transport@` open their modules with data, `parent@`'s two children ride Route 1 and the Class 9 child has an overdue book, and the GREENWOOD enquiry form is at http://localhost:3000/apply/GREENWOOD.

## Phase 5: AI layer

| Feature | Who | What works |
|---|---|---|
| **Study assistant** | Students; teachers and academic staff | Questions answered from the school's own study material, with numbered citations to the chapter and file. A student only searches material for their own class. Follow-up questions keep the last few turns. When nothing relevant is found it says so instead of guessing. Conversations are private to their owner. A rolling daily limit per user (`ai.assistantDailyLimit`, default 30). |
| **Document ingestion** | Automatic; admins can re-index | Study material files (PDF, Word, PowerPoint, text) are extracted, chunked and embedded into pgvector when they are created or edited, and on first use. Search is hybrid (vector similarity plus Postgres full-text, fused by rank). |
| **Class insights** | Class teachers and subject teachers (their sections); principal and coordinators (all) | Students flagged by plain rules: attendance below the shortage line, low marks, failed papers, a drop of 10 points or more, missed homework. Each student shows the reasons. An optional AI summary is written from anonymised facts (students are S1, S2… until the reply comes back). |
| **School analytics** | Principal, academic coordinator, admin | Weekly attendance, attendance by class, the latest exam by class and subject, students flagged per class, and (only for roles that already see them) fees, admissions, library and staff figures. An AI briefing is written from aggregates only, never names. |

The AI service works without any API key: embeddings default to a local hashing model (`EMBEDDING_PROVIDER=local`), and without `LLM_API_KEY` the assistant returns the best matching passages (extractive mode) and summaries are skipped. Set `LLM_API_KEY` (Anthropic) to turn on written answers and summaries; `LLM_MODEL` defaults to `claude-opus-5-5`. For better retrieval set `EMBEDDING_PROVIDER=voyage` and `VOYAGE_API_KEY`, then re-index from **School analytics > AI settings**. School settings key `ai`: `assistantEnabled`, `assistantDailyLimit`, `insightsEnabled`. Every summary and re-index is written to the audit log.

## Phase 6: notifications and languages

| Feature | What works |
|---|---|
| **In-app inbox** | Every user has a Notifications page with an unread badge in the sidebar: notices, absences, homework, published results, leave decisions, fee receipts, new charges, fee and library reminders, payslips. Mark one or all as read. |
| **Email, SMS and WhatsApp** | Each notification is also queued per channel through an outbox (`notification_deliveries`) and sent by a BullMQ job every 15 seconds, with retries after 1, 5 and 30 minutes (four tries). Drivers: email `smtp`, SMS `twilio`, WhatsApp `twilio` or `meta` (Cloud API template). `log` prints to the API log, `none` skips. The office picks which channels each kind of message uses (**Notifications → School channels**), can send a test, sees a delivery log and can retry failures. |
| **Reminders** | A daily job at 9:00 (school time) reminds families of fees due within 3 days and overdue fees (weekly), and borrowers of library books due tomorrow or overdue. Settings key `notifications.reminders`. |
| **Personal choices** | Each user can turn off a category per channel (for example homework by SMS) and choose a language. |
| **Languages** | English, हिन्दी, தமிழ், ಕನ್ನಡ and मराठी for the app's navigation, sign-in, dashboards and notifications, and for every message sent. The choice is saved to the account; the school's language is the default. Dates use the chosen language with Latin digits. |

Environment: `EMAIL_DRIVER`, `SMS_DRIVER`, `WHATSAPP_DRIVER` (default `log` in development and `none` in production unless set), `SMTP_*`, `TWILIO_*`, `WHATSAPP_*`, `APP_URL` for links. See `apps/api/.env.example`.

## Phase 7: payroll, transport fees and library fines

| Module | Who | What works |
|---|---|---|
| **Salaries** | HR manager, accountant, admin | Basic pay plus allowances and deductions, each a fixed amount or a percentage of basic (HRA, PF, professional tax…), bank account, IFSC and PAN. Nobody sets their own salary. |
| **Monthly payroll** | HR manager, accountant, admin (principal reads) | Prepare a month as a draft: working days from the school week, loss of pay from staff attendance (absent = 1 day, half day = ½), approved **unpaid** leave and days before joining. Basic and fixed allowances are prorated; percentage lines follow the basic earned; fixed deductions are not prorated; net pay never goes below zero. Add one-off lines (bonus, arrears, advance recovery), recalculate after attendance changes, then **finalise** (locked; every staff member is notified) and **mark paid**. A bank transfer CSV for bulk salary payments. |
| **Payslips** | Every staff member | My payslips with a printable payslip (earnings, deductions, loss-of-pay breakdown, masked bank account). Drafts are never shown to staff. |
| **Transport fees** | Accountant (billing), transport manager (fees per route) | A fee per term on each route, with an optional fee per stop for distance-based pricing. Billing terms (e.g. Apr–Sep, Oct–Mar) raise one invoice per student with a seat, with concessions applied; safe to re-run after new seats. Families are told and pay at the fee desk or online like any fee. Giving up a seat cancels transport invoices not yet due. |
| **Library fines** | Librarian, accountant | When a student returns a book late (or loses it, with an optional lost-copy charge), the fine becomes a fee invoice the family pays at the fee desk or online. A staff member's fine is deducted in the next payroll and marked settled. The library shows where each fine went. |

School settings: `library.billFinesToFees` (default true) and `library.lostCopyChargePaise` (default 0). Demo data: salaries for every staff member, last month's payroll paid and this month's as a draft, route and stop fees, two transport terms billed (most of Term 1 paid), and library fines billed to families. `accounts@` and `hr@` open payroll; `teacher@` has payslips.

## Quick start (Docker)

```bash
docker compose up --build
```

No `.env` file is needed for local use. Every secret falls back to a dev-only default. Before any shared or cloud deployment, copy `.env.example` to `.env` and replace every secret.

The first start takes a minute or two: Postgres and Redis start, the `migrate` job runs, then the API starts and the web app starts once the API is healthy.

**Troubleshooting.** If Postgres fails with `superuser password is not specified`, or the web logs show `getaddrinfo EAI_AGAIN api`, an earlier failed start left things half-created. Reset and start again with `docker compose down -v` then `docker compose up --build`. `down -v` deletes the database volume, so only use it on local demo data. The database passwords only take effect on the first start of a fresh volume, so after changing them in `.env` you also need `down -v`.

- Web app: http://localhost:3000
- API docs (Swagger): http://localhost:4000/api/docs
- Super Admin console: http://localhost:3000/platform/login

On first start the `migrate` job applies migrations and loads **synthetic** demo data. All names, phone numbers and addresses are generated.

## Phase 3: fees and online payments

| Who | What works |
|---|---|
| **Parent** | Fees for each child: what is due, the next installment, late fees, concessions, installment details, **Pay online through Razorpay** (card, UPI, net banking) and printable receipts. A fees banner on the dashboard. |
| **School office** (admin, accountant) | Fee heads and per-class fee structures with up to 12 installments and a late-fee rule, one-click invoicing (safe to re-run after new admissions), percent or fixed concessions that re-price unpaid invoices, counter collection (cash, UPI, card, cheque, bank transfer) with gap-free receipt numbers per year, late-fee waivers, cancellations, full refunds (online ones through Razorpay), a payments register and a collection report by class and method with the largest overdue balances. |

Money is stored in paise. The late fee is fixed once an installment is paid. Two clerks taking the same balance at once cannot both succeed (row lock).

**Razorpay (test mode).** Online payment switches on when `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are set; leave both empty to keep it off. Use test keys (`rzp_test_…`) from the Razorpay dashboard, then pay with Razorpay's test cards or the UPI ID `success@razorpay`. Payments are confirmed two ways: the browser sends the Checkout signature to `/api/v1/fees/payments/verify`, and Razorpay calls the webhook `https://<api-host>/api/v1/fees/razorpay/webhook` (events `payment.captured`, `order.paid`, `payment.failed`; set `RAZORPAY_WEBHOOK_SECRET` to the webhook's secret). Either one is enough, and both together record the payment once.

### Demo accounts (password `Demo@12345`)

| School code | Board | Accounts |
|---|---|---|
| `GREENWOOD` | CBSE, Bengaluru | `admin@`, `principal@`, `academic@`, `accounts@`, `hr@`, `library@`, `transport@`, `exams@`, `teacher@`, `hod@`, `student@`, `parent@` **greenwood.demo** |
| `STMARYS` | ICSE, Pune | same names at **stmarys.demo** |
| `SUNRISE` | Tamil Nadu State Board, Chennai | same names at **sunrise.demo** |

The Super Admin is `superadmin@school-erp.demo`. The `parent@` account has two children (Class 7 A and Class 9 A), `student@` is in Class 7 A, and `teacher@` (class teacher of Class 1 B, Hindi in several classes) and `hod@` show assignment-based access. The demo data includes about five weeks of attendance, homework with submissions, study material PDFs, two published exams, one exam waiting for marks, notices, events and leave applications. Each school has fee structures for every class with three terms, a ₹250 late fee, sibling and merit concessions and a payment history; Term 3 is overdue for some students. `parent@`'s Class 9 child owes Term 3, and `accounts@` opens at the fee desk.

## Local development

Requirements: Node 22, pnpm 10, Python 3.12+, PostgreSQL 16 with pgvector, and Redis.

```bash
pnpm install
# 1. Create the database and the two roles (owner + restricted runtime role)
createdb school_erp
psql -d school_erp -f infra/postgres/init/01-roles.sql
# 2. API
cp apps/api/.env.example apps/api/.env
pnpm --filter @school-erp/api db:migrate
pnpm --filter @school-erp/api build
pnpm --filter @school-erp/api db:seed
pnpm dev:api                    # http://localhost:4000
# 3. Web
pnpm dev:web                    # http://localhost:3000 (proxies /api to the API)
# 4. AI service
cd services/ai && python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### Tests

```bash
pnpm --filter @school-erp/api test      # needs the seeded database
cd services/ai && .venv/bin/pytest -q
```

The API suite checks the guarantees that matter most:
- RLS returns nothing without a tenant and blocks writes into another school.
- No cross-school reads or writes by id, and a `schoolId` in a request body is rejected.
- Teachers see only their assigned sections, students see only themselves, and parents see only their children.
- Role edits cannot grant more than the editor holds.
- Platform and school sessions are separate.
- Lockout, logout and revocation, and the CSRF origin check.
- Every portal table has forced RLS; the migration's role grants match the code.
- Attendance, homework, marks, leave, notices, remarks and files respect each role's scope (for example a teacher cannot mark another class, a parent cannot read another child's results, and published marks are locked).
- Fees: invoicing, concessions, late fees, counter payments (including a concurrent double collection), Razorpay checkout, signature checks, webhooks, failures, refunds and the report, against a local stub of the Razorpay API, so no keys or network are needed.
- HR: allowances, working-day counting, overlaps, half days, approvals (never your own), leave turning absences into leave, and the staff roll.
- Library: numbering, limits, a concurrent double issue of one copy, overdue fines, renewals, waivers, lost copies, and families seeing only their own children's loans.
- Transport: capacity (including two seats given at once on the last place), stops with students, and what parents and class teachers can see.
- Admissions: the public form (off by default, duplicates, no cross-school classes), the pipeline's allowed moves, admitting, and linking a sibling to the existing parent.
- AI: indexing, citations, class scoping, private conversations, the daily limit, refusals, insight rules, anonymised summaries and who can see analytics, against a real AI service process and a stub of the model API.
- Notifications: routing and opt-outs, languages, every trigger (notices, absences, homework, results, leave, receipts, reminders), email through a local SMTP server, SMS and WhatsApp through stubs of Twilio and Meta, retries and permanent failures, and that nobody reads another user's or school's notifications.
- Payroll: working days, loss of pay (each reason, never twice for one day), proration, percentage lines, the zero floor, drafts private to payroll staff, adjustments, finalise locks, bank file, nobody setting their own pay, staff library fines deducted once.
- Transport fees and library fines: stop and route fees, concessions, re-running a term, cancelling on seat removal, fines billed to families and paid at the desk, waivers, lost-copy charges and switching billing off.
- CI runs migrations and tests with a schema owner that is not a superuser, as on a managed database, so forced RLS applies to the owner too.

The web app has `pnpm --filter @school-erp/web test` (typecheck plus unit tests for money formatting, assistant answer rendering and the translations).

## Repository layout

```
apps/api        NestJS modular monolith (REST + Swagger), Prisma, migrations, seed, tests
apps/web        Next.js web app
services/ai     FastAPI AI service (independent, tenant-scoped)
infra/postgres  Database role bootstrap
docs/           Architecture and security notes
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design.
