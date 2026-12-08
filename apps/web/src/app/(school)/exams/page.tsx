'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useStudentFocus } from '@/components/portal/child-picker';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi, useQueryParam } from '@/lib/api';
import { formatDate } from '@/lib/utils';

interface Paper { id: string; date: string; startTime: string; durationMins: number; maxMarks: number; passingMarks: number | null; grade: { id: string; name: string }; subject: { id: string; name: string } }
interface Exam { id: string; name: string; startDate: string; endDate: string; schedulePublished: boolean; resultsPublishedAt: string | null; category: { name: string; weightage: string }; papers: Paper[] }
interface Section { id: string; name: string; grade: { id: string; name: string } }
interface Progress { complete: number; total: number; rows: { paperId: string; sectionId: string; section: string; subject: string; teacher: string | null; entered: number; strength: number; complete: boolean }[] }

function NewExam({ onDone }: { onDone: () => void }) {
  const cats = useApi<{ items: { id: string; name: string; weightage: string }[] }>('/grading/exam-categories');
  const [f, setF] = useState({ name: '', examCategoryId: '', startDate: '', endDate: '' });
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try { await api('/exams', { method: 'POST', json: { ...f, examCategoryId: f.examCategoryId || cats.data?.items[0]?.id } }); onDone(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <Card><CardHeader><CardTitle>New examination</CardTitle></CardHeader><CardContent>
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-4">
        <Field label="Name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Pre-Board Examination" /></Field>
        <Field label="Category"><Select value={f.examCategoryId} onChange={(e) => setF({ ...f, examCategoryId: e.target.value })}>{cats.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name} ({Number(c.weightage)}%)</option>)}</Select></Field>
        <Field label="From"><Input type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></Field>
        <Field label="To"><Input type="date" required value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
        {error && <div className="md:col-span-4"><ErrorNote message={error} /></div>}
        <div className="flex gap-2 md:col-span-4"><Button type="submit">Create as draft</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
      </form>
    </CardContent></Card>
  );
}

function AddPaper({ exam, onDone }: { exam: Exam; onDone: () => void }) {
  const grades = useApi<{ id: string; name: string }[]>('/academics/grades');
  const [gradeId, setGradeId] = useState('');
  const curriculum = useApi<{ subject: { id: string; name: string; type: string } }[]>(gradeId ? `/academics/curriculum?gradeId=${gradeId}` : null);
  const [p, setP] = useState({ subjectId: '', date: exam.startDate.slice(0, 10), startTime: '09:30', durationMins: '180', maxMarks: '80', passingMarks: '' });
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      await api(`/exams/${exam.id}/papers`, { method: 'PUT', json: { papers: [{ gradeId, subjectId: p.subjectId, date: p.date, startTime: p.startTime, durationMins: Number(p.durationMins), maxMarks: Number(p.maxMarks), passingMarks: p.passingMarks ? Number(p.passingMarks) : undefined }] } });
      onDone();
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-7">
      <Select aria-label="Class" required value={gradeId} onChange={(e) => setGradeId(e.target.value)}><option value="">Class…</option>{grades.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
      <Select aria-label="Subject" required value={p.subjectId} onChange={(e) => setP({ ...p, subjectId: e.target.value })}><option value="">Subject…</option>{curriculum.data?.map((c) => <option key={c.subject.id} value={c.subject.id}>{c.subject.name}</option>)}</Select>
      <Input aria-label="Date" type="date" required value={p.date} min={exam.startDate.slice(0, 10)} max={exam.endDate.slice(0, 10)} onChange={(e) => setP({ ...p, date: e.target.value })} />
      <Input aria-label="Start time" type="time" required value={p.startTime} onChange={(e) => setP({ ...p, startTime: e.target.value })} />
      <Input aria-label="Duration in minutes" type="number" min={5} value={p.durationMins} onChange={(e) => setP({ ...p, durationMins: e.target.value })} />
      <Input aria-label="Maximum marks" type="number" min={1} value={p.maxMarks} onChange={(e) => setP({ ...p, maxMarks: e.target.value })} />
      <Button type="submit">Add paper</Button>
      {error && <div className="md:col-span-7"><ErrorNote message={error} /></div>}
    </form>
  );
}

