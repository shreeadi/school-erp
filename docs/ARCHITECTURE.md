# Architecture

## Overview

```
Browser ──► Next.js (apps/web) ──/api/v1/*──► NestJS API (apps/api) ──► PostgreSQL 16 + pgvector
                                                   │   │                      ▲
                                                   │   └──► Redis / BullMQ    │ RLS
                                                   └──signed tenant ctx──► FastAPI AI (services/ai)
```

- The browser only talks to the web origin. Next.js rewrites `/api/v1/*` to the API, so the session cookie is first-party and `httpOnly`.
- The API is a **modular monolith**: `auth`, `access`, `platform`, `school`, `roles`, `academics`, `people`, `audit`, `jobs`, `ai`. Modules use each other only through exported providers, so any of them can later be pulled out into its own service.
- The AI service is a separate Python app. It is never reachable from the browser.

## Tenant isolation (defence in depth)

1. **Tenant from the session.** The session token resolves, through a narrow `SECURITY DEFINER` function, to `(user_id, school_id)`. No endpoint accepts a school id as input. Request bodies are validated with `forbidNonWhitelisted`, so a smuggled `schoolId` is rejected.
2. **Transaction-scoped tenant.** `TenantDb.run()` opens a transaction and runs `set_config('app.current_school_id', <id>, true)`. The setting is local to that transaction, so it cannot leak through a pooled connection.
3. **Row-Level Security.** Every school-owned table has `ENABLE` + `FORCE ROW LEVEL SECURITY`, and a policy `school_id = app_current_school_id()` for both reads and writes. Without a tenant the function returns NULL and nothing matches, so access fails closed.
4. **Restricted runtime role.** The API and AI service connect as `erp_app`: not the owner, and `NOBYPASSRLS`. Migrations run as `erp_owner`.
5. **Composite foreign keys.** Cross-table references use `(id, school_id)`, so a row cannot point at another school's record even through a guessed UUID.
6. **Record-level access (ABAC)** narrows what a user can see *within* their school (next section).

Platform tables (`schools`, `platform_admins`, `platform_sessions`) are not tenant-scoped. Only the platform module, behind a separate Super Admin session, uses them. Platform statistics are computed per school inside that school's own tenant transaction.

## Access control

- **Permissions** are `module:action` strings from a code catalog (`apps/api/src/modules/access/permissions.ts`). Modules from later phases (fees, attendance, exams and others) are already in the catalog, so the role matrix is complete.
- **Roles** belong to a school. Each school starts with these system roles: School Admin, Principal, Academic Coordinator, Accountant, HR Manager, Librarian, Transport Manager, Examination Controller, Teacher, Examination Coordinator, Student and Guardian. Schools can edit them (except School Admin) and add their own. Super Admin is a platform identity, not a school role.
- **Scopes** on each grant:
  - `ALL`: every record in the school.
  - `ASSIGNED`: sections where the teacher is class teacher or subject teacher in the current year, plus sections taught by a department they head.
  - `LINKED`: a guardian's children.
  - `OWN`: the user's own record.
- **Enforcement:** the global `AuthGuard` checks module permissions. Services apply `AccessScopeService` filters on lists and single-record reads, and a record outside scope returns 404. Writes need the `ALL` scope.
- **No escalation:** a role editor can only grant permissions they hold, and only a School Admin can appoint a School Admin. A school always keeps at least one School Admin.

## Sessions and authentication

- Argon2id (m = 19 MiB, t = 2, p = 1).
- A 256-bit random session token in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production). The database stores only its SHA-256 hash.
- Sessions expire (12 h for schools, 4 h for the platform). They are revoked on logout, on password change (all other sessions) and when a staff member is deactivated. A BullMQ job purges old sessions every hour.
- Lockout after 5 failed attempts for 15 minutes, a per-IP rate limit on login, and the same error message whether the school, the user or the password is wrong.
- Cookie-authenticated writes from an origin outside `CORS_ORIGINS` are refused.

## Configurable academic structure

