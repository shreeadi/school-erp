'use client';

import { AlertTriangle, TrendingDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PercentBars, PercentLine } from '@/components/portal/charts';
import { useStudentFocus } from '@/components/portal/child-picker';
import { StatTile } from '@/components/portal/bits';
import { useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatDate, fullName, pct } from '@/lib/utils';

type Grade = { label: string; gradePoint: number | null } | null;

interface SubjectResult {
  paperId: string; subject: { id: string; name: string; type: string }; maxMarks: number; marks: number | null; isAbsent: boolean; entered: boolean;
  remark: string | null; percent: number | null; grade: Grade; passed: boolean | null; classAveragePercent: number | null;
}
interface ExamResult {
  exam: { id: string; name: string; startDate: string; published: boolean; category: { name: string; weightage: number } };
  subjects: SubjectResult[]; total: { marks: number; maxMarks: number; percent: number | null; grade: Grade }; allPassed: boolean | null;
}
interface StudentResults {
  academicYear: { id: string; name: string } | null; section: { id: string; label: string } | null; publishedOnly?: boolean;
  exams: ExamResult[];
  reportCard: null | { subjects: { subject: { id: string; name: string }; parts: { examId: string; exam: string; percent: number; weight: number }[]; percent: number; grade: Grade }[]; overallPercent: number | null; overallGrade: Grade };
}