function ExamAdmin({ exam, onChange }: { exam: Exam; onChange: () => void }) {
  const me = useSession();
  const progress = useApi<Progress>(`/exams/${exam.id}/progress`);
  const [error, setError] = useState<string>();
  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); onChange(); await progress.reload(); } catch (e) { setError((e as Error).message); } };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {can(me, 'exams:manage', 'ALL') && <Button variant="outline" onClick={() => act(() => api(`/exams/${exam.id}`, { method: 'PATCH', json: { schedulePublished: !exam.schedulePublished } }))}>{exam.schedulePublished ? 'Hide schedule from families' : 'Publish schedule'}</Button>}
        {can(me, 'exams:publish', 'ALL') && (exam.resultsPublishedAt
          ? <Button variant="outline" onClick={() => act(() => api(`/exams/${exam.id}/unpublish`, { method: 'POST' }))}>Withdraw results</Button>
          : <Button onClick={() => act(() => api(`/exams/${exam.id}/publish`, { method: 'POST', json: { force: progress.data ? progress.data.complete < progress.data.total : false } }))}>Approve and publish results</Button>)}
        {progress.data && <span className="text-sm text-muted-foreground">Marks entry: {progress.data.complete} of {progress.data.total} class-subject sheets complete</span>}
      </div>
      {error && <ErrorNote message={error} />}
      {can(me, 'exams:manage', 'ALL') && !exam.resultsPublishedAt && <AddPaper exam={exam} onDone={onChange} />}
      {progress.data && progress.data.rows.some((r) => !r.complete) && (
        <details className="rounded-md border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Sheets still being filled ({progress.data.rows.filter((r) => !r.complete).length})</summary>
          <Table><TBody>{progress.data.rows.filter((r) => !r.complete).map((r) => (
            <Tr key={`${r.paperId}-${r.sectionId}`}><Td>{r.section} · {r.subject}</Td><Td className="text-muted-foreground">{r.teacher ?? 'No teacher'}</Td><Td className="text-right tabular-nums">{r.entered} / {r.strength}</Td></Tr>
          ))}</TBody></Table>
        </details>
      )}
    </div>
  );
}

