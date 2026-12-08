'use client';

import { AlertTriangle, Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PercentBars, PercentLine } from '@/components/portal/charts';
import { useStudentFocus } from '@/components/portal/child-picker';
import { StatTile, StatusBadge } from '@/components/portal/bits';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi, useQueryParam } from '@/lib/api';
import { cn, formatDate, fullName, pct, todayIso } from '@/lib/utils';

type Status = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
const STATUSES: { v: Status; short: string }[] = [{ v: 'PRESENT', short: 'P' }, { v: 'ABSENT', short: 'A' }, { v: 'LATE', short: 'L' }, { v: 'EXCUSED', short: 'E' }];
interface Tally { present: number; absent: number; late: number; excused: number; total: number; percent: number | null }
interface RollCall { sectionId: string; section: string; periodId: string | null; period: string | null; subject: { name: string } | null; strength: number; marked: boolean; summary: Tally | null }
interface Roll { section: { id: string; label: string }; date: string; marked: boolean; editable: boolean; notEditableReason: string | null; students: { id: string; firstName: string; lastName: string | null; rollNumber: number | null; status: Status | null; leaveReason: string | null }[] }

function RollSheet({ sectionId, periodId, date, onSaved }: { sectionId: string; periodId: string | null; date: string; onSaved: () => void }) {
  const roll = useApi<Roll>(`/attendance/roll?sectionId=${sectionId}&date=${date}${periodId ? `&periodId=${periodId}` : ''}`);
  const [marks, setMarks] = useState<Record<string, Status>>({});
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  useEffect(() => {
    if (!roll.data) return;
    setMarks(Object.fromEntries(roll.data.students.map((s) => [s.id, s.status ?? (s.leaveReason ? 'EXCUSED' : 'PRESENT')])));
    setMsg({});
  }, [roll.data]);
  if (roll.loading) return <Loading />;
  if (!roll.data) return <ErrorNote message={roll.error?.message} />;
  const r = roll.data;
  const counts = STATUSES.map((s) => ({ ...s, n: Object.values(marks).filter((m) => m === s.v).length }));
  const save = async () => {
    setMsg({});
    try {
      const out = await api<Tally>('/attendance/roll', { method: 'PUT', json: { sectionId, date, periodId: periodId ?? undefined, entries: Object.entries(marks).map(([studentId, status]) => ({ studentId, status })) } });
      setMsg({ ok: `Saved. ${out.percent}% present.` });
      await roll.reload();
      onSaved();
    } catch (e) { setMsg({ err: (e as Error).message }); }
  };
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div><CardTitle>{r.section.label}</CardTitle><CardDescription>{formatDate(r.date)} · {r.marked ? 'Marked, you can correct it' : 'Not marked yet'}</CardDescription></div>
        <div className="flex flex-wrap gap-1.5">{counts.map((c) => <Badge key={c.v} tone="muted">{c.short}: {c.n}</Badge>)}</div>
      </CardHeader>
      <CardContent className="space-y-3 px-2">
        {!r.editable && <div className="px-3"><ErrorNote message={r.notEditableReason ?? 'You can view this roll but not change it.'} /></div>}
        <Table>
          <THead><Tr><Th className="w-14">Roll</Th><Th>Student</Th><Th className="text-right">Status</Th></Tr></THead>
          <TBody>{r.students.map((s) => (
            <Tr key={s.id}>
              <Td className="tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</Td>
              <Td><div className="font-medium">{fullName(s)}</div>{s.leaveReason && <div className="text-xs text-muted-foreground">On approved leave: {s.leaveReason}</div>}</Td>
              <Td className="text-right">
                <div className="inline-flex overflow-hidden rounded-md border border-border" role="radiogroup" aria-label={`Attendance for ${fullName(s)}`}>
                  {STATUSES.map((st) => (
                    <button key={st.v} type="button" role="radio" aria-checked={marks[s.id] === st.v} disabled={!r.editable} title={st.v.toLowerCase()}
                      onClick={() => setMarks({ ...marks, [s.id]: st.v })}
                      className={cn('h-8 w-9 text-xs font-medium disabled:cursor-not-allowed', marks[s.id] === st.v ? (st.v === 'PRESENT' ? 'bg-success text-white' : st.v === 'ABSENT' ? 'bg-destructive text-white' : 'bg-primary text-white') : 'bg-card hover:bg-muted')}>
                      {st.short}
                    </button>
                  ))}
                </div>
              </Td>
            </Tr>
          ))}</TBody>
        </Table>
        {r.editable && (
          <div className="flex flex-wrap items-center gap-3 px-3">
            <Button variant="outline" onClick={() => setMarks(Object.fromEntries(r.students.map((s) => [s.id, s.leaveReason ? 'EXCUSED' : 'PRESENT'])))}>Mark all present</Button>
            <Button onClick={save}><Check className="h-4 w-4" />{r.marked ? 'Save corrections' : 'Save attendance'}</Button>
            {msg.ok && <span className="text-sm text-success">{msg.ok}</span>}
          </div>
        )}
        {msg.err && <div className="px-3"><ErrorNote message={msg.err} /></div>}
      </CardContent>
    </Card>
  );
}

