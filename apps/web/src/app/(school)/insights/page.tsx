'use client';

import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AnswerText } from '@/components/ai/answer';
import { StatTile } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Select } from '@/components/ui/input';
import { Table, Td, Th, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { pct } from '@/lib/utils';

interface SectionRef { id: string; name: string; students: number; isClassTeacher: boolean }
interface Flag { code: string; detail: string }
interface StudentRow {
  studentId: string; name: string; rollNumber: number | null; level: 'HIGH' | 'MEDIUM' | 'LOW'; flags: Flag[];
  attendance: { recentPercent: number | null; yearPercent: number | null };
  exams: { name: string; percent: number | null }[];
  homework: { due: number; submitted: number };
}
interface Insights {
  section: { name: string; grade: string; academicYear: string };
  rules: { attendanceShortagePercent: number; lowMarksPercent: number; declineDrop: number; homeworkMinRate: number };
  summary: { className: string; students: number; averageAttendance: number | null; latestExam: { name: string; averagePercent: number | null } | null; homeworkCompletion: number | null; flagged: { high: number; medium: number } };
  highlights: string[];
  students: StudentRow[];
}

const LEVEL: Record<StudentRow['level'], { label: string; tone: 'danger' | 'default' | 'muted' }> = {
  HIGH: { label: 'Talk first', tone: 'danger' }, MEDIUM: { label: 'Keep an eye', tone: 'default' }, LOW: { label: 'On track', tone: 'muted' },
};

export default function InsightsPage() {
  const sections = useApi<SectionRef[]>('/ai/insights/sections');
  const [sectionId, setSectionId] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [summary, setSummary] = useState<{ text: string | null; reason: string | null } | null>(null);
  const [writing, setWriting] = useState(false);
  const data = useApi<Insights>(sectionId ? `/ai/insights/sections/${sectionId}` : null);

  useEffect(() => {
    if (!sectionId && sections.data?.length) setSectionId((sections.data.find((s) => s.isClassTeacher) ?? sections.data[0]).id);
  }, [sections.data, sectionId]);
  useEffect(() => { setSummary(null); }, [sectionId]);

  async function write() {
    setWriting(true);
    try {
      const r = await api<{ available: boolean; summary: string | null; reason: string | null }>(`/ai/insights/sections/${sectionId}/summary`, { method: 'POST' });
      setSummary({ text: r.summary, reason: r.available ? null : r.reason });
    } catch (e) {
      setSummary({ text: null, reason: (e as Error).message });
    } finally {
      setWriting(false);
    }
  }

  const d = data.data;
  const rows = d ? (showAll ? d.students : d.students.filter((s) => s.level !== 'LOW')) : [];
  return (
    <div className="space-y-6">
      <PageHeader title="Class insights" description="Students who may need your attention, from attendance, marks and homework. Every flag says why."
        actions={sections.data && sections.data.length > 1 && (
          <Field label="Class">
            <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
              {sections.data.map((s) => <option key={s.id} value={s.id}>{s.name}{s.isClassTeacher ? ' (my class)' : ''}</option>)}
            </Select>
          </Field>
        )} />
      <ErrorNote message={sections.error?.message ?? data.error?.message} />
      {sections.data?.length === 0 && <Card><Empty>You are not assigned to any class this year.</Empty></Card>}
      {data.loading && !d && <Loading />}
      {d && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile label="Need attention first" value={d.summary.flagged.high} tone={d.summary.flagged.high ? 'danger' : undefined} hint={`${d.summary.flagged.medium} more with one concern`} />
            <StatTile label="Class attendance" value={pct(d.summary.averageAttendance)} hint={`School mark ${d.rules.attendanceShortagePercent}%`} tone={d.summary.averageAttendance !== null && d.summary.averageAttendance < d.rules.attendanceShortagePercent ? 'danger' : undefined} />
            <StatTile label={d.summary.latestExam ? `Average, ${d.summary.latestExam.name}` : 'Latest exam'} value={pct(d.summary.latestExam?.averagePercent ?? null)} />
            <StatTile label="Homework handed in" value={pct(d.summary.homeworkCompletion)} />
          </div>

          <Card>
            <CardHeader className="flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>{d.summary.className} at a glance</CardTitle>
                <CardDescription>Worked out from the class&apos;s records. Names stay in the school: the written summary sends the model numbers only.</CardDescription>
              </div>
              <Button size="sm" variant="outline" onClick={write} disabled={writing}>
                {writing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}Write a summary
              </Button>
            </CardHeader>
            <CardContent className="space-y-3">
              <ul className="list-disc space-y-1 pl-5 text-sm">{d.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
              {summary?.text && <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-4"><div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-indigo-700"><Sparkles className="size-3.5" />AI summary</div><AnswerText text={summary.text} /></div>}
              {summary?.reason && <p className="text-sm text-muted-foreground">No written summary: {summary.reason}.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>{showAll ? 'All students' : 'Students to look at'}</CardTitle>
                <CardDescription>
                  Flags: attendance below {d.rules.attendanceShortagePercent}%, under {d.rules.lowMarksPercent}% overall or below a pass mark, a drop of {d.rules.declineDrop}+ points, or under {d.rules.homeworkMinRate}% of homework handed in.
                </CardDescription>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show flagged only' : `Show all ${d.students.length}`}</Button>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {!rows.length ? <Empty>No student is flagged. Nice work.</Empty> : (
                <Table>
                  <thead><Tr><Th>Roll</Th><Th>Student</Th><Th></Th><Th>Why</Th><Th className="text-right">Attendance</Th><Th className="text-right">Exams</Th><Th className="text-right">Homework</Th></Tr></thead>
                  <tbody>
                    {rows.map((s) => (
                      <Tr key={s.studentId}>
                        <Td className="tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</Td>
                        <Td className="font-medium">{s.name}</Td>
                        <Td><Badge className="whitespace-nowrap" tone={LEVEL[s.level].tone}>{LEVEL[s.level].label}</Badge></Td>
                        <Td className="max-w-md text-sm">{s.flags.length ? <ul className="space-y-0.5">{s.flags.map((f) => <li key={f.code}>{f.detail}</li>)}</ul> : <span className="text-muted-foreground">—</span>}</Td>
                        <Td className="text-right tabular-nums">{pct(s.attendance.yearPercent)}</Td>
                        <Td className="whitespace-nowrap text-right tabular-nums">{s.exams.length ? s.exams.map((e) => pct(e.percent)).join(' → ') : '—'}</Td>
                        <Td className="text-right tabular-nums">{s.homework.due ? `${s.homework.submitted}/${s.homework.due}` : '—'}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