export default function ExamsPage() {
  const me = useSession();
  const focus = useStudentFocus();
  const isStaff = me.user.userType === 'STAFF';
  const path = isStaff ? '/exams' : focus.studentId ? `/exams?studentId=${focus.studentId}` : null;
  const { data, loading, error, reload } = useApi<Exam[]>(path);
  const sections = useApi<Section[]>(isStaff && me.teaching?.isSubjectTeacher ? '/academics/sections' : null);
  const wanted = useQueryParam('exam');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (!data?.length || open) return;
    const upcoming = data.find((e) => new Date(e.endDate) >= new Date(new Date().toISOString().slice(0, 10)));
    setOpen(wanted && data.some((e) => e.id === wanted) ? wanted : (upcoming ?? data[data.length - 1]).id);
  }, [data, wanted, open]);
  const exam = data?.find((e) => e.id === open);
  // Papers the teacher can enter marks for: their subject, in a section of that class.
  const mySheets = useMemo(() => {
    if (!exam || !me.teaching || !sections.data) return new Map<string, { sectionId: string; label: string }[]>();
    const gradeOf = new Map(sections.data.map((s) => [s.id, s.grade.id]));
    const out = new Map<string, { sectionId: string; label: string }[]>();
    for (const p of exam.papers) {
      const list = me.teaching.subjects.filter((t) => t.subjectId === p.subject.id && gradeOf.get(t.sectionId) === p.grade.id).map((t) => ({ sectionId: t.sectionId, label: t.label }));
      if (list.length) out.set(p.id, list);
    }
    return out;
  }, [exam, me.teaching, sections.data]);
  const schoolWide = can(me, 'exams:read', 'ALL');
  const papers = exam ? (isStaff && !schoolWide ? exam.papers.filter((p) => mySheets.has(p.id)) : exam.papers) : [];

  return (
    <>
      <PageHeader title={isStaff ? 'Examinations' : 'Exam schedule'} description={isStaff ? 'Schedules, marks entry and publishing results' : 'Date sheets for published examinations'}
        actions={<>{focus.picker}{can(me, 'exams:manage', 'ALL') && !creating && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New exam</Button>}</>} />
      {creating && <div className="mb-6"><NewExam onDone={() => { setCreating(false); void reload(); }} /></div>}
      {loading ? <Loading /> : error ? <ErrorNote message={error.message} /> : !data?.length ? <Card><Empty>No examinations yet.</Empty></Card> : (
        <div className="grid gap-6 lg:grid-cols-4">
          <div className="space-y-2">
            {data.map((e) => (
              <button key={e.id} type="button" onClick={() => setOpen(e.id)} className={`w-full rounded-md border p-3 text-left text-sm hover:bg-muted ${e.id === open ? 'border-primary ring-2 ring-primary/30' : 'border-border bg-card'}`}>
                <div className="font-medium">{e.name}</div>
                <div className="text-xs text-muted-foreground">{formatDate(e.startDate)} to {formatDate(e.endDate)}</div>
                <div className="mt-1.5">{e.resultsPublishedAt ? <Badge tone="success">Results out</Badge> : e.schedulePublished ? <Badge>Scheduled</Badge> : <Badge tone="muted">Draft</Badge>}</div>
              </button>
            ))}
          </div>
          {exam && (
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>{exam.name}</CardTitle>
                <CardDescription>{exam.category.name} · counts {Number(exam.category.weightage)}% towards the final result{exam.resultsPublishedAt ? ` · results published ${formatDate(exam.resultsPublishedAt)}` : ''}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 px-2">
                {schoolWide && <div className="px-3"><ExamAdmin exam={exam} onChange={reload} /></div>}
                {!isStaff && exam.resultsPublishedAt && <div className="px-3 text-sm"><Link className="text-primary hover:underline" href="/results">See results and report card</Link></div>}
                {papers.length === 0 ? <Empty>{isStaff && !schoolWide ? 'None of your subjects are in this exam.' : 'No papers scheduled yet.'}</Empty> : (
                  <Table>
                    <THead><Tr><Th>Date</Th>{(isStaff || new Set(papers.map((p) => p.grade.id)).size > 1) && <Th>Class</Th>}<Th>Subject</Th><Th>Time</Th><Th className="text-right">Marks</Th>{isStaff && <Th />}</Tr></THead>
                    <TBody>{[...papers].sort((a, b) => a.date.localeCompare(b.date) || a.grade.name.localeCompare(b.grade.name, undefined, { numeric: true })).map((p) => (
                      <Tr key={p.id}>
                        <Td className="whitespace-nowrap">{formatDate(p.date)}</Td>
                        {(isStaff || new Set(papers.map((x) => x.grade.id)).size > 1) && <Td>{p.grade.name}</Td>}
                        <Td className="font-medium">{p.subject.name}</Td>
                        <Td className="whitespace-nowrap text-muted-foreground">{p.startTime} · {p.durationMins} min</Td>
                        <Td className="text-right tabular-nums">{p.maxMarks}{p.passingMarks ? <span className="text-muted-foreground"> (pass {p.passingMarks})</span> : null}</Td>
                        {isStaff && <Td className="text-right">{(mySheets.get(p.id) ?? []).map((s) => <Link key={s.sectionId} className="ml-2 text-xs text-primary hover:underline" href={`/exams/${exam.id}/marks?paperId=${p.id}&sectionId=${s.sectionId}`}>Marks: {s.label}</Link>)}</Td>}
                      </Tr>
                    ))}</TBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