interface Report { section: { label: string }; month: string; workingDaysMarked: number; shortageThreshold: number; overall: Tally; days: ({ date: string } & Tally)[]; students: ({ student: { id: string; firstName: string; lastName: string | null; rollNumber: number | null }; shortage: boolean } & Tally)[] }

function SectionReport({ sectionId }: { sectionId: string }) {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { data, loading, error } = useApi<Report>(`/attendance/sections/${sectionId}/report?month=${month}`);
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div><CardTitle>Monthly report{data ? `: ${data.section.label}` : ''}</CardTitle><CardDescription>{data ? `${data.workingDaysMarked} days marked · class average ${pct(data.overall.percent)}` : ''}</CardDescription></div>
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-auto" aria-label="Month" />
      </CardHeader>
      <CardContent className="px-2">
        {loading ? <Loading /> : !data ? <ErrorNote message={error?.message} /> : (
          <>
            {data.days.length > 1 && <div className="px-3 pb-4"><PercentLine label="Daily attendance" data={data.days.map((d) => ({ name: d.date.slice(8), value: d.percent }))} reference={data.shortageThreshold} /></div>}
            <Table>
              <THead><Tr><Th>Roll</Th><Th>Student</Th><Th className="text-right">Present</Th><Th className="text-right">Absent</Th><Th className="text-right">Late</Th><Th className="text-right">%</Th></Tr></THead>
              <TBody>{data.students.map((s) => (
                <Tr key={s.student.id}>
                  <Td className="tabular-nums text-muted-foreground">{s.student.rollNumber}</Td>
                  <Td className="font-medium">{fullName(s.student)} {s.shortage && <Badge tone="danger" className="ml-1">Below {data.shortageThreshold}%</Badge>}</Td>
                  <Td className="text-right tabular-nums">{s.present}</Td><Td className="text-right tabular-nums">{s.absent}</Td><Td className="text-right tabular-nums">{s.late}</Td>
                  <Td className={cn('text-right tabular-nums font-medium', s.shortage && 'text-destructive')}>{pct(s.percent)}</Td>
                </Tr>
              ))}</TBody>
            </Table>
          </>
        )}
      </CardContent>
    </Card>
  );
}

interface Overview { date: string; overall: Tally; sectionsMarked: number; sections: ({ sectionId: string; section: string; classTeacher: string | null; strength: number; marked: boolean } & Tally)[]; trend: { date: string; percent: number | null }[] }

function StaffAttendance() {
  const me = useSession();
  const schoolWide = can(me, 'attendance:read', 'ALL');
  const [date, setDate] = useState(todayIso());
  const initial = useQueryParam('sectionId');
  const [active, setActive] = useState<{ sectionId: string; periodId: string | null } | null>(null);
  useEffect(() => { if (initial) setActive({ sectionId: initial, periodId: null }); }, [initial]);
  const mine = useApi<{ mode: string; workingDay: boolean; rollCalls: RollCall[] }>(me.staffId && can(me, 'attendance:mark') ? `/attendance/my-classes?date=${date}` : null);
  const overview = useApi<Overview>(schoolWide ? `/attendance/overview?date=${date}` : null);
  const reportSection = active?.sectionId ?? mine.data?.rollCalls[0]?.sectionId;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} className="w-auto" aria-label="Date" />
        {mine.data && !mine.data.workingDay && <Badge tone="muted">Not a working day</Badge>}
      </div>
      {schoolWide && overview.data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatTile label={`Present on ${formatDate(overview.data.date)}`} value={pct(overview.data.overall.percent)} hint={`${overview.data.overall.absent} absent, ${overview.data.overall.late} late`} />
            <StatTile label="Sections marked" value={`${overview.data.sectionsMarked} / ${overview.data.sections.length}`} />
            <StatTile label="Last 30 days" value={pct(overview.data.trend.length ? Math.round(overview.data.trend.reduce((n, t) => n + (t.percent ?? 0), 0) / overview.data.trend.length * 10) / 10 : null)} hint="Average daily attendance" />
          </div>
          {overview.data.trend.length > 1 && <Card><CardHeader><CardTitle>School attendance, last 30 days</CardTitle></CardHeader><CardContent><PercentLine label="Daily school attendance" data={overview.data.trend.map((t) => ({ name: formatDate(t.date).slice(0, 6), value: t.percent }))} /></CardContent></Card>}
        </>
      )}
      {mine.data && mine.data.rollCalls.length > 0 && (
        <Card>
          <CardHeader><CardTitle>My roll calls</CardTitle><CardDescription>{mine.data.mode === 'PERIOD' ? 'Period-wise attendance from your timetable' : 'Daily attendance for the classes you lead'}</CardDescription></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {mine.data.rollCalls.map((r) => (
              <button key={`${r.sectionId}-${r.periodId}`} type="button" onClick={() => setActive({ sectionId: r.sectionId, periodId: r.periodId })}
                className={cn('rounded-md border px-3 py-2 text-left text-sm hover:bg-muted', active?.sectionId === r.sectionId && active.periodId === r.periodId ? 'border-primary ring-2 ring-primary/30' : 'border-border')}>
                <div className="font-medium">{r.section}{r.period ? ` · ${r.period}` : ''}</div>
                <div className="text-xs text-muted-foreground">{r.marked ? `Marked · ${pct(r.summary?.percent)} present` : `Not marked · ${r.strength} students`}</div>
              </button>
            ))}
          </CardContent>
        </Card>
      )}
      {active && <RollSheet key={`${active.sectionId}-${active.periodId}-${date}`} sectionId={active.sectionId} periodId={active.periodId} date={date} onSaved={() => { void mine.reload(); void overview.reload(); }} />}
      {schoolWide && overview.data && (
        <Card>
          <CardHeader><CardTitle>By section</CardTitle><CardDescription>Select a section to view or correct its roll</CardDescription></CardHeader>
          <CardContent className="px-2">
            <Table>
              <THead><Tr><Th>Section</Th><Th>Class teacher</Th><Th className="text-right">Strength</Th><Th className="text-right">Present</Th><Th className="text-right">Absent</Th></Tr></THead>
              <TBody>{overview.data.sections.map((s) => (
                <Tr key={s.sectionId} className="cursor-pointer" onClick={() => setActive({ sectionId: s.sectionId, periodId: null })}>
                  <Td className="font-medium">{s.section}</Td><Td className="text-muted-foreground">{s.classTeacher ?? '—'}</Td><Td className="text-right tabular-nums">{s.strength}</Td>
                  <Td className="text-right tabular-nums">{s.marked ? pct(s.percent) : <Badge tone="muted">Not marked</Badge>}</Td><Td className="text-right tabular-nums">{s.marked ? s.absent : '—'}</Td>
                </Tr>
              ))}</TBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {reportSection && <SectionReport key={reportSection} sectionId={reportSection} />}
      {!schoolWide && mine.data?.rollCalls.length === 0 && <Empty>You have no roll calls to take. Class teachers take the daily roll call.</Empty>}
    </div>
  );
}

