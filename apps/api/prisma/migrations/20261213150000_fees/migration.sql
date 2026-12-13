-- Phase 3: fee heads, structures, installments, concessions, invoices, payments (offline and Razorpay).
-- Money is whole paise. Every table is tenant-scoped with forced RLS, like phases 1 and 2.

-- CreateEnum
CREATE TYPE "FeeInvoiceStatus" AS ENUM ('DUE', 'PARTIAL', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FeePaymentMethod" AS ENUM ('CASH', 'CHEQUE', 'BANK_TRANSFER', 'UPI', 'CARD', 'ONLINE');

-- CreateEnum
CREATE TYPE "FeePaymentStatus" AS ENUM ('CREATED', 'SUCCESS', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "FeeConcessionType" AS ENUM ('PERCENT', 'AMOUNT');

-- CreateTable
CREATE TABLE "fee_heads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_heads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_structures" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "grade_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "late_fee_paise" INTEGER NOT NULL DEFAULT 0,
    "late_fee_grace_days" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "fee_structures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_installments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "structure_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "due_date" DATE NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fee_installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_installment_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "installment_id" UUID NOT NULL,
    "fee_head_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,

    CONSTRAINT "fee_installment_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_concessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "fee_head_id" UUID,
    "type" "FeeConcessionType" NOT NULL,
    "value" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "granted_by_id" UUID NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_concessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "structure_id" UUID NOT NULL,
    "installment_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "due_date" DATE NOT NULL,
    "gross_paise" INTEGER NOT NULL,
    "discount_paise" INTEGER NOT NULL DEFAULT 0,
    "net_paise" INTEGER NOT NULL,
    "paid_paise" INTEGER NOT NULL DEFAULT 0,
    "late_fee_rule_paise" INTEGER NOT NULL DEFAULT 0,
    "late_fee_grace_days" INTEGER NOT NULL DEFAULT 0,
    "late_fee_charged_paise" INTEGER NOT NULL DEFAULT 0,
    "late_fee_waived" BOOLEAN NOT NULL DEFAULT false,
    "status" "FeeInvoiceStatus" NOT NULL DEFAULT 'DUE',
    "cancelled_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "fee_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_invoice_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "fee_head_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "discount_paise" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fee_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "method" "FeePaymentMethod" NOT NULL,
    "status" "FeePaymentStatus" NOT NULL,
    "receipt_number" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "gateway_order_id" TEXT,
    "gateway_payment_id" TEXT,
    "collected_by_id" UUID,
    "paid_at" TIMESTAMPTZ,
    "refunded_at" TIMESTAMPTZ,
    "refund_reason" TEXT,
    "gateway_refund_id" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "fee_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_receipt_counters" (
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "fee_receipt_counters_pkey" PRIMARY KEY ("school_id","academic_year_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fee_heads_school_id_code_key" ON "fee_heads"("school_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "fee_heads_id_school_id_key" ON "fee_heads"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_structures_academic_year_id_grade_id_name_key" ON "fee_structures"("academic_year_id", "grade_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "fee_structures_id_school_id_key" ON "fee_structures"("id", "school_id");

-- CreateIndex
CREATE INDEX "fee_installments_school_id_structure_id_idx" ON "fee_installments"("school_id", "structure_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_installments_id_school_id_key" ON "fee_installments"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_installment_lines_installment_id_fee_head_id_key" ON "fee_installment_lines"("installment_id", "fee_head_id");

-- CreateIndex
CREATE INDEX "fee_concessions_school_id_student_id_idx" ON "fee_concessions"("school_id", "student_id");

-- CreateIndex
CREATE INDEX "fee_invoices_school_id_status_due_date_idx" ON "fee_invoices"("school_id", "status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "fee_invoices_student_id_installment_id_key" ON "fee_invoices"("student_id", "installment_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_invoices_id_school_id_key" ON "fee_invoices"("id", "school_id");

-- CreateIndex
CREATE INDEX "fee_invoice_lines_school_id_invoice_id_idx" ON "fee_invoice_lines"("school_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_payments_gateway_order_id_key" ON "fee_payments"("gateway_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_payments_gateway_payment_id_key" ON "fee_payments"("gateway_payment_id");

-- CreateIndex
CREATE INDEX "fee_payments_school_id_paid_at_idx" ON "fee_payments"("school_id", "paid_at");

-- CreateIndex
CREATE INDEX "fee_payments_school_id_invoice_id_idx" ON "fee_payments"("school_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_payments_school_id_receipt_number_key" ON "fee_payments"("school_id", "receipt_number");

-- AddForeignKey
ALTER TABLE "fee_heads" ADD CONSTRAINT "fee_heads_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_grade_id_school_id_fkey" FOREIGN KEY ("grade_id", "school_id") REFERENCES "grades"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_installments" ADD CONSTRAINT "fee_installments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_installments" ADD CONSTRAINT "fee_installments_structure_id_school_id_fkey" FOREIGN KEY ("structure_id", "school_id") REFERENCES "fee_structures"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_installment_lines" ADD CONSTRAINT "fee_installment_lines_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_installment_lines" ADD CONSTRAINT "fee_installment_lines_installment_id_school_id_fkey" FOREIGN KEY ("installment_id", "school_id") REFERENCES "fee_installments"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_installment_lines" ADD CONSTRAINT "fee_installment_lines_fee_head_id_school_id_fkey" FOREIGN KEY ("fee_head_id", "school_id") REFERENCES "fee_heads"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_fee_head_id_school_id_fkey" FOREIGN KEY ("fee_head_id", "school_id") REFERENCES "fee_heads"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_granted_by_id_school_id_fkey" FOREIGN KEY ("granted_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_structure_id_school_id_fkey" FOREIGN KEY ("structure_id", "school_id") REFERENCES "fee_structures"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_installment_id_school_id_fkey" FOREIGN KEY ("installment_id", "school_id") REFERENCES "fee_installments"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoice_lines" ADD CONSTRAINT "fee_invoice_lines_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoice_lines" ADD CONSTRAINT "fee_invoice_lines_invoice_id_school_id_fkey" FOREIGN KEY ("invoice_id", "school_id") REFERENCES "fee_invoices"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoice_lines" ADD CONSTRAINT "fee_invoice_lines_fee_head_id_school_id_fkey" FOREIGN KEY ("fee_head_id", "school_id") REFERENCES "fee_heads"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_invoice_id_school_id_fkey" FOREIGN KEY ("invoice_id", "school_id") REFERENCES "fee_invoices"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_collected_by_id_school_id_fkey" FOREIGN KEY ("collected_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_receipt_counters" ADD CONSTRAINT "fee_receipt_counters_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_receipt_counters" ADD CONSTRAINT "fee_receipt_counters_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ════════════════════════════════════════════════════════════════════════
-- Row-Level Security for every phase 3 table.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'fee_heads', 'fee_structures', 'fee_installments', 'fee_installment_lines', 'fee_concessions',
    'fee_invoices', 'fee_invoice_lines', 'fee_payments', 'fee_receipt_counters'
  ];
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
ALTER TABLE fee_structures ADD CONSTRAINT fee_structures_late_fee_chk CHECK (late_fee_paise >= 0 AND late_fee_grace_days BETWEEN 0 AND 365);
ALTER TABLE fee_installment_lines ADD CONSTRAINT fee_installment_lines_amount_chk CHECK (amount_paise > 0);
ALTER TABLE fee_concessions ADD CONSTRAINT fee_concessions_value_chk
  CHECK ((type = 'PERCENT' AND value BETWEEN 1 AND 100) OR (type = 'AMOUNT' AND value > 0));
ALTER TABLE fee_invoices ADD CONSTRAINT fee_invoices_amounts_chk
  CHECK (gross_paise >= 0 AND discount_paise BETWEEN 0 AND gross_paise AND net_paise = gross_paise - discount_paise
         AND paid_paise >= 0 AND late_fee_rule_paise >= 0 AND late_fee_charged_paise >= 0);
ALTER TABLE fee_invoice_lines ADD CONSTRAINT fee_invoice_lines_amount_chk CHECK (amount_paise >= 0 AND discount_paise BETWEEN 0 AND amount_paise);
ALTER TABLE fee_payments ADD CONSTRAINT fee_payments_amount_chk CHECK (amount_paise > 0);
ALTER TABLE fee_payments ADD CONSTRAINT fee_payments_receipt_chk
  CHECK (status NOT IN ('SUCCESS', 'REFUNDED') OR (receipt_number IS NOT NULL AND paid_at IS NOT NULL));
ALTER TABLE fee_payments ADD CONSTRAINT fee_payments_online_chk
  CHECK (method <> 'ONLINE' OR gateway_order_id IS NOT NULL);

-- ─────────────── New permission for schools that already exist ───────────────
-- New schools get this from SYSTEM_ROLES (src/modules/access/system-roles.ts).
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
        ('SCHOOL_ADMIN', 'fees:pay', 'ALL'),
        ('GUARDIAN', 'fees:pay', 'LINKED')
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

-- ─────────────── Razorpay webhooks: find the school of an order ───────────────
-- A webhook arrives without a session, so the tenant is unknown. Like
-- auth_resolve_session, this narrow SECURITY DEFINER function answers one
-- question (which school started this order) and the API then continues
-- strictly inside that tenant. The webhook signature is checked first.
CREATE OR REPLACE FUNCTION fees_resolve_gateway_order(p_order_id text)
RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT school_id FROM fee_payments WHERE gateway_order_id = p_order_id LIMIT 1
$$;
REVOKE ALL ON FUNCTION fees_resolve_gateway_order(text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION fees_resolve_gateway_order(text) TO erp_app;
  END IF;
END $$;
