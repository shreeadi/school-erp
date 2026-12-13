'use client';

import { BookOpen, GraduationCap, Layers, UserSquare2, Users } from 'lucide-react';
import Link from 'next/link';
import { EnrollmentChart, type GradeEnrollment } from '@/components/enrollment-chart';
import { FeeDeskDashboard } from '@/components/fees/fee-overview';
import { ManagementPortalSummary } from '@/components/portal/management-summary';
import { StudentDashboard } from '@/components/portal/student-dashboard';
import { TeacherDashboard } from '@/components/portal/teacher-dashboard';
import { useT } from '@/components/shell/i18n';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { type Paged, useApi } from '@/lib/api';
import { formatDate, fullName } from '@/lib/utils';

interface Overview {
  academicYear: { id: string; name: string } | null;
  counts: { students: number; teachingStaff: number; nonTeachingStaff: number; guardians: number; grades: number; sections: number; subjects: number };
  enrollmentByGrade: (GradeEnrollment & { gradeId: string })[];
  recentAdmissions: { id: string; admissionNumber: string; firstName: string; lastName: string | null; admissionDate: string }[];
}

function Stat({ label, value, icon: Icon, hint }: { label: string; value: number; icon: typeof Users; hint?: string }) {
  return (
    <Card className="stat-tile">
      <CardContent className="flex items-center gap-4 p-5">
        <div className="tile-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-xl shadow-sm"><Icon className="h-5 w-5" /></div>
        <div>
          <div className="text-2xl font-semibold tabular-nums">{value.toLocaleString('en-IN')}</div>
          <div className="text-sm text-muted-foreground">{label}{hint ? ` · ${hint}` : ''}</div>
        </div>
      </CardContent>
    </Card>
  );
}

function ManagementOverview() {
  const { data, error, loading } = useApi<Overview>('/school/overview');
  if (loading) return <Loading />;
  if (error || !data) return <ErrorNote message={error?.message} />;
  const c = data.counts;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Active students" value={c.students} icon={GraduationCap} />
        <Stat label="Teaching staff" value={c.teachingStaff} icon={UserSquare2} hint={`${c.nonTeachingStaff} non-teaching`} />
        <Stat label="Sections" value={c.sections} icon={Layers} hint={`${c.grades} classes`} />
        <Stat label="Subjects" value={c.subjects} icon={BookOpen} />
      </div>
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Students by class</CardTitle>
            <CardDescription>Active enrollments, {data.academicYear?.name ?? 'no current academic year'}</CardDescription>
          </CardHeader>
          <CardContent>
            {data.enrollmentByGrade.some((g) => g.students > 0) ? <EnrollmentChart data={data.enrollmentByGrade} /> : <Empty>No enrollments yet.</Empty>}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Recent admissions</CardTitle></CardHeader>
          <CardContent className="px-2">
            {data.recentAdmissions.length === 0 ? <Empty>No admissions yet.</Empty> : (
              <Table>
                <TBody>
                  {data.recentAdmissions.map((s) => (
                    <Tr key={s.id}>
                      <Td><Link className="font-medium hover:underline" href={`/students/${s.id}`}>{fullName(s)}</Link><div className="text-xs text-muted-foreground">{s.admissionNumber}</div></Td>
                      <Td className="text-right text-muted-foreground">{formatDate(s.admissionDate)}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const me = useSession();
  const { t } = useT();
  const teach = me.teaching;
  // Office staff who handle fees but do not teach (e.g. the accountant) start at the fee desk.
  const feeDesk = me.user.userType === 'STAFF' && can(me, 'fees:read', 'ALL') && !(teach && (teach.isClassTeacher || teach.isSubjectTeacher || teach.isHeadOfDepartment));
  return (
    <>
      <PageHeader hero title={t('dash.welcome', { name: me.user.fullName.split(' ')[0] })} description={me.school.name} />
      {can(me, 'dashboard:read') ? <><ManagementOverview /><ManagementPortalSummary /></> : feeDesk ? <FeeDeskDashboard /> : me.staffId && me.teaching ? <TeacherDashboard /> : me.user.userType !== 'STAFF' ? <StudentDashboard /> : (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">Your modules will appear here as they are enabled for your role.</CardContent></Card>
      )}
    </>
  );
}
