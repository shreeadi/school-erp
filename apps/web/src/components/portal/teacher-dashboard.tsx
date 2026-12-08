'use client';

import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { NoticesCard, type Notice } from '@/components/portal/notices';
import { StatTile } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatDate, fullName, pct } from '@/lib/utils';

interface TeacherDash {
  date: string;
  profile: { employeeCode: string; designation: string; qualifications: string | null; department: { name: string } | null };
  classes: { sectionId: string; label: string; strength: number; isClassTeacher: boolean; subjects: { id: string; name: string }[] }[];
  todayClasses: { period: { name: string; startTime: string; endTime: string }; subject: { name: string }; section: { id: string; name: string; grade: { name: string } }; room: string | null }[];
  attendanceToday: { sectionId: string; label: string; strength: number; marked: boolean; percent: number | null; absent: number }[];
  attendanceShortage: { threshold: number; students: { id: string; firstName: string; lastName: string | null; percent: number }[] };
  toGrade: { id: string; title: string; subject: string; section: string; pending: number }[];
  upcomingPapers: { id: string; date: string; startTime: string; subject: { name: string }; grade: { name: string }; exam: { name: string } }[];
  marksDue: { examId: string; exam: string; paperId: string; sectionId: string; section: string; subject: string; entered: number; strength: number }[];
  pendingLeave: number;
  announcements: Notice[]; events: Notice[];
}

export function TeacherDashboard() {
  const { data, error, loading } = useApi<TeacherDash>('/portal/teacher/dashboard');
  if (loading) return <Loading />;
  if (error || !data) return <ErrorNote message={error?.message} />;
  const unmarked = data.attendanceToday.filter((a) => !a.marked);
  const toGrade = data.toGrade.reduce((n, h) => n + h.pending, 0);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Classes today" value={data.todayClasses.length} hint={data.todayClasses[0] ? `First at ${data.todayClasses[0].period.startTime}` : 'No classes today'} />
        <StatTile label="Attendance to mark" value={unmarked.length} tone={unmarked.length ? 'danger' : 'success'} hint={unmarked.length ? unmarked.map((u) => u.label).join(', ') : 'All marked for today'} />
        <StatTile label="Submissions to grade" value={toGrade} hint={`${data.toGrade.length} homework`} />
        <StatTile label="Marks to enter" value={data.marksDue.length} hint={data.pendingLeave ? `${data.pendingLeave} leave application(s) to review` : 'Exam papers already written'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>My classes</CardTitle><CardDescription>{data.profile.designation} · {data.profile.employeeCode}{data.profile.department ? ` · ${data.profile.department.name}` : ''}</CardDescription></CardHeader>
          <CardContent className="px-2">
            {data.classes.length === 0 ? <Empty>No classes assigned this year.</Empty> : (
              <Table>
                <THead><Tr><Th>Class</Th><Th>Subjects</Th><Th className="text-right">Students</Th></Tr></THead>
                <TBody>{data.classes.map((c) => (
                  <Tr key={c.sectionId}>
                    <Td><span className="font-medium">{c.label}</span> {c.isClassTeacher && <Badge className="ml-1">Class teacher</Badge>}</Td>
                    <Td className="text-muted-foreground">{c.subjects.map((s) => s.name).join(', ') || '—'}</Td>
                    <Td className="text-right tabular-nums">{c.strength}</Td>
                  </Tr>
                ))}</TBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Today</CardTitle><Link href="/timetable" className="text-xs text-primary hover:underline">Week</Link></CardHeader>
          <CardContent className="space-y-2">
            {data.todayClasses.length === 0 ? <Empty>No classes today.</Empty> : data.todayClasses.map((c, i) => (
              <div key={i} className="flex items-center gap-3 text-sm">
                <span className="w-12 shrink-0 tabular-nums text-muted-foreground">{c.period.startTime}</span>
                <span className="font-medium">{c.section.grade.name} {c.section.name}</span>
                <span className="ml-auto text-muted-foreground">{c.subject.name}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Attendance today</CardTitle><Link href="/attendance" className="text-xs text-primary hover:underline">Mark attendance</Link></CardHeader>
          <CardContent className="space-y-2">
            {data.attendanceToday.length === 0 ? <Empty>You are not a class teacher this year.</Empty> : data.attendanceToday.map((a) => (
              <div key={a.sectionId} className="flex items-center justify-between text-sm">
                <span className="font-medium">{a.label}</span>
                {a.marked ? <span className="inline-flex items-center gap-1 text-success"><CheckCircle2 className="h-4 w-4" />{pct(a.percent)} present · {a.absent} absent</span>
                  : <Link href={`/attendance?sectionId=${a.sectionId}`} className="text-destructive hover:underline">Not marked yet</Link>}
              </div>
            ))}
            {data.attendanceShortage.students.length > 0 && (
              <div className="mt-3 rounded-md border border-border p-3">
                <div className="mb-1 flex items-center gap-1.5 text-sm font-medium"><AlertTriangle className="h-4 w-4 text-destructive" />Below {data.attendanceShortage.threshold}% attendance</div>
                <div className="flex flex-wrap gap-2">{data.attendanceShortage.students.map((s) => <Link key={s.id} href={`/students/${s.id}`}><Badge tone="danger">{fullName(s)} · {s.percent}%</Badge></Link>)}</div>
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>Waiting for evaluation</CardTitle><Link href="/homework?mine=true" className="text-xs text-primary hover:underline">Homework</Link></CardHeader>
          <CardContent className="px-2">
            {data.toGrade.length === 0 ? <Empty>Nothing to grade.</Empty> : (
              <Table><TBody>{data.toGrade.map((h) => (
                <Tr key={h.id}><Td><Link href={`/homework/${h.id}`} className="font-medium hover:underline">{h.title}</Link><div className="text-xs text-muted-foreground">{h.section} · {h.subject}</div></Td><Td className="text-right"><Badge>{h.pending} to grade</Badge></Td></Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Marks to enter</CardTitle></CardHeader>
          <CardContent className="px-2">
            {data.marksDue.length === 0 ? <Empty>All marks are in.</Empty> : (
              <Table><TBody>{data.marksDue.map((m) => (
                <Tr key={`${m.paperId}-${m.sectionId}`}><Td><Link href={`/exams/${m.examId}/marks?paperId=${m.paperId}&sectionId=${m.sectionId}`} className="font-medium hover:underline">{m.section} · {m.subject}</Link><div className="text-xs text-muted-foreground">{m.exam}</div></Td><Td className="text-right tabular-nums text-muted-foreground">{m.entered} / {m.strength}</Td></Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Upcoming exams in my subjects</CardTitle></CardHeader>
          <CardContent className="px-2">
            {data.upcomingPapers.length === 0 ? <Empty>No exams coming up.</Empty> : (
              <Table><TBody>{data.upcomingPapers.map((p) => (
                <Tr key={p.id}><Td><div className="font-medium">{p.grade.name} · {p.subject.name}</div><div className="text-xs text-muted-foreground">{p.exam.name}</div></Td><Td className="text-right text-xs text-muted-foreground">{formatDate(p.date)}, {p.startTime}</Td></Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
      </div>

      <NoticesCard announcements={data.announcements} events={data.events} />
    </div>
  );
}
