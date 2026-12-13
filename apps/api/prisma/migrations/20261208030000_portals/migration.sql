-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED');

-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('SUBMITTED', 'LATE', 'RETURNED', 'GRADED');

-- CreateEnum
CREATE TYPE "AnnouncementAudience" AS ENUM ('EVERYONE', 'STAFF', 'STUDENTS', 'GUARDIANS', 'STUDENTS_AND_GUARDIANS');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RemarkCategory" AS ENUM ('ACADEMIC', 'BEHAVIOUR', 'ACHIEVEMENT', 'SUPPORT_NEEDED');

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "homework_id" UUID,
    "submission_id" UUID,
    "material_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "periods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "is_break" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "period_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "staff_id" UUID,
    "room" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "timetable_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "period_id" UUID,
    "subject_id" UUID,
    "marked_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "attendance_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "remark" TEXT,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homework" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "assigned_on" DATE NOT NULL,
    "due_at" TIMESTAMPTZ NOT NULL,
    "max_marks" INTEGER,
    "allow_submissions" BOOLEAN NOT NULL DEFAULT true,
    "allow_late" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "homework_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homework_submissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "homework_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "text" TEXT,
    "status" "SubmissionStatus" NOT NULL,
    "submitted_at" TIMESTAMPTZ NOT NULL,
    "marks" DECIMAL(6,2),
    "feedback" TEXT,
    "graded_by_id" UUID,
    "graded_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "homework_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_materials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "grade_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "chapter" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "link_url" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "study_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_material_sections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,

    CONSTRAINT "study_material_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "exam_category_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "schedule_published" BOOLEAN NOT NULL DEFAULT false,
    "results_published_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_papers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "grade_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "start_time" TEXT NOT NULL,
    "duration_mins" INTEGER NOT NULL,
    "max_marks" INTEGER NOT NULL,
    "passing_marks" INTEGER,

    CONSTRAINT "exam_papers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_marks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "paper_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "marks_obtained" DECIMAL(6,2),
    "is_absent" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT,
    "entered_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "exam_marks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" "AnnouncementAudience" NOT NULL,
    "grade_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "section_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "event_date" DATE,
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_leave_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "review_note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_remarks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "subject_id" UUID,
    "category" "RemarkCategory" NOT NULL,
    "text" TEXT NOT NULL,
    "shared_with_family" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_remarks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storage_key_key" ON "stored_files"("storage_key");