interface StudentAttendance { from: string; to: string; overall: Tally; monthly: ({ month: string } & Tally)[]; subjectWise: ({ subject: { name: string } } & Tally)[]; history: { date: string; status: Status; remark: string | null; period: string | null }[]; shortage: boolean; shortageThreshold: number }

function FamilyAttendance() {
  const focus = useStudentFocus();
  const { data, loading, error } = useApi<StudentAttendance>(focus.studentId ? `/attendance/students/${focus.studentId}` : null);
  const absences = useMemo(() => data?.history.filter((h) => h.status !== 'PRESENT') ?? [], [data]);
  return (
    <>
      {focus.picker && <div className="mb-4">{focus.picker}</div>}
      {loading || !focus.studentId ? <Loading /> : !data ? <ErrorNote message={error?.message} /> : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Attendance this year" value={pct(data.overall.percent)} tone={data.shortage ? 'danger' : undefined} hint={`School requires ${data.shortageThreshold}%`} />
            <StatTile label="Days present" value={data.overall.present} hint={`${data.overall.late} late arrivals`} />
            <StatTile label="Days absent" value={data.overall.absent} />
            <StatTile label="On approved leave" value={data.overall.excused} />
          </div>
          {data.shortage && <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Attendance is below the required {data.shortageThreshold}%. Please speak to the class teacher.</div>}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>By month</CardTitle><CardDescription>Dashed line: the school&apos;s minimum</CardDescription></CardHeader>
              <CardContent>{data.monthly.length ? <PercentBars label="Attendance by month" data={data.monthly.map((m) => ({ name: new Date(`${m.month}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' }), value: m.percent }))} reference={data.shortageThreshold} /> : <Empty>No attendance recorded yet.</Empty>}</CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>Absences and late arrivals</CardTitle></CardHeader>
              <CardContent className="px-2">
                {absences.length === 0 ? <Empty>No absences. Well done!</Empty> : (
                  <Table><TBody>{absences.map((h, i) => <Tr key={i}><Td>{formatDate(h.date)}{h.period ? ` · ${h.period}` : ''}</Td><Td className="text-right"><StatusBadge status={h.status} label={h.status === 'EXCUSED' ? 'On leave' : undefined} /></Td></Tr>)}</TBody></Table>
                )}
              </CardContent>
            </Card>
          </div>
          {data.subjectWise.length > 0 && (
            <Card><CardHeader><CardTitle>Subject-wise</CardTitle></CardHeader><CardContent><PercentBars label="Attendance by subject" data={data.subjectWise.map((s) => ({ name: s.subject.name, value: s.percent }))} /></CardContent></Card>
          )}
        </div>
      )}
    </>
  );
}

export default function AttendancePage() {
  const me = useSession();
  return (
    <>
      <PageHeader title="Attendance" description={me.user.userType === 'STAFF' ? 'Mark daily attendance, correct recent days and follow attendance shortages' : 'Daily attendance, monthly summary and absence history'} />
      {me.user.userType === 'STAFF' ? <StaffAttendance /> : <FamilyAttendance />}
    </>
  );
}
