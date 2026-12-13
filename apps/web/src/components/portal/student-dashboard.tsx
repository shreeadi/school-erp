'use client';

import { AlertTriangle, Clock } from 'lucide-react';
import Link from 'next/link';
import { PercentBars, PercentLine } from '@/components/portal/charts';
import { useStudentFocus } from '@/components/portal/child-picker';
import { NoticesCard, type Notice } from '@/components/portal/notices';
import { useT } from '@/components/shell/i18n';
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
  const { t } = useT();
  const { data, error, loading } = useApi<Dashboard>(focus.studentId ? `/portal/students/${focus.studentId}/dashboard` : null);
  if (!focus.ready || loading) return <Loading label={t('common.loading')} />;
  if (focus.isParent && focus.children.length === 0) return <Empty>{t('dash.notEnrolledAny')}</Empty>;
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
                <div><div className="font-medium">{fullName(c)}</div><div className="text-sm text-muted-foreground">{c.section?.label ?? t('common.notEnrolled')} · {c.admissionNumber}</div></div>
                <div className="text-right text-xs text-muted-foreground"><div>{t('dash.childAttendance', { value: pct(c.attendancePercent) })}</div><div>{t('dash.childHomework', { count: c.pendingHomework })}</div></div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {focus.picker && <div className="flex items-center gap-2 text-sm text-muted-foreground">{focus.picker}</div>}

      <Card>
        <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 p-5 text-sm">
          <div><div className="text-lg font-semibold">{fullName(data.student)}</div><div className="text-muted-foreground">{data.student.admissionNumber}</div></div>
          {data.enrollment && <div><div className="text-muted-foreground">{t('dash.class')}</div><div className="font-medium">{data.enrollment.section.label} · {t('dash.roll', { number: data.enrollment.rollNumber ?? '—' })}</div></div>}
          {data.enrollment && <div><div className="text-muted-foreground">{t('dash.academicYear')}</div><div className="font-medium">{data.enrollment.academicYear}</div></div>}
          {data.enrollment?.classTeacher && <div><div className="text-muted-foreground">{t('dash.classTeacher')}</div><div className="font-medium">{data.enrollment.classTeacher.fullName}</div></div>}
          <Link className="ml-auto text-primary hover:underline" href={`/students/${data.student.id}`}>{t('dash.fullProfile')}</Link>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={t('dash.attendanceYear')} value={pct(a?.percent)} tone={shortage ? 'danger' : undefined} hint={a ? `${t('dash.attendanceHint', { attended: a.present + a.late, total: a.total - a.excused })}${shortage ? ` · ${t('dash.belowThreshold', { threshold: a.shortageThreshold })}` : ''}` : undefined} />
        <StatTile label={t('dash.homeworkToDo')} value={data.homework?.length ?? 0} hint={data.homework?.some((h) => h.overdue) ? t('dash.someOverdue') : t('dash.dueSoon')} tone={data.homework?.some((h) => h.overdue) ? 'danger' : undefined} />
        <StatTile label={t('dash.nextExam')} value={data.upcomingExams?.[0] ? formatDate(data.upcomingExams[0].date) : '—'} hint={data.upcomingExams?.[0] ? `${data.upcomingExams[0].exam.name}: ${data.upcomingExams[0].subject.name}` : t('dash.nothingScheduled')} />
        <StatTile label={t('dash.overallResult')} value={pct(data.results?.overallPercent)} hint={t('dash.weighted')} />
      </div>

      {data.fees && (data.fees.duePaise > 0 ? (
        <div role={data.fees.overduePaise > 0 ? 'alert' : undefined} className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border p-3 text-sm ${data.fees.overduePaise > 0 ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-border bg-card'}`}>
          <span><span className="font-medium">{t('dash.feesDue', { amount: formatPaise(data.fees.duePaise) })}</span>
            {data.fees.nextDue && <> · {data.fees.nextDue.title}, {t(data.fees.nextDue.overdue ? 'dash.wasDue' : 'dash.due', { date: formatDate(data.fees.nextDue.dueDate) })}</>}
            {data.fees.overduePaise > 0 && <> · {t('dash.overdueAmount', { amount: formatPaise(data.fees.overduePaise) })}</>}</span>
          <Link className="ml-auto font-medium text-primary hover:underline" href="/fees">{t('dash.viewAndPay')}</Link>
        </div>
      ) : (
        <div className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground">{t('dash.noFees')} <Link className="text-primary hover:underline" href="/fees">{t('dash.receipts')}</Link></div>
      ))}

      {shortage && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t('dash.shortage', { percent: a!.percent, threshold: a!.shortageThreshold })}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{t('dash.subjectPerformance')}</CardTitle><CardDescription>{t('dash.subjectPerformanceHint')}</CardDescription></CardHeader>
          <CardContent>
            {data.results?.performance.length ? <PercentBars label={t('dash.subjectPerformance')} data={data.results.performance.map((p) => ({ name: p.subject, value: p.percent }))} reference={data.results.overallPercent ?? undefined} /> : <Empty>{t('dash.resultsLater')}</Empty>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('dash.todayClasses')}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {!data.todayClasses?.length ? <Empty>{t('dash.noClasses')}</Empty> : data.todayClasses.map((c, i) => (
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
          <CardHeader className="flex-row items-center justify-between"><CardTitle>{t('dash.pendingHomework')}</CardTitle><Link href="/homework" className="text-xs text-primary hover:underline">{t('dash.allHomework')}</Link></CardHeader>
          <CardContent className="px-2">
            {!data.homework?.length ? <Empty>{t('dash.caughtUp')}</Empty> : (
              <Table><TBody>{data.homework.map((h) => (
                <Tr key={h.id}>
                  <Td><Link href={`/homework/${h.id}`} className="font-medium hover:underline">{h.title}</Link><div className="text-xs text-muted-foreground">{h.subject}</div></Td>
                  <Td className="text-right text-xs">{h.returned ? <StatusBadge status="RETURNED" label={t('dash.redo')} /> : h.overdue ? <Badge tone="danger">{t('dash.overdue')}</Badge> : <span className="inline-flex items-center gap-1 text-muted-foreground"><Clock className="h-3 w-3" />{formatDateTime(h.dueAt)}</span>}</Td>
                </Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>{t('dash.upcomingExams')}</CardTitle><Link href="/exams" className="text-xs text-primary hover:underline">{t('dash.examSchedule')}</Link></CardHeader>
          <CardContent className="px-2">
            {!data.upcomingExams?.length ? <Empty>{t('dash.noExams')}</Empty> : (
              <Table><TBody>{data.upcomingExams.map((p) => (
                <Tr key={p.id}><Td><div className="font-medium">{p.subject.name}</div><div className="text-xs text-muted-foreground">{p.exam.name} · {t('dash.marks', { count: p.maxMarks })}</div></Td><Td className="text-right text-xs text-muted-foreground">{formatDate(p.date)}, {p.startTime}</Td></Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
      </div>

      {data.results?.latest && (
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div><CardTitle>{t('dash.recentResult', { exam: data.results.latest.exam.name })}</CardTitle><CardDescription>{t('dash.total', { value: pct(data.results.latest.total.percent) })}{data.results.latest.total.grade ? ` · ${t('dash.grade', { grade: data.results.latest.total.grade.label })}` : ''}</CardDescription></div>
            <Link href="/results" className="text-xs text-primary hover:underline">{t('dash.reportCard')}</Link>
          </CardHeader>
          <CardContent className="grid gap-6 px-2 lg:grid-cols-2">
            <Table>
              <THead><Tr><Th>{t('dash.colSubject')}</Th><Th className="text-right">{t('dash.colMarks')}</Th><Th className="text-right">{t('dash.colGrade')}</Th><Th className="text-right">{t('dash.colClassAvg')}</Th></Tr></THead>
              <TBody>{data.results.latest.subjects.map((s) => (
                <Tr key={s.subject}><Td>{s.subject}</Td><Td className="text-right tabular-nums">{s.isAbsent ? t('dash.absent') : s.marks === null ? '—' : `${s.marks} / ${s.maxMarks}`}</Td><Td className="text-right">{s.grade ?? '—'}</Td><Td className="text-right tabular-nums text-muted-foreground">{pct(s.classAveragePercent)}</Td></Tr>
              ))}</TBody>
            </Table>
            {data.results.trend.length > 1 && <div className="px-3"><div className="mb-2 text-sm font-medium">{t('dash.trend')}</div><PercentLine label={t('dash.trend')} data={data.results.trend.map((t) => ({ name: t.exam, value: t.percent }))} /></div>}
          </CardContent>
        </Card>
      )}

      {data.remarks.length > 0 && (
        <Card>
          <CardHeader><CardTitle>{t('dash.remarks')}</CardTitle></CardHeader>
          <CardContent className="space-y-3">{data.remarks.map((r) => (
            <div key={r.id} className="text-sm"><Badge tone={r.category === 'ACHIEVEMENT' ? 'success' : 'muted'}>{titleCase(r.category)}</Badge> <span>{r.text}</span><div className="mt-0.5 text-xs text-muted-foreground">{r.staff.user.fullName} · {formatDate(r.createdAt)}</div></div>
          ))}</CardContent>
        </Card>
      )}

      <NoticesCard announcements={data.announcements} events={data.events} />
    </div>
  );
}