Nothing in the code assumes a board. The `academics` and `grading` modules store everything as data: years, classes (any naming), sections, departments, subjects, curriculum per class and year, grading scales (percentage bands, GPA or descriptive) with validated non-overlapping bands, and assessment categories with weightage, maximum and passing marks. Provisioning applies an optional board template (CBSE, ICSE, State, or a 7-point scale for IB and Cambridge). Promotion rules, calendars and report-card formats come with the exams phase, using the same pattern.

## AI service contract

The API signs `{schoolId, userId, roles, exp}` with HMAC-SHA256 using the `AI_SERVICE_TOKEN` it shares with the AI service, and sends it as `X-Tenant-Context` together with the service bearer token. The AI service rejects missing, forged, expired or overly long-lived contexts. It runs every query in a transaction bound to that school, under the same RLS. RAG with pgvector embeddings (tenant-scoped tables with the same policies), the study assistant and analytics will be built on this.

## Deployment

`docker-compose.yml` runs Postgres (pgvector), Redis, a one-shot `migrate` job (migrations plus the optional demo seed), the API, the AI service and the web app. On AWS the same images map to:
- ECS/Fargate or EKS for `api`, `ai` and `web`
- RDS PostgreSQL 16 with pgvector
- ElastiCache Redis
- S3 with signed URLs for documents (a later phase)
- Secrets Manager for `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `AI_SERVICE_TOKEN` and the LLM key

## Portals (phase 2)

- **Scoped queries.** Portal controllers never filter by hand. `AccessScopeService` builds the `where` for each permission and scope (`sectionWhere`, `homeworkWhere`, `submissionWhere`, `materialWhere`), and a record outside the caller's scope is a 404, so its existence is not revealed. Writes that need a teaching link (`assertTeaches`, `assertClassTeacher`) return 403 with a reason.
- **Upgrading existing schools.** System role grants live in code (`system-roles.ts`). The phase 2 migration inserts the same new grants into existing schools' roles, one school at a time under that school's tenant, and a test checks that the two lists match.
- **School dates.** Attendance, homework due dates and leave use the school's timezone (`SchoolSettingsService.today`). Date-only columns are stored as midnight UTC.
- **Attendance.** One session per section, date and (optional) period, enforced by a unique index on `COALESCE(period_id, …)`. A roll must include every enrolled student. Teachers may correct only within `attendanceEditWindowDays`; the office can correct any past day in the academic year. Approved leave is flagged on the roll.
- **Exams.** Families see a schedule only once it is published, and results only once results are published. Publishing requires complete mark sheets (unless forced) and locks them. Report cards weight each exam by its assessment category.
- **Files.** `StorageService` has a local driver (HMAC-signed, expiring download tokens served by the API with a sandboxing CSP) and an S3 driver (pre-signed GET). Keys are prefixed with the school id. Uploads are type-checked by content, stored unattached, and can be attached only by their uploader. Download links are issued only after checking access to the owning homework, submission or material.

## Fees (phase 3)

- **Model.** Fee heads → fee structures (class and year) → installments → lines. Generating a structure raises one invoice per student and installment (`unique(student, installment)`), copying the lines and applying concessions (percent first, then fixed amounts, rounded down). Invoices keep gross, discount, net and paid amounts in paise.
- **Late fees** are worked out on read from the invoice's own copy of the rule (`lateFeeDue`) and fixed into `lateFeeChargedPaise` when a payment is taken, so changing a structure never changes past bills. A late fee that was already paid cannot be waived; refund instead.
- **Payments.** `FeesService.recordSuccess` locks the invoice row (`FOR UPDATE`), checks the balance, numbers the receipt from `fee_receipt_counters` (`INSERT … ON CONFLICT … RETURNING`, gap-free per school and year) and writes an audit entry.
- **Razorpay.** The order is created outside the database transaction, then a `CREATED` payment row stores the order id. Completion is idempotent: by Checkout signature (`HMAC(order_id|payment_id, key secret)`) or by webhook (`HMAC(raw body, webhook secret)`). The webhook has no session, so the school is found with the `SECURITY DEFINER` function `fees_resolve_gateway_order`, which returns only the school id of a known order; the tenant is never taken from the payload. Refunds call the gateway first and change nothing locally if it fails.
- **Access.** `fees:read` ALL for the office, LINKED for parents (`fees:pay` LINKED lets them pay). Students and teachers see no fees. All nine fee tables have forced RLS.

## Management modules (phase 4)

- **Staff leave** counts working days (`settings.workingDays`) when applying and stores the count, so a later change of working days does not change past applications. Applications are serialised per staff member with an advisory lock, so two at once cannot both pass the overlap and allowance checks. Balances are per current academic year.
- **Library.** Issuing locks the copy row (`FOR UPDATE`) and a partial unique index allows one open loan per copy. The fine is worked out on read while a loan is open and fixed on return. Accession numbers are serialised per school with an advisory lock.
- **Transport.** Giving a seat locks the route row so concurrent requests cannot pass capacity. One seat per student and academic year (`unique(student, year)`); a stop is tied to its route by a composite foreign key, so a seat cannot point at another route's stop.
- **Admissions.** The public form has no session: the school comes from its code (the `schools` table is not tenant data), the work then runs strictly under that school's tenant, and every id in the body is checked inside that tenant, so a class of another school is a 404. Admitting reuses `StudentsService.admit`.
- **Access.** New permissions: `hr.leave:apply`, `hr.attendance:read|mark`, `library:read`, `transport:read`, `admissions:read|manage`. Staff roles get their own leave and attendance (OWN); families get `library:read` and `transport:read` (LINKED or OWN); teachers see transport for their classes (ASSIGNED). The phase 4 migration grants the same to existing schools, and a test compares the two. All eleven tables have forced RLS.
- **Razorpay webhooks** find the school through `fee_gateway_orders`, a narrow order-to-school table that is RLS-enabled but not forced and closed to the runtime role, kept by a trigger. Reading `fee_payments` directly only worked when the schema owner was a superuser.

## AI layer (phase 5)

- **Split of work.** The API owns access: it decides which study materials a user may read (the same rules as the materials page), computes insights and analytics from records with plain rules, and stores conversations. The AI service owns text: extraction, chunking, embeddings, search and calls to Claude. It is reached only from the API, with the service token and a signed tenant context, and every query runs under the school's RLS.
- **Ingestion.** When a teacher shares or edits a material, the API sends its title, description and files (PDF, Word, PowerPoint, text; images are skipped) to `POST /v1/documents/index`. The AI service writes `ai_documents` (one per material, with a hash of the content) and `ai_chunks` (about 900 characters, 150 overlap, each with a 512-dimension pgvector embedding). Deleting a material cascades. Stale or missing materials are also indexed just before a question, and the office can re-index from *School analytics → AI settings*.
- **Embeddings.** `EMBEDDING_PROVIDER=local` (default) is feature hashing of words, word pairs and character trigrams: free, offline and deterministic. `voyage` uses Voyage AI (`VOYAGE_API_KEY`) at 512 dimensions. Each document records its model; search compares only vectors of the current model, and a model change shows the materials as stale.
- **Search.** Hybrid: vector similarity and Postgres full-text rank (OR of the question's words, English stemming) fused by reciprocal rank, limited to the material ids the API passed, then filtered by an absolute and a relative similarity floor.
- **Study assistant.** `POST /ai/assistant/ask` (permission `ai.assistant:use`: students OWN, teachers ASSIGNED, leaders ALL; not parents). The model (`LLM_MODEL`, default `claude-opus-5-5`, effort `low`, server-side refusal fallback on) answers from numbered passages and cites them as [n]; only cited passages are returned as sources. Without `LLM_API_KEY` the assistant returns the best matching passages (`EXTRACTIVE`), and a model error falls back to the same. Conversations are private to their owner (even admins get 404). Settings `ai.assistantEnabled` and `ai.assistantDailyLimit` (questions per rolling 24 hours, default 30).
- **Class insights.** `GET /ai/insights/sections/:id` (`ai.insights:read`, teachers ASSIGNED) applies explainable rules per student: attendance below the school's shortage mark (last 30 days once there are 5 days of records, otherwise the year), under 40% overall or below a pass mark in the latest exam, a drop of 10+ points between exams, and under 60% of homework handed in (from 3 tasks). Weights give a level: HIGH (talk first), MEDIUM, LOW.
- **Analytics.** `GET /ai/analytics/overview` (`ai.analytics:read`): attendance by week and class, the latest exam by class and subject, students needing attention, and, only for users who already have that access, fees, admissions, library and HR figures.
- **Privacy.** The written class summary replaces names with labels (S1, S2…) before calling the model and swaps them back afterwards; the school briefing sends aggregates only. Both are audited (`ai.class_summary`, `ai.school_briefing`). Setting `ai.insightsEnabled` turns insights and analytics off.
- **Tests.** `apps/api/test/ai.test.ts` starts the real AI service (`AI_TEST_PYTHON`, default `python3`) with a local stub of the Messages API, so requests run end to end through pgvector. `services/ai/tests` cover extraction, chunking, embeddings, search scoping, RLS and the model client with a mock transport.

## Notifications and languages (phase 6)

- **Outbox.** `NotificationsService.notify` runs inside the caller's transaction: it writes one `notifications` row per user (unique on `(user, dedupe_key)`, so a retried request or a daily job never notifies twice) and one `notification_deliveries` row per channel the school routes that category to, unless the user opted out or has no address. Nothing is sent inside the business transaction.
- **Dispatch.** A BullMQ repeatable job (every 15 s) claims due deliveries per school with `FOR UPDATE SKIP LOCKED`, sends them through `ChannelSenders` (SMTP via nodemailer, Twilio Messages API, Meta WhatsApp Cloud API) and records the provider id. Temporary failures retry after 1, 5 and 30 minutes; 4xx answers and after four tries are FAILED. The office can retry from the delivery log.
- **Templates.** `templates.ts` holds every message in five languages (en, hi, ta, kn, mr); a test checks every template has every language and the same placeholders. Dates are formatted per language with Latin digits. SMS and WhatsApp use a shortened text.
- **Web i18n.** `lib/i18n.ts` holds typed dictionaries (a missing key fails the typecheck). The language comes from the account (`users.locale`), else the device, else the school.
- **Access.** Everyone reads only their own notifications; `notifications:manage` (admin, principal) sets channels and sees the delivery log. Three tables with forced RLS.

## Payroll, transport fees and library fines (phase 7)

- **Payroll model.** `staff_salaries` (one per staff member) with `staff_salary_lines` (fixed or percent of basic). `payroll_runs` (one per school and month: DRAFT → FINALISED → PAID, a check constraint ties status to its timestamps) with `payslips` that store the computed lines as JSON plus working, paid and loss-of-pay days, so a finalised payslip never changes when salaries or attendance change later.
- **Rules** live in `payroll-math.ts` (pure, unit tested): each working day loses at most one day, for the largest reason (before joining, unpaid leave, absent, half day); unmarked days and paid leave are paid. `PayrollService.compute` reads salaries, staff attendance, approved unpaid leave and unsettled staff library fines, and keeps manual adjustments across recalculations. `finalise` recomputes, locks, links the fined loans to the payslip (`library_loans.payslip_id`) so they are never deducted twice, and notifies staff.
- **Fee invoices** now have a `kind`: STRUCTURE (class fees), TRANSPORT (`transport_term_id`, unique per student and term) or LIBRARY (`library_loan_id`, unique). Structure and installment became nullable; reports and the class filter fall back to the student's class for that year. Concessions apply to transport invoices but never to library fines. Payments, receipts, late fees, Razorpay and refunds are unchanged, so every kind is paid the same way.
- **Transport fee** for a seat = the stop's `term_fee_paise`, else the route's. `FeesService.generateTransportInvoices` creates the TRANSPORT fee head on first use. Removing a seat cancels that student's unpaid transport invoices due today or later.
- **Access.** `payroll:read` (ALL for HR, accountant, admin, principal; OWN for other staff, i.e. their own finalised payslips and salary) and `payroll:manage` (HR, accountant, admin). Nobody sets or adjusts their own pay. The phase 7 migration grants the same to existing schools (a test compares). Five new tables with forced RLS.

## What could come next

- Real-provider checks: a Razorpay test-mode payment, a real LLM key for the AI layer, and real SMTP/Twilio/WhatsApp accounts (all are behind drivers and tested against stubs).
- Partial refunds, statutory payroll reports (PF/ESI challans, TDS), and payroll for mid-month salary changes (today the salary in force at the run applies to the whole month).
