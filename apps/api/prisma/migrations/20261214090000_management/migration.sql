-- CreateEnum
CREATE TYPE "StaffAttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'HALF_DAY', 'ON_LEAVE');

-- CreateEnum
CREATE TYPE "LibraryCopyStatus" AS ENUM ('AVAILABLE', 'ISSUED', 'LOST', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "AdmissionStatus" AS ENUM ('ENQUIRY', 'APPLIED', 'INTERVIEW', 'OFFERED', 'ADMITTED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "AdmissionSource" AS ENUM ('ONLINE', 'OFFICE');

-- CreateTable
CREATE TABLE "staff_leave_types" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "annual_days" DECIMAL(5,1),
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_leave_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "half_day" BOOLEAN NOT NULL DEFAULT false,
    "days" DECIMAL(5,1) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "review_note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_attendance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" "StaffAttendanceStatus" NOT NULL,
    "note" TEXT,
    "marked_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "staff_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_books" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "author" TEXT,
    "isbn" TEXT,
    "publisher" TEXT,
    "category" TEXT,
    "shelf" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "library_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_copies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "accession_number" TEXT NOT NULL,
    "status" "LibraryCopyStatus" NOT NULL DEFAULT 'AVAILABLE',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "library_copies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_loans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "copy_id" UUID NOT NULL,
    "student_id" UUID,
    "staff_id" UUID,
    "issued_on" DATE NOT NULL,
    "due_on" DATE NOT NULL,
    "returned_on" DATE,
    "renewals" INTEGER NOT NULL DEFAULT 0,
    "fine_paise" INTEGER NOT NULL DEFAULT 0,
    "fine_waived" BOOLEAN NOT NULL DEFAULT false,
    "lost" BOOLEAN NOT NULL DEFAULT false,
    "issued_by_id" UUID NOT NULL,
    "returned_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "library_loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "registration_number" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "driver_name" TEXT,
    "driver_phone" TEXT,
    "attendant_name" TEXT,
    "attendant_phone" TEXT,
    "insurance_valid_till" DATE,
    "fitness_valid_till" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transport_vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_routes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vehicle_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transport_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_stops" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "pickup_time" TEXT,
    "drop_time" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transport_stops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "stop_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transport_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_applications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "application_number" TEXT NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "grade_id" UUID NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT,
    "date_of_birth" DATE NOT NULL,
    "gender" "Gender" NOT NULL,
    "previous_school" TEXT,
    "guardian_name" TEXT NOT NULL,
    "guardian_relation" "GuardianRelationship" NOT NULL,
    "guardian_phone" TEXT NOT NULL,
    "guardian_email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "source" "AdmissionSource" NOT NULL DEFAULT 'OFFICE',
    "status" "AdmissionStatus" NOT NULL DEFAULT 'ENQUIRY',
    "interview_at" TIMESTAMPTZ,
    "decision_note" TEXT,
    "student_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "admission_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_leave_types_school_id_code_key" ON "staff_leave_types"("school_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "staff_leave_types_id_school_id_key" ON "staff_leave_types"("id", "school_id");

-- CreateIndex
CREATE INDEX "staff_leave_requests_school_id_staff_id_from_date_idx" ON "staff_leave_requests"("school_id", "staff_id", "from_date");

-- CreateIndex
CREATE INDEX "staff_leave_requests_school_id_status_idx" ON "staff_leave_requests"("school_id", "status");

-- CreateIndex
CREATE INDEX "staff_attendance_school_id_date_idx" ON "staff_attendance"("school_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "staff_attendance_staff_id_date_key" ON "staff_attendance"("staff_id", "date");

-- CreateIndex
CREATE INDEX "library_books_school_id_title_idx" ON "library_books"("school_id", "title");

-- CreateIndex
CREATE UNIQUE INDEX "library_books_id_school_id_key" ON "library_books"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "library_copies_school_id_accession_number_key" ON "library_copies"("school_id", "accession_number");

-- CreateIndex
CREATE UNIQUE INDEX "library_copies_id_school_id_key" ON "library_copies"("id", "school_id");

-- CreateIndex
CREATE INDEX "library_loans_school_id_student_id_idx" ON "library_loans"("school_id", "student_id");

-- CreateIndex
CREATE INDEX "library_loans_school_id_staff_id_idx" ON "library_loans"("school_id", "staff_id");

-- CreateIndex
CREATE INDEX "library_loans_school_id_due_on_idx" ON "library_loans"("school_id", "due_on");

-- CreateIndex
CREATE UNIQUE INDEX "transport_vehicles_school_id_registration_number_key" ON "transport_vehicles"("school_id", "registration_number");

-- CreateIndex
CREATE UNIQUE INDEX "transport_vehicles_id_school_id_key" ON "transport_vehicles"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_routes_school_id_code_key" ON "transport_routes"("school_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "transport_routes_id_school_id_key" ON "transport_routes"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_stops_route_id_sequence_key" ON "transport_stops"("route_id", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "transport_stops_id_school_id_key" ON "transport_stops"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_stops_id_route_id_key" ON "transport_stops"("id", "route_id");

-- CreateIndex
CREATE INDEX "transport_assignments_school_id_route_id_idx" ON "transport_assignments"("school_id", "route_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_assignments_student_id_academic_year_id_key" ON "transport_assignments"("student_id", "academic_year_id");

-- CreateIndex
CREATE INDEX "admission_applications_school_id_status_idx" ON "admission_applications"("school_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_school_id_application_number_key" ON "admission_applications"("school_id", "application_number");

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_student_id_school_id_key" ON "admission_applications"("student_id", "school_id");

-- AddForeignKey
ALTER TABLE "staff_leave_types" ADD CONSTRAINT "staff_leave_types_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_leave_requests" ADD CONSTRAINT "staff_leave_requests_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_leave_requests" ADD CONSTRAINT "staff_leave_requests_staff_id_school_id_fkey" FOREIGN KEY ("staff_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_leave_requests" ADD CONSTRAINT "staff_leave_requests_leave_type_id_school_id_fkey" FOREIGN KEY ("leave_type_id", "school_id") REFERENCES "staff_leave_types"("id", "school_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_leave_requests" ADD CONSTRAINT "staff_leave_requests_reviewed_by_id_school_id_fkey" FOREIGN KEY ("reviewed_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_staff_id_school_id_fkey" FOREIGN KEY ("staff_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_marked_by_id_school_id_fkey" FOREIGN KEY ("marked_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_books" ADD CONSTRAINT "library_books_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_copies" ADD CONSTRAINT "library_copies_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_copies" ADD CONSTRAINT "library_copies_book_id_school_id_fkey" FOREIGN KEY ("book_id", "school_id") REFERENCES "library_books"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_copy_id_school_id_fkey" FOREIGN KEY ("copy_id", "school_id") REFERENCES "library_copies"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_staff_id_school_id_fkey" FOREIGN KEY ("staff_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_issued_by_id_school_id_fkey" FOREIGN KEY ("issued_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_returned_by_id_school_id_fkey" FOREIGN KEY ("returned_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_vehicles" ADD CONSTRAINT "transport_vehicles_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_vehicle_id_school_id_fkey" FOREIGN KEY ("vehicle_id", "school_id") REFERENCES "transport_vehicles"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_stops" ADD CONSTRAINT "transport_stops_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_stops" ADD CONSTRAINT "transport_stops_route_id_school_id_fkey" FOREIGN KEY ("route_id", "school_id") REFERENCES "transport_routes"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_route_id_school_id_fkey" FOREIGN KEY ("route_id", "school_id") REFERENCES "transport_routes"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_assignments" ADD CONSTRAINT "transport_assignments_stop_id_route_id_fkey" FOREIGN KEY ("stop_id", "route_id") REFERENCES "transport_stops"("id", "route_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_grade_id_school_id_fkey" FOREIGN KEY ("grade_id", "school_id") REFERENCES "grades"("id", "school_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- ════════════════════════════════════════════════════════════════════════
-- Row-Level Security for every phase 4 table.
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'staff_leave_types', 'staff_leave_requests', 'staff_attendance',
    'library_books', 'library_copies', 'library_loans',
    'transport_vehicles', 'transport_routes', 'transport_stops', 'transport_assignments',
    'admission_applications'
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
ALTER TABLE staff_leave_types ADD CONSTRAINT staff_leave_types_days_chk CHECK (annual_days IS NULL OR annual_days BETWEEN 0 AND 365);
ALTER TABLE staff_leave_requests ADD CONSTRAINT staff_leave_requests_range_chk
  CHECK (from_date <= to_date AND days > 0 AND (NOT half_day OR (from_date = to_date AND days = 0.5)));
-- A copy is lent to one borrower at a time: at most one open loan per copy.
CREATE UNIQUE INDEX library_loans_one_open_per_copy ON library_loans (copy_id) WHERE returned_on IS NULL;
ALTER TABLE library_loans ADD CONSTRAINT library_loans_borrower_chk CHECK (num_nonnulls(student_id, staff_id) = 1);
ALTER TABLE library_loans ADD CONSTRAINT library_loans_dates_chk
  CHECK (due_on >= issued_on AND (returned_on IS NULL OR returned_on >= issued_on) AND fine_paise >= 0 AND renewals >= 0);
ALTER TABLE transport_vehicles ADD CONSTRAINT transport_vehicles_capacity_chk CHECK (capacity BETWEEN 1 AND 200);
ALTER TABLE transport_stops ADD CONSTRAINT transport_stops_times_chk
  CHECK (sequence > 0
         AND (pickup_time IS NULL OR pickup_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
         AND (drop_time IS NULL OR drop_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'));
ALTER TABLE admission_applications ADD CONSTRAINT admission_applications_admitted_chk
  CHECK ((status = 'ADMITTED') = (student_id IS NOT NULL));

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
        ('SCHOOL_ADMIN', 'hr.leave:apply', 'ALL'),
        ('SCHOOL_ADMIN', 'hr.attendance:read', 'ALL'),
        ('SCHOOL_ADMIN', 'hr.attendance:mark', 'ALL'),
        ('SCHOOL_ADMIN', 'library:read', 'ALL'),
        ('SCHOOL_ADMIN', 'transport:read', 'ALL'),
        ('SCHOOL_ADMIN', 'admissions:read', 'ALL'),
        ('SCHOOL_ADMIN', 'admissions:manage', 'ALL'),
        ('PRINCIPAL', 'hr.attendance:read', 'ALL'),
        ('PRINCIPAL', 'library:read', 'ALL'),
        ('PRINCIPAL', 'transport:read', 'ALL'),
        ('PRINCIPAL', 'admissions:read', 'ALL'),
        ('PRINCIPAL', 'admissions:manage', 'ALL'),
        ('PRINCIPAL', 'hr.leave:apply', 'OWN'),
        ('ACADEMIC_COORDINATOR', 'hr.leave:apply', 'OWN'),
        ('ACADEMIC_COORDINATOR', 'hr.leave:read', 'OWN'),
        ('ACADEMIC_COORDINATOR', 'hr.attendance:read', 'OWN'),
        ('ACCOUNTANT', 'hr.leave:apply', 'OWN'),
        ('ACCOUNTANT', 'hr.leave:read', 'OWN'),
        ('ACCOUNTANT', 'hr.attendance:read', 'OWN'),
        ('HR_MANAGER', 'hr.attendance:read', 'ALL'),
        ('HR_MANAGER', 'hr.attendance:mark', 'ALL'),
        ('HR_MANAGER', 'hr.leave:apply', 'OWN'),
        ('LIBRARIAN', 'library:read', 'ALL'),
        ('LIBRARIAN', 'hr.leave:apply', 'OWN'),
        ('LIBRARIAN', 'hr.leave:read', 'OWN'),
        ('LIBRARIAN', 'hr.attendance:read', 'OWN'),
        ('TRANSPORT_MANAGER', 'transport:read', 'ALL'),
        ('TRANSPORT_MANAGER', 'hr.leave:apply', 'OWN'),
        ('TRANSPORT_MANAGER', 'hr.leave:read', 'OWN'),
        ('TRANSPORT_MANAGER', 'hr.attendance:read', 'OWN'),
        ('EXAMINATION_CONTROLLER', 'hr.leave:apply', 'OWN'),
        ('EXAMINATION_CONTROLLER', 'hr.leave:read', 'OWN'),
        ('EXAMINATION_CONTROLLER', 'hr.attendance:read', 'OWN'),
        ('TEACHER', 'hr.leave:apply', 'OWN'),
        ('TEACHER', 'hr.leave:read', 'OWN'),
        ('TEACHER', 'hr.attendance:read', 'OWN'),
        ('TEACHER', 'library:read', 'OWN'),
        ('TEACHER', 'transport:read', 'ASSIGNED'),
        ('STUDENT', 'library:read', 'OWN'),
        ('STUDENT', 'transport:read', 'OWN'),
        ('GUARDIAN', 'library:read', 'LINKED'),
        ('GUARDIAN', 'transport:read', 'LINKED')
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
