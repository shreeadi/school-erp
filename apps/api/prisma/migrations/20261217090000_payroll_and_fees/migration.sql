-- CreateEnum
CREATE TYPE "FeeInvoiceKind" AS ENUM ('STRUCTURE', 'TRANSPORT', 'LIBRARY');

-- CreateEnum
CREATE TYPE "PayLineKind" AS ENUM ('EARNING', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'FINALISED', 'PAID');

-- AlterTable
ALTER TABLE "fee_invoices" ADD COLUMN     "kind" "FeeInvoiceKind" NOT NULL DEFAULT 'STRUCTURE',
ADD COLUMN     "library_loan_id" UUID,
ADD COLUMN     "transport_term_id" UUID,
ALTER COLUMN "structure_id" DROP NOT NULL,
ALTER COLUMN "installment_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "library_loans" ADD COLUMN     "payslip_id" UUID;

-- AlterTable
ALTER TABLE "transport_routes" ADD COLUMN     "term_fee_paise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "transport_stops" ADD COLUMN     "term_fee_paise" INTEGER;

-- CreateTable
CREATE TABLE "staff_salaries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "basic_paise" INTEGER NOT NULL,
    "effective_from" DATE NOT NULL,
    "bank_name" TEXT,
    "bank_account" TEXT,
    "ifsc" TEXT,
    "pan" TEXT,
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "staff_salaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_salary_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "salary_id" UUID NOT NULL,
    "kind" "PayLineKind" NOT NULL,
    "name" TEXT NOT NULL,
    "amount_paise" INTEGER,
    "percent_of_basic" DECIMAL(5,2),
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "staff_salary_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
    "working_days" INTEGER NOT NULL,
    "staff_count" INTEGER NOT NULL DEFAULT 0,
    "gross_paise" INTEGER NOT NULL DEFAULT 0,
    "deductions_paise" INTEGER NOT NULL DEFAULT 0,
    "net_paise" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "finalised_by_id" UUID,
    "finalised_at" TIMESTAMPTZ,
    "paid_at" TIMESTAMPTZ,
    "payment_reference" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "working_days" DECIMAL(4,1) NOT NULL,
    "paid_days" DECIMAL(4,1) NOT NULL,
    "lop_days" DECIMAL(4,1) NOT NULL,
    "gross_paise" INTEGER NOT NULL,
    "deductions_paise" INTEGER NOT NULL,
    "net_paise" INTEGER NOT NULL,
    "lines" JSONB NOT NULL,
    "lop_detail" JSONB NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_fee_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "due_date" DATE NOT NULL,
    "late_fee_paise" INTEGER NOT NULL DEFAULT 0,
    "late_fee_grace_days" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transport_fee_terms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_salaries_staff_id_school_id_key" ON "staff_salaries"("staff_id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_salaries_id_school_id_key" ON "staff_salaries"("id", "school_id");