-- CreateIndex
CREATE INDEX "stored_files_school_id_uploaded_by_id_idx" ON "stored_files"("school_id", "uploaded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_id_school_id_key" ON "stored_files"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "periods_school_id_sort_order_key" ON "periods"("school_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "periods_id_school_id_key" ON "periods"("id", "school_id");

-- CreateIndex
CREATE INDEX "timetable_entries_school_id_staff_id_day_of_week_idx" ON "timetable_entries"("school_id", "staff_id", "day_of_week");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_entries_section_id_day_of_week_period_id_key" ON "timetable_entries"("section_id", "day_of_week", "period_id");

-- CreateIndex
CREATE INDEX "attendance_sessions_school_id_section_id_date_idx" ON "attendance_sessions"("school_id", "section_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_sessions_id_school_id_key" ON "attendance_sessions"("id", "school_id");

-- CreateIndex
CREATE INDEX "attendance_records_school_id_student_id_idx" ON "attendance_records"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_records_session_id_student_id_key" ON "attendance_records"("session_id", "student_id");

-- CreateIndex
CREATE INDEX "homework_school_id_section_id_due_at_idx" ON "homework"("school_id", "section_id", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "homework_id_school_id_key" ON "homework"("id", "school_id");

-- CreateIndex
CREATE INDEX "homework_submissions_school_id_student_id_idx" ON "homework_submissions"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "homework_submissions_homework_id_student_id_key" ON "homework_submissions"("homework_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "homework_submissions_id_school_id_key" ON "homework_submissions"("id", "school_id");

-- CreateIndex
CREATE INDEX "study_materials_school_id_grade_id_subject_id_idx" ON "study_materials"("school_id", "grade_id", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "study_materials_id_school_id_key" ON "study_materials"("id", "school_id");

-- CreateIndex
CREATE INDEX "study_material_sections_school_id_section_id_idx" ON "study_material_sections"("school_id", "section_id");

-- CreateIndex
CREATE UNIQUE INDEX "study_material_sections_material_id_section_id_key" ON "study_material_sections"("material_id", "section_id");

-- CreateIndex
CREATE UNIQUE INDEX "exams_academic_year_id_name_key" ON "exams"("academic_year_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "exams_id_school_id_key" ON "exams"("id", "school_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_papers_exam_id_grade_id_subject_id_key" ON "exam_papers"("exam_id", "grade_id", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_papers_id_school_id_key" ON "exam_papers"("id", "school_id");

-- CreateIndex
CREATE INDEX "exam_marks_school_id_student_id_idx" ON "exam_marks"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_marks_paper_id_student_id_key" ON "exam_marks"("paper_id", "student_id");

-- CreateIndex
CREATE INDEX "announcements_school_id_published_at_idx" ON "announcements"("school_id", "published_at");

-- CreateIndex
CREATE INDEX "student_leave_requests_school_id_student_id_idx" ON "student_leave_requests"("school_id", "student_id");

-- CreateIndex
CREATE INDEX "student_remarks_school_id_student_id_idx" ON "student_remarks"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_categories_id_school_id_key" ON "exam_categories"("id", "school_id");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_uploaded_by_id_school_id_fkey" FOREIGN KEY ("uploaded_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_homework_id_school_id_fkey" FOREIGN KEY ("homework_id", "school_id") REFERENCES "homework"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_submission_id_school_id_fkey" FOREIGN KEY ("submission_id", "school_id") REFERENCES "homework_submissions"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_material_id_school_id_fkey" FOREIGN KEY ("material_id", "school_id") REFERENCES "study_materials"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "periods" ADD CONSTRAINT "periods_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_section_id_school_id_fkey" FOREIGN KEY ("section_id", "school_id") REFERENCES "sections"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_period_id_school_id_fkey" FOREIGN KEY ("period_id", "school_id") REFERENCES "periods"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_subject_id_school_id_fkey" FOREIGN KEY ("subject_id", "school_id") REFERENCES "subjects"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_staff_id_school_id_fkey" FOREIGN KEY ("staff_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_section_id_school_id_fkey" FOREIGN KEY ("section_id", "school_id") REFERENCES "sections"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_period_id_school_id_fkey" FOREIGN KEY ("period_id", "school_id") REFERENCES "periods"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_subject_id_school_id_fkey" FOREIGN KEY ("subject_id", "school_id") REFERENCES "subjects"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_marked_by_id_school_id_fkey" FOREIGN KEY ("marked_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_session_id_school_id_fkey" FOREIGN KEY ("session_id", "school_id") REFERENCES "attendance_sessions"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework" ADD CONSTRAINT "homework_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework" ADD CONSTRAINT "homework_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework" ADD CONSTRAINT "homework_section_id_school_id_fkey" FOREIGN KEY ("section_id", "school_id") REFERENCES "sections"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework" ADD CONSTRAINT "homework_subject_id_school_id_fkey" FOREIGN KEY ("subject_id", "school_id") REFERENCES "subjects"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework" ADD CONSTRAINT "homework_created_by_id_school_id_fkey" FOREIGN KEY ("created_by_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_homework_id_school_id_fkey" FOREIGN KEY ("homework_id", "school_id") REFERENCES "homework"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_graded_by_id_school_id_fkey" FOREIGN KEY ("graded_by_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_materials" ADD CONSTRAINT "study_materials_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_materials" ADD CONSTRAINT "study_materials_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_materials" ADD CONSTRAINT "study_materials_grade_id_school_id_fkey" FOREIGN KEY ("grade_id", "school_id") REFERENCES "grades"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_materials" ADD CONSTRAINT "study_materials_subject_id_school_id_fkey" FOREIGN KEY ("subject_id", "school_id") REFERENCES "subjects"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_materials" ADD CONSTRAINT "study_materials_created_by_id_school_id_fkey" FOREIGN KEY ("created_by_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_material_sections" ADD CONSTRAINT "study_material_sections_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_material_sections" ADD CONSTRAINT "study_material_sections_material_id_school_id_fkey" FOREIGN KEY ("material_id", "school_id") REFERENCES "study_materials"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_material_sections" ADD CONSTRAINT "study_material_sections_section_id_school_id_fkey" FOREIGN KEY ("section_id", "school_id") REFERENCES "sections"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_academic_year_id_school_id_fkey" FOREIGN KEY ("academic_year_id", "school_id") REFERENCES "academic_years"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_exam_category_id_school_id_fkey" FOREIGN KEY ("exam_category_id", "school_id") REFERENCES "exam_categories"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_exam_id_school_id_fkey" FOREIGN KEY ("exam_id", "school_id") REFERENCES "exams"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_grade_id_school_id_fkey" FOREIGN KEY ("grade_id", "school_id") REFERENCES "grades"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_subject_id_school_id_fkey" FOREIGN KEY ("subject_id", "school_id") REFERENCES "subjects"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_paper_id_school_id_fkey" FOREIGN KEY ("paper_id", "school_id") REFERENCES "exam_papers"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_entered_by_id_school_id_fkey" FOREIGN KEY ("entered_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_created_by_id_school_id_fkey" FOREIGN KEY ("created_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_leave_requests" ADD CONSTRAINT "student_leave_requests_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_leave_requests" ADD CONSTRAINT "student_leave_requests_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_leave_requests" ADD CONSTRAINT "student_leave_requests_requested_by_id_school_id_fkey" FOREIGN KEY ("requested_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_leave_requests" ADD CONSTRAINT "student_leave_requests_reviewed_by_id_school_id_fkey" FOREIGN KEY ("reviewed_by_id", "school_id") REFERENCES "users"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_remarks" ADD CONSTRAINT "student_remarks_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_remarks" ADD CONSTRAINT "student_remarks_student_id_school_id_fkey" FOREIGN KEY ("student_id", "school_id") REFERENCES "students"("id", "school_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_remarks" ADD CONSTRAINT "student_remarks_staff_id_school_id_fkey" FOREIGN KEY ("staff_id", "school_id") REFERENCES "staff_profiles"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_remarks" ADD CONSTRAINT "student_remarks_subject_id_school_id_fkey" FOREIGN KEY ("subject_id", "school_id") REFERENCES "subjects"("id", "school_id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- ════════════════════════════════════════════════════════════════════════
-- Row-Level Security for every phase 2 table (same policy as the foundation:
-- rows are visible and writable only for app.current_school_id).
-- ════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'stored_files', 'periods', 'timetable_entries', 'attendance_sessions', 'attendance_records',
    'homework', 'homework_submissions', 'study_materials', 'study_material_sections',
    'exams', 'exam_papers', 'exam_marks', 'announcements', 'student_leave_requests', 'student_remarks'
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
-- One roll call per section, date and period (NULL period = the daily roll call).
CREATE UNIQUE INDEX attendance_sessions_section_date_period_key
  ON attendance_sessions (section_id, date, COALESCE(period_id, '00000000-0000-0000-0000-000000000000'::uuid));

ALTER TABLE stored_files ADD CONSTRAINT stored_files_one_parent_chk
  CHECK (num_nonnulls(homework_id, submission_id, material_id) <= 1);
ALTER TABLE stored_files ADD CONSTRAINT stored_files_size_chk CHECK (size_bytes > 0);
ALTER TABLE periods ADD CONSTRAINT periods_time_chk
  CHECK (start_time ~ '^[0-2][0-9]:[0-5][0-9]$' AND end_time ~ '^[0-2][0-9]:[0-5][0-9]$' AND start_time < end_time);
ALTER TABLE timetable_entries ADD CONSTRAINT timetable_entries_day_chk CHECK (day_of_week BETWEEN 1 AND 7);
ALTER TABLE homework ADD CONSTRAINT homework_max_marks_chk CHECK (max_marks IS NULL OR max_marks > 0);
ALTER TABLE homework_submissions ADD CONSTRAINT homework_submissions_marks_chk CHECK (marks IS NULL OR marks >= 0);
ALTER TABLE exams ADD CONSTRAINT exams_dates_chk CHECK (start_date <= end_date);
ALTER TABLE exam_papers ADD CONSTRAINT exam_papers_marks_chk
  CHECK (max_marks > 0 AND (passing_marks IS NULL OR passing_marks BETWEEN 0 AND max_marks) AND duration_mins > 0);
ALTER TABLE exam_marks ADD CONSTRAINT exam_marks_value_chk
  CHECK ((is_absent AND marks_obtained IS NULL) OR (NOT is_absent AND marks_obtained IS NOT NULL AND marks_obtained >= 0));
ALTER TABLE student_leave_requests ADD CONSTRAINT student_leave_dates_chk CHECK (from_date <= to_date);

-- ─────────────── New permissions for schools that already exist ───────────────
-- New schools get these from SYSTEM_ROLES (src/modules/access/system-roles.ts)
-- at provisioning. This block gives the same phase 2 grants to the system roles
-- of schools provisioned before this migration. Keep the two lists in step.
-- RLS is forced on role tables, so the tenant is set per school.
DO $$
DECLARE
  sch record;
  g record;
BEGIN
  FOR sch IN SELECT id FROM schools LOOP
    PERFORM set_config('app.current_school_id', sch.id::text, true);
    FOR g IN
      SELECT * FROM (VALUES
        ('SCHOOL_ADMIN', 'timetable:read', 'ALL'), ('SCHOOL_ADMIN', 'timetable:manage', 'ALL'),
        ('SCHOOL_ADMIN', 'materials:read', 'ALL'), ('SCHOOL_ADMIN', 'materials:manage', 'ALL'),
        ('SCHOOL_ADMIN', 'homework:submit', 'ALL'), ('SCHOOL_ADMIN', 'announcements:read', 'ALL'),
        ('SCHOOL_ADMIN', 'student_leave:apply', 'ALL'), ('SCHOOL_ADMIN', 'student_leave:read', 'ALL'),
        ('SCHOOL_ADMIN', 'student_leave:review', 'ALL'), ('SCHOOL_ADMIN', 'remarks:read', 'ALL'),
        ('SCHOOL_ADMIN', 'remarks:manage', 'ALL'),
        ('PRINCIPAL', 'timetable:read', 'ALL'), ('PRINCIPAL', 'timetable:manage', 'ALL'),
        ('PRINCIPAL', 'materials:read', 'ALL'), ('PRINCIPAL', 'announcements:read', 'ALL'),
        ('PRINCIPAL', 'student_leave:read', 'ALL'), ('PRINCIPAL', 'student_leave:review', 'ALL'),
        ('PRINCIPAL', 'remarks:read', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'timetable:read', 'ALL'), ('ACADEMIC_COORDINATOR', 'timetable:manage', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'materials:read', 'ALL'), ('ACADEMIC_COORDINATOR', 'materials:manage', 'ALL'),
        ('ACADEMIC_COORDINATOR', 'announcements:read', 'ALL'), ('ACADEMIC_COORDINATOR', 'remarks:read', 'ALL'),
        ('ACCOUNTANT', 'announcements:read', 'ALL'),
        ('HR_MANAGER', 'announcements:read', 'ALL'),
        ('LIBRARIAN', 'announcements:read', 'ALL'),
        ('TRANSPORT_MANAGER', 'announcements:read', 'ALL'),
        ('EXAMINATION_CONTROLLER', 'announcements:read', 'ALL'), ('EXAMINATION_CONTROLLER', 'timetable:read', 'ALL'),
        ('TEACHER', 'timetable:read', 'ALL'), ('TEACHER', 'announcements:read', 'ALL'),
        ('TEACHER', 'announcements:manage', 'ASSIGNED'),
        ('TEACHER', 'materials:read', 'ASSIGNED'), ('TEACHER', 'materials:manage', 'ASSIGNED'),
        ('TEACHER', 'student_leave:read', 'ASSIGNED'), ('TEACHER', 'student_leave:review', 'ASSIGNED'),
        ('TEACHER', 'remarks:read', 'ASSIGNED'), ('TEACHER', 'remarks:manage', 'ASSIGNED'),
        ('EXAM_COORDINATOR', 'announcements:read', 'ALL'),
        ('STUDENT', 'timetable:read', 'OWN'), ('STUDENT', 'materials:read', 'OWN'),
        ('STUDENT', 'homework:submit', 'OWN'), ('STUDENT', 'announcements:read', 'ALL'),
        ('STUDENT', 'remarks:read', 'OWN'),
        ('GUARDIAN', 'timetable:read', 'LINKED'), ('GUARDIAN', 'materials:read', 'LINKED'),
        ('GUARDIAN', 'announcements:read', 'ALL'), ('GUARDIAN', 'student_leave:apply', 'LINKED'),
        ('GUARDIAN', 'student_leave:read', 'LINKED'), ('GUARDIAN', 'remarks:read', 'LINKED')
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
