-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'SMS', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "locale" TEXT;

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "dedupe_key" TEXT,
    "read_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "recipient" TEXT NOT NULL,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "provider" TEXT,
    "provider_message_id" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "opt_out" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_school_id_user_id_created_at_idx" ON "notifications"("school_id", "user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_dedupe_key_key" ON "notifications"("user_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_id_school_id_key" ON "notifications"("id", "school_id");

-- CreateIndex
CREATE INDEX "notification_deliveries_school_id_status_next_attempt_at_idx" ON "notification_deliveries"("school_id", "status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_school_id_created_at_idx" ON "notification_deliveries"("school_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_user_id_key" ON "notification_preferences"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_user_id_school_id_key" ON "notification_preferences"("user_id", "school_id");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_school_id_fkey" FOREIGN KEY ("user_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_school_id_fkey" FOREIGN KEY ("notification_id", "school_id") REFERENCES "notifications"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_school_id_fkey" FOREIGN KEY ("user_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ════════════════════════════════════════════════════════════════════════
-- Row-Level Security for every phase 6 table.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY['notifications', 'notification_deliveries', 'notification_preferences'];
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
ALTER TABLE users ADD CONSTRAINT users_locale_chk CHECK (locale IS NULL OR locale IN ('en', 'hi', 'ta', 'kn', 'mr'));
ALTER TABLE notifications ADD CONSTRAINT notifications_category_chk
  CHECK (category IN ('ANNOUNCEMENT', 'ATTENDANCE', 'HOMEWORK', 'RESULTS', 'LEAVE', 'FEES', 'LIBRARY', 'PAYROLL', 'SYSTEM'));
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_attempts_chk CHECK (attempts >= 0);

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
        ('SCHOOL_ADMIN', 'notifications:manage', 'ALL'),
        ('PRINCIPAL', 'notifications:manage', 'ALL')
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
