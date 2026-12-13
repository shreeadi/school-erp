'use client';

import { AlertTriangle, Clock } from 'lucide-react';
import Link from 'next/link';
import { PercentBars, PercentLine } from '@/components/portal/charts';
import { useStudentFocus } from '@/components/portal/child-picker';
import { NoticesCard, type Notice } from '@/components/portal/notices';
import { StatTile, StatusBadge } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { formatDate, formatDateTime, fullName, pct, titleCase } from '@/lib/utils';

interface Dashboard {
  student: { id: string; firstName: string; lastName: string | null; admissionNumber: string; dateOfBirth: string; bloodGroup: string | null; guardians: { relationship: string; guardian: { fullName: string; phone: string } }[] };
  enrollment: { academicYear: string; section: { id: string; label: string }; rollNumber: number | null; classTeacher: { fullName: string; email: string } | null } | null;
  attendance: null | { percent: number | null; present: number; absent: number; late: number; excused: number; total: number; shortageThreshold: number; recent: { date: string; status: string }[]; monthly: { month: string; percent: number | null }[] };
  homework: null | { id: string; title: string; dueAt: string; subject: string; overdue: boolean; returned: boolean }[];
  upcomingExams: null | { id: string; date: string; startTime: string; durationMins: number; maxMarks: number; subject: { name: string }; exam: { name: string } }[];
  results: null | {
    latest: { exam: { name: string }; total: { percent: number | null; grade: { label: string } | null }; subjects: { subject: string; marks: number | null; maxMarks: number; percent: number | null; grade: string | null; isAbsent: boolean; classAveragePercent: number | null }[] } | null;
    trend: { exam: string; percent: number | null }[]; performance: { subject: string; percent: number; grade: string | null }[]; overallPercent: number | null;
  };
  todayClasses: null | { period: { name: string; startTime: string; endTime: string }; subject: { name: string }; staff: { user: { fullName: string } } | null; room: string | null }[];
  remarks: { id: string; category: string; text: string; createdAt: string; staff: { user: { fullName: string } } }[];
  announcements: Notice[]; events: Notice[];
  fees?: null | { duePaise: number; overduePaise: number; nextDue: null | { invoiceId: string; title: string; dueDate: string; balancePaise: number; overdue: boolean } };
}