-- CreateIndex
CREATE INDEX "staff_salary_lines_school_id_salary_id_idx" ON "staff_salary_lines"("school_id", "salary_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_school_id_month_key" ON "payroll_runs"("school_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_id_school_id_key" ON "payroll_runs"("id", "school_id");

-- CreateIndex
CREATE INDEX "payslips_school_id_staff_id_idx" ON "payslips"("school_id", "staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_run_id_staff_id_key" ON "payslips"("run_id", "staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_id_school_id_key" ON "payslips"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_fee_terms_academic_year_id_name_key" ON "transport_fee_terms"("academic_year_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "transport_fee_terms_id_school_id_key" ON "transport_fee_terms"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_invoices_student_id_transport_term_id_key" ON "fee_invoices"("student_id", "transport_term_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_invoices_library_loan_id_school_id_key" ON "fee_invoices"("library_loan_id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "library_loans_id_school_id_key" ON "library_loans"("id", "school_id");

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_transport_term_id_school_id_fkey" FOREIGN KEY ("transport_term_id", "school_id") REFERENCES "transport_fee_terms"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_library_loan_id_school_id_fkey" FOREIGN KEY ("library_loan_id", "school_id") REFERENCES "library_loans"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_payslip_id_school_id_fkey" FOREIGN KEY ("payslip_id", "school_id") REFERENCES "payslips"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_salaries" ADD CONSTRAINT "staff_salaries_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_salaries" ADD CONSTRAINT "staff_salaries_staff_id_school_id_fkey" FOREIGN KEY ("staff_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_salary_lines" ADD CONSTRAINT "staff_salary_lines_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_salary_lines" ADD CONSTRAINT "staff_salary_lines_salary_id_school_id_fkey" FOREIGN KEY ("salary_id", "school_id") REFERENCES "staff_salaries"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_school_id_fkey" FOREIGN KEY ("run_id", "school_id") REFERENCES "payroll_runs"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_staff_id_school_id_fkey" FOREIGN KEY ("staff_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_fee_terms" ADD CONSTRAINT "transport_fee_terms_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_fee_terms" ADD CONSTRAINT "transport_fee_terms_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ════════════════════════════════════════════════════════════════════════
-- Row-Level Security for every phase 7 table.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY['staff_salaries', 'staff_salary_lines', 'payroll_runs', 'payslips', 'transport_fee_terms'];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (school_id = app_current_school_id())
         WITH CHECK (school_id = app_current_school_id())', t);
  END LOOP;
END $$;

-- ───────────────────────── Data integrity rules ─────────────────────────
-- Each kind of invoice points at exactly what it bills.
ALTER TABLE fee_invoices ADD CONSTRAINT fee_invoices_kind_chk CHECK (
  (kind = 'STRUCTURE' AND structure_id IS NOT NULL AND installment_id IS NOT NULL AND transport_term_id IS NULL AND library_loan_id IS NULL)
  OR (kind = 'TRANSPORT' AND transport_term_id IS NOT NULL AND structure_id IS NULL AND installment_id IS NULL AND library_loan_id IS NULL)
  OR (kind = 'LIBRARY' AND library_loan_id IS NOT NULL AND structure_id IS NULL AND installment_id IS NULL AND transport_term_id IS NULL));
ALTER TABLE transport_routes ADD CONSTRAINT transport_routes_fee_chk CHECK (term_fee_paise >= 0);
ALTER TABLE transport_stops ADD CONSTRAINT transport_stops_fee_chk CHECK (term_fee_paise IS NULL OR term_fee_paise >= 0);
ALTER TABLE transport_fee_terms ADD CONSTRAINT transport_fee_terms_late_chk CHECK (late_fee_paise >= 0 AND late_fee_grace_days >= 0);
ALTER TABLE staff_salaries ADD CONSTRAINT staff_salaries_basic_chk CHECK (basic_paise >= 0);
ALTER TABLE staff_salary_lines ADD CONSTRAINT staff_salary_lines_amount_chk CHECK (
  num_nonnulls(amount_paise, percent_of_basic) = 1
  AND (amount_paise IS NULL OR amount_paise >= 0)
  AND (percent_of_basic IS NULL OR percent_of_basic BETWEEN 0 AND 100));
ALTER TABLE payroll_runs ADD CONSTRAINT payroll_runs_month_chk CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND working_days BETWEEN 0 AND 31);
ALTER TABLE payroll_runs ADD CONSTRAINT payroll_runs_status_chk CHECK ((status = 'DRAFT') = (finalised_at IS NULL) AND (status <> 'PAID' OR paid_at IS NOT NULL));
ALTER TABLE payslips ADD CONSTRAINT payslips_money_chk CHECK (gross_paise >= 0 AND deductions_paise >= 0 AND net_paise >= 0 AND paid_days >= 0 AND lop_days >= 0);

-- ─────────────── New permissions for schools that already exist ───────────────
-- New schools get these from SYSTEM_ROLES (src/modules/access/system-roles.ts).
-- Keep the two lists in step (a test compares them).
DO $$
DECLARE
  sch record;
  g record;
BEGIN
  FOR sch IN SELECT id FROM schools LOOP
    PERFORM set_config('app.current_school_id', sch.id::text, true);
    FOR g IN
      SELECT * FROM (VALUES
        ('SCHOOL_ADMIN', 'payroll:read', 'ALL'),
        ('SCHOOL_ADMIN', 'payroll:manage', 'ALL'),
        ('PRINCIPAL', 'payroll:read', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'payroll:read', 'OWN'),
        ('ACCOUNTANT', 'payroll:read', 'ALL'),
        ('ACCOUNTANT', 'payroll:manage', 'ALL'),
        ('HR_MANAGER', 'payroll:read', 'ALL'),
        ('HR_MANAGER', 'payroll:manage', 'ALL'),
        ('LIBRARIAN', 'payroll:read', 'OWN'),
        ('TRANSPORT_MANAGER', 'payroll:read', 'OWN'),
        ('EXAMINATION_CONTROLLER', 'payroll:read', 'OWN'),
        ('TEACHER', 'payroll:read', 'OWN')
      ) AS v(role_key, permission, scope)
    LOOP
      INSERT INTO role_permissions (id, school_id, role_id, permission, scope)
      SELECT gen_random_uuid(), sch.id, r.id, g.permission, g.scope::"PermissionScope"
      FROM roles r
      WHERE r.school_id = sch.id AND r.key = g.role_key AND r.is_system
      ON CONFLICT (role_id, permission) DO NOTHING;
    END LOOP;
  END LOOP;
  PERFORM set_config('app.current_school_id', '', true);
END $$;