function FamilyResults() {
  const focus = useStudentFocus();
  const { data, loading, error } = useApi<StudentResults>(focus.studentId ? `/results/students/${focus.studentId}` : null);
  const [examId, setExamId] = useState('');
  useEffect(() => { if (data?.exams.length) setExamId(data.exams[data.exams.length - 1].exam.id); }, [data]);
  const exam = data?.exams.find((e) => e.exam.id === examId);
  return (
    <div className="space-y-6">
      <PageHeader title="Results" description={data?.section ? `${data.section.label} · ${data.academicYear?.name}` : 'Published exam results and report card'} actions={focus.picker} />
      {(loading || !focus.ready) && <Loading />}
      <ErrorNote message={error?.message} />
      {data && !data.exams.length && <Empty>No results have been published yet this year.</Empty>}
      {data && data.exams.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatTile label="Report card so far" value={pct(data.reportCard?.overallPercent)} hint={data.reportCard?.overallGrade ? `Grade ${data.reportCard.overallGrade.label}` : undefined} />
            <StatTile label={`Latest: ${data.exams[data.exams.length - 1].exam.name}`} value={pct(data.exams[data.exams.length - 1].total.percent)} hint={data.exams[data.exams.length - 1].total.grade ? `Grade ${data.exams[data.exams.length - 1].total.grade?.label}` : undefined} />
            <StatTile label="Exams published" value={data.exams.length} />
          </div>
          {data.exams.length > 1 && (
            <Card>
              <CardHeader><CardTitle>Overall percentage by exam</CardTitle></CardHeader>
              <CardContent><PercentLine data={data.exams.map((e) => ({ name: e.exam.name, value: e.total.percent }))} label="Overall percentage across exams" /></CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-4 space-y-0">
              <div><CardTitle>Marks by subject</CardTitle><CardDescription>Class average is shown for comparison, never classmates&apos; marks.</CardDescription></div>
              <Select aria-label="Exam" value={examId} onChange={(e) => setExamId(e.target.value)} className="w-auto">
                {data.exams.map((e) => <option key={e.exam.id} value={e.exam.id}>{e.exam.name}</option>)}
              </Select>
            </CardHeader>
            <CardContent>
              {exam && (
                <Table>
                  <THead><Tr><Th>Subject</Th><Th className="text-right">Marks</Th><Th className="text-right">%</Th><Th>Grade</Th><Th className="text-right">Class average</Th><Th>Result</Th></Tr></THead>
                  <TBody>
                    {exam.subjects.map((s) => (
                      <Tr key={s.paperId}>
                        <Td className="font-medium">{s.subject.name}{s.remark && <div className="text-xs font-normal text-muted-foreground">{s.remark}</div>}</Td>
                        <Td className="text-right tabular-nums">{s.isAbsent ? 'Absent' : s.marks === null ? '—' : `${s.marks} / ${s.maxMarks}`}</Td>
                        <Td className="text-right tabular-nums">{pct(s.percent)}</Td>
                        <Td>{s.grade?.label ?? '—'}</Td>
                        <Td className="text-right tabular-nums text-muted-foreground">{pct(s.classAveragePercent)}</Td>
                        <Td>{s.passed === null ? '—' : s.passed ? <Badge tone="success">Pass</Badge> : <Badge tone="danger">Below pass mark</Badge>}</Td>
                      </Tr>
                    ))}
                    <Tr className="font-semibold"><Td>Total</Td><Td className="text-right tabular-nums">{exam.total.marks} / {exam.total.maxMarks}</Td><Td className="text-right tabular-nums">{pct(exam.total.percent)}</Td><Td>{exam.total.grade?.label ?? '—'}</Td><Td /><Td /></Tr>
                  </TBody>
                </Table>
              )}
            </CardContent>
          </Card>
          {data.reportCard && (
            <Card>
              <CardHeader><CardTitle>Report card</CardTitle><CardDescription>Each subject weighted by exam type ({[...new Set(data.exams.map((e) => `${e.exam.category.name} ${e.exam.category.weightage}%`))].join(', ')})</CardDescription></CardHeader>
              <CardContent className="grid gap-6 lg:grid-cols-2">
                <PercentBars data={data.reportCard.subjects.map((s) => ({ name: s.subject.name, value: s.percent }))} label="Weighted percentage by subject" />
                <Table>
                  <THead><Tr><Th>Subject</Th>{data.exams.map((e) => <Th key={e.exam.id} className="text-right">{e.exam.name}</Th>)}<Th className="text-right">Weighted</Th><Th>Grade</Th></Tr></THead>
                  <TBody>
                    {data.reportCard.subjects.map((s) => (
                      <Tr key={s.subject.id}>
                        <Td className="font-medium">{s.subject.name}</Td>
                        {data.exams.map((e) => <Td key={e.exam.id} className="text-right tabular-nums text-muted-foreground">{pct(s.parts.find((p) => p.examId === e.exam.id)?.percent)}</Td>)}
                        <Td className="text-right tabular-nums font-medium">{pct(s.percent)}</Td>
                        <Td>{s.grade?.label ?? '—'}</Td>
                      </Tr>
                    ))}
                  </TBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

interface ExamLite { id: string; name: string; startDate: string; resultsPublishedAt: string | null }
interface ClassSummary {
  section: { id: string; label: string }; exam: { id: string; name: string; resultsPublishedAt: string | null }; previousExam: { id: string; name: string } | null;
  classAveragePercent: number | null;
  subjects: { subject: { id: string; name: string }; maxMarks: number; entered: number; strength: number; averagePercent: number | null; highest: number | null; lowest: number | null; passRate: number | null }[];
  students: { student: { id: string; firstName: string; lastName: string | null; rollNumber: number | null }; percent: number | null; grade: Grade; previousPercent: number | null; change: number | null; declining: boolean; subjects: Record<string, number | 'AB' | null> }[];
}

function ClassResults() {
  const me = useSession();
  const sections = useMemo(() => {
    const t = me.teaching;
    const m = new Map<string, string>();
    t?.classTeacherOf.forEach((s) => m.set(s.sectionId, s.label));
    t?.subjects.forEach((s) => m.set(s.sectionId, s.label));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  }, [me.teaching]);
  const all = useApi<{ id: string; name: string; grade: { name: string } }[]>(!sections.length ? '/academics/sections' : null);
  const options = sections.length ? sections : (all.data ?? []).map((s) => [s.id, `${s.grade.name} ${s.name}`] as [string, string]);
  const [sectionId, setSectionId] = useState('');
  const exams = useApi<ExamLite[]>('/exams');
  const [examId, setExamId] = useState('');
  useEffect(() => { if (!sectionId && options.length) setSectionId(options[0][0]); }, [options, sectionId]);
  useEffect(() => {
    if (examId || !exams.data?.length) return;
    const today = new Date().toISOString().slice(0, 10);
    const published = exams.data.filter((e) => e.resultsPublishedAt);
    const past = exams.data.filter((e) => e.startDate.slice(0, 10) <= today);
    setExamId((published[published.length - 1] ?? past[past.length - 1] ?? exams.data[0]).id);
  }, [exams.data, examId]);
  const { data, loading, error } = useApi<ClassSummary>(sectionId && examId ? `/results/sections/${sectionId}/exams/${examId}` : null);
  const declining = data?.students.filter((s) => s.declining) ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title="Class results" description="Subject averages, pass rates and students whose marks dropped" />
      <div className="flex flex-wrap gap-4">
        <Field label="Section"><Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="min-w-40">{options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select></Field>
        <Field label="Exam"><Select value={examId} onChange={(e) => setExamId(e.target.value)} className="min-w-48">{(exams.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}{e.resultsPublishedAt ? '' : ' (not published)'}</option>)}</Select></Field>
      </div>
      {loading && <Loading />}
      <ErrorNote message={error?.message} />
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatTile label="Class average" value={pct(data.classAveragePercent)} />
            <StatTile label="Marks entered" value={`${data.subjects.reduce((n, s) => n + s.entered, 0)} / ${data.subjects.reduce((n, s) => n + s.strength, 0)}`} hint={data.exam.resultsPublishedAt ? `Published ${formatDate(data.exam.resultsPublishedAt)}` : 'Results not yet published to families'} />
            <StatTile label={data.previousExam ? `Dropped 10+ points since ${data.previousExam.name}` : 'Dropped 10+ points'} value={declining.length} tone={declining.length ? 'danger' : undefined} />
          </div>
          {declining.length > 0 && (
            <Card className="border-destructive/30">
              <CardHeader><CardTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-destructive" aria-hidden />Needs attention</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {declining.map((s) => <Badge key={s.student.id} tone="danger"><TrendingDown className="mr-1 size-3" aria-hidden />{fullName(s.student)}: {pct(s.previousPercent)} → {pct(s.percent)}</Badge>)}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader><CardTitle>Average by subject</CardTitle></CardHeader>
            <CardContent className="grid gap-6 lg:grid-cols-2">
              <PercentBars data={data.subjects.map((s) => ({ name: s.subject.name, value: s.averagePercent }))} label="Class average percentage by subject" />
              <Table>
                <THead><Tr><Th>Subject</Th><Th className="text-right">Average</Th><Th className="text-right">Highest</Th><Th className="text-right">Lowest</Th><Th className="text-right">Pass rate</Th></Tr></THead>
                <TBody>{data.subjects.map((s) => (
                  <Tr key={s.subject.id}><Td className="font-medium">{s.subject.name}{s.entered < s.strength && <div className="text-xs font-normal text-muted-foreground">{s.entered} of {s.strength} entered</div>}</Td><Td className="text-right tabular-nums">{pct(s.averagePercent)}</Td><Td className="text-right tabular-nums">{s.highest ?? '—'}</Td><Td className="text-right tabular-nums">{s.lowest ?? '—'}</Td><Td className="text-right tabular-nums">{pct(s.passRate)}</Td></Tr>
                ))}</TBody>
              </Table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Students</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <THead><Tr><Th>Roll</Th><Th>Student</Th>{data.subjects.map((s) => <Th key={s.subject.id} className="text-right">{s.subject.name}</Th>)}<Th className="text-right">%</Th><Th>Grade</Th><Th className="text-right">Change</Th></Tr></THead>
                <TBody>{data.students.map((s) => (
                  <Tr key={s.student.id}>
                    <Td className="tabular-nums text-muted-foreground">{s.student.rollNumber ?? '—'}</Td>
                    <Td className="font-medium">{fullName(s.student)}</Td>
                    {data.subjects.map((sub) => <Td key={sub.subject.id} className="text-right tabular-nums">{s.subjects[sub.subject.id] ?? '—'}</Td>)}
                    <Td className="text-right tabular-nums font-medium">{pct(s.percent)}</Td>
                    <Td>{s.grade?.label ?? '—'}</Td>
                    <Td className={`text-right tabular-nums ${s.declining ? 'font-medium text-destructive' : 'text-muted-foreground'}`}>{s.change === null ? '—' : `${s.change > 0 ? '+' : ''}${s.change}`}{s.declining && <span className="sr-only"> (declining)</span>}</Td>
                  </Tr>
                ))}</TBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export default function ResultsPage() {
  const me = useSession();
  return me.user.userType === 'STAFF' ? <ClassResults /> : <FamilyResults />;
}