export function StudentDashboard() {
  const focus = useStudentFocus();
  const { data, error, loading } = useApi<Dashboard>(focus.studentId ? `/portal/students/${focus.studentId}/dashboard` : null);
  if (!focus.ready || loading) return <Loading />;
  if (focus.isParent && focus.children.length === 0) return <Empty>No children are linked to your account yet. Please contact the school office.</Empty>;
  if (error || !data) return <ErrorNote message={error?.message} />;
  const a = data.attendance;
  const shortage = a && a.percent !== null && a.percent < a.shortageThreshold;

  return (
    <div className="space-y-6">
      {focus.isParent && (
        <div className="grid gap-3 sm:grid-cols-2">
          {focus.children.map((c) => (
            <Card key={c.id} className={c.id === focus.studentId ? 'ring-2 ring-primary/40' : ''}>
              <CardContent className="flex items-center justify-between gap-3 p-4">
                <div><div className="font-medium">{fullName(c)}</div><div className="text-sm text-muted-foreground">{c.section?.label ?? 'Not enrolled'} · {c.admissionNumber}</div></div>
                <div className="text-right text-xs text-muted-foreground"><div>Attendance {pct(c.attendancePercent)}</div><div>{c.pendingHomework} homework due</div></div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {focus.picker && <div className="flex items-center gap-2 text-sm text-muted-foreground">Showing {focus.picker}</div>}

      <Card>
        <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 p-5 text-sm">
          <div><div className="text-lg font-semibold">{fullName(data.student)}</div><div className="text-muted-foreground">{data.student.admissionNumber}</div></div>
          {data.enrollment && <div><div className="text-muted-foreground">Class</div><div className="font-medium">{data.enrollment.section.label} · Roll {data.enrollment.rollNumber ?? '—'}</div></div>}
          {data.enrollment && <div><div className="text-muted-foreground">Academic year</div><div className="font-medium">{data.enrollment.academicYear}</div></div>}
          {data.enrollment?.classTeacher && <div><div className="text-muted-foreground">Class teacher</div><div className="font-medium">{data.enrollment.classTeacher.fullName}</div></div>}
          <Link className="ml-auto text-primary hover:underline" href={`/students/${data.student.id}`}>Full profile</Link>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Attendance this year" value={pct(a?.percent)} tone={shortage ? 'danger' : undefined} hint={a ? `${a.present + a.late} of ${a.total - a.excused} days${shortage ? ` · below ${a.shortageThreshold}%` : ''}` : undefined} />
        <StatTile label="Homework to do" value={data.homework?.length ?? 0} hint={data.homework?.some((h) => h.overdue) ? 'Some are overdue' : 'Due soon'} tone={data.homework?.some((h) => h.overdue) ? 'danger' : undefined} />
        <StatTile label="Next exam" value={data.upcomingExams?.[0] ? formatDate(data.upcomingExams[0].date) : '—'} hint={data.upcomingExams?.[0] ? `${data.upcomingExams[0].exam.name}: ${data.upcomingExams[0].subject.name}` : 'Nothing scheduled'} />
        <StatTile label="Overall result" value={pct(data.results?.overallPercent)} hint="Weighted across published exams" />
      </div>

      {data.fees && (data.fees.duePaise > 0 ? (
        <div role={data.fees.overduePaise > 0 ? 'alert' : undefined} className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border p-3 text-sm ${data.fees.overduePaise > 0 ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-border bg-card'}`}>
          <span><span className="font-medium">Fees due: {formatPaise(data.fees.duePaise)}</span>
            {data.fees.nextDue && <> · {data.fees.nextDue.title}, {data.fees.nextDue.overdue ? 'was due' : 'due'} {formatDate(data.fees.nextDue.dueDate)}</>}
            {data.fees.overduePaise > 0 && <> · {formatPaise(data.fees.overduePaise)} overdue</>}</span>
          <Link className="ml-auto font-medium text-primary hover:underline" href="/fees">View and pay</Link>
        </div>
      ) : (
        <div className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground">No fees are due right now. <Link className="text-primary hover:underline" href="/fees">Receipts</Link></div>
      ))}

      {shortage && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Attendance is {a!.percent}%, below the school&apos;s {a!.shortageThreshold}% requirement.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Subject performance</CardTitle><CardDescription>Weighted by each exam&apos;s weightage. Dashed line: overall.</CardDescription></CardHeader>
          <CardContent>
            {data.results?.performance.length ? <PercentBars label="Percentage by subject" data={data.results.performance.map((p) => ({ name: p.subject, value: p.percent }))} reference={data.results.overallPercent ?? undefined} /> : <Empty>Results appear here once published.</Empty>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Today&apos;s classes</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {!data.todayClasses?.length ? <Empty>No classes today.</Empty> : data.todayClasses.map((c, i) => (
              <div key={i} className="flex items-center gap-3 text-sm">
                <span className="w-12 shrink-0 tabular-nums text-muted-foreground">{c.period.startTime}</span>
                <span className="font-medium">{c.subject.name}</span>
                <span className="ml-auto truncate text-xs text-muted-foreground">{c.staff?.user.fullName}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Pending homework</CardTitle><Link href="/homework" className="text-xs text-primary hover:underline">All homework</Link></CardHeader>
          <CardContent className="px-2">
            {!data.homework?.length ? <Empty>All caught up.</Empty> : (
              <Table><TBody>{data.homework.map((h) => (
                <Tr key={h.id}>
                  <Td><Link href={`/homework/${h.id}`} className="font-medium hover:underline">{h.title}</Link><div className="text-xs text-muted-foreground">{h.subject}</div></Td>
                  <Td className="text-right text-xs">{h.returned ? <StatusBadge status="RETURNED" label="Redo" /> : h.overdue ? <Badge tone="danger">Overdue</Badge> : <span className="inline-flex items-center gap-1 text-muted-foreground"><Clock className="h-3 w-3" />{formatDateTime(h.dueAt)}</span>}</Td>
                </Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Upcoming exams</CardTitle><Link href="/exams" className="text-xs text-primary hover:underline">Exam schedule</Link></CardHeader>
          <CardContent className="px-2">
            {!data.upcomingExams?.length ? <Empty>No exams in the next two months.</Empty> : (
              <Table><TBody>{data.upcomingExams.map((p) => (
                <Tr key={p.id}><Td><div className="font-medium">{p.subject.name}</div><div className="text-xs text-muted-foreground">{p.exam.name} · {p.maxMarks} marks</div></Td><Td className="text-right text-xs text-muted-foreground">{formatDate(p.date)}, {p.startTime}</Td></Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
      </div>

      {data.results?.latest && (
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div><CardTitle>Recent result: {data.results.latest.exam.name}</CardTitle><CardDescription>Total {pct(data.results.latest.total.percent)}{data.results.latest.total.grade ? ` · Grade ${data.results.latest.total.grade.label}` : ''}</CardDescription></div>
            <Link href="/results" className="text-xs text-primary hover:underline">Report card</Link>
          </CardHeader>
          <CardContent className="grid gap-6 px-2 lg:grid-cols-2">
            <Table>
              <THead><Tr><Th>Subject</Th><Th className="text-right">Marks</Th><Th className="text-right">Grade</Th><Th className="text-right">Class avg</Th></Tr></THead>
              <TBody>{data.results.latest.subjects.map((s) => (
                <Tr key={s.subject}><Td>{s.subject}</Td><Td className="text-right tabular-nums">{s.isAbsent ? 'Absent' : s.marks === null ? '—' : `${s.marks} / ${s.maxMarks}`}</Td><Td className="text-right">{s.grade ?? '—'}</Td><Td className="text-right tabular-nums text-muted-foreground">{pct(s.classAveragePercent)}</Td></Tr>
              ))}</TBody>
            </Table>
            {data.results.trend.length > 1 && <div className="px-3"><div className="mb-2 text-sm font-medium">Overall percentage by exam</div><PercentLine label="Overall percentage by exam" data={data.results.trend.map((t) => ({ name: t.exam, value: t.percent }))} /></div>}
          </CardContent>
        </Card>
      )}

      {data.remarks.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Teacher remarks</CardTitle></CardHeader>
          <CardContent className="space-y-3">{data.remarks.map((r) => (
            <div key={r.id} className="text-sm"><Badge tone={r.category === 'ACHIEVEMENT' ? 'success' : 'muted'}>{titleCase(r.category)}</Badge> <span>{r.text}</span><div className="mt-0.5 text-xs text-muted-foreground">{r.staff.user.fullName} · {formatDate(r.createdAt)}</div></div>
          ))}</CardContent>
        </Card>
      )}

      <NoticesCard announcements={data.announcements} events={data.events} />
    </div>
  );
}
