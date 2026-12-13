'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useStudentFocus } from '@/components/portal/child-picker';
import { FileUploader, StatusBadge, Textarea, type FileRef } from '@/components/portal/bits';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, type Paged, useApi, useQueryParam } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export interface HomeworkRow {
  id: string; title: string; dueAt: string; maxMarks: number | null; allowSubmissions: boolean;
  subject: { id: string; name: string }; section: { id: string; name: string; grade: { name: string } }; createdBy: { user: { fullName: string } };
  attachments: FileRef[]; submissionCount?: number; toGrade?: number; classStrength?: number;
  submission?: { status: string; marks: string | null } | null;
}

function NewHomework({ onDone }: { onDone: () => void }) {
  const me = useSession();
  const options = me.teaching?.subjects ?? [];
  const [pair, setPair] = useState(options[0] ? `${options[0].sectionId}|${options[0].subjectId}` : '');
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [due, setDue] = useState(() => { const d = new Date(Date.now() + 2 * 86_400_000); return `${d.toISOString().slice(0, 10)}T18:00`; });
  const [maxMarks, setMaxMarks] = useState('10');
  const [files, setFiles] = useState<FileRef[]>([]);
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    const [sectionId, subjectId] = pair.split('|');
    try {
      await api('/homework', { method: 'POST', json: { sectionId, subjectId, title, instructions, dueAt: new Date(`${due}:00+05:30`).toISOString(), maxMarks: maxMarks ? Number(maxMarks) : undefined, fileIds: files.map((f) => f.id) } });
      onDone();
    } catch (err) { setError((err as Error).message); }
  };
  if (!options.length) return <ErrorNote message="You have no subject assignments this year, so you cannot set homework." />;
  return (
    <Card>
      <CardHeader><CardTitle>Set homework</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <Field label="Class and subject"><Select value={pair} onChange={(e) => setPair(e.target.value)}>{options.map((o) => <option key={`${o.sectionId}|${o.subjectId}`} value={`${o.sectionId}|${o.subjectId}`}>{o.label} · {o.subject}</option>)}</Select></Field>
          <Field label="Title"><Input required minLength={3} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Exercise 3.2, questions 1 to 10" /></Field>
          <div className="md:col-span-2"><Field label="Instructions"><Textarea required value={instructions} onChange={(e) => setInstructions(e.target.value)} /></Field></div>
          <Field label="Due"><Input type="datetime-local" required value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <Field label="Maximum marks" hint="Leave empty for feedback-only homework"><Input type="number" min={1} max={1000} value={maxMarks} onChange={(e) => setMaxMarks(e.target.value)} /></Field>
          <div className="md:col-span-2"><FileUploader files={files} onChange={setFiles} /></div>
          {error && <div className="md:col-span-2"><ErrorNote message={error} /></div>}
          <div className="flex gap-2 md:col-span-2"><Button type="submit">Publish to class</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

export default function HomeworkPage() {
  const me = useSession();
  const focus = useStudentFocus();
  const isStaff = me.user.userType === 'STAFF';
  const mineParam = useQueryParam('mine');
  const [when, setWhen] = useState<'upcoming' | 'past' | 'all'>('upcoming');
  const [creating, setCreating] = useState(false);
  const [mine, setMine] = useState(true);
  const effectiveMine = isStaff && (mineParam === 'true' || mine) && Boolean(me.teaching?.isSubjectTeacher);
  const q = new URLSearchParams({ when, pageSize: '50' });
  if (effectiveMine) q.set('mine', 'true');
  if (!isStaff && focus.studentId && focus.isParent) q.set('studentId', focus.studentId);
  const ready = isStaff || (focus.isStudent || Boolean(focus.studentId));
  const list = useApi<Paged<HomeworkRow>>(ready ? `/homework?${q}` : null);

  return (
    <>
      <PageHeader
        title="Homework"
        description={isStaff ? 'Set homework, track submissions and evaluate work' : 'Assignments, due dates, submissions and teacher feedback'}
        actions={<>
          {focus.picker}
          {can(me, 'homework:manage') && me.teaching?.isSubjectTeacher && !creating && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Set homework</Button>}
        </>}
      />
      {creating && <div className="mb-6"><NewHomework onDone={() => { setCreating(false); void list.reload(); }} /></div>}
      <div className="mb-4 flex flex-wrap gap-2">
        <Select aria-label="Which homework" value={when} onChange={(e) => setWhen(e.target.value as typeof when)} className="w-auto">
          <option value="upcoming">Due soon</option><option value="past">Past due</option><option value="all">All</option>
        </Select>
        {isStaff && me.teaching?.isSubjectTeacher && <Select aria-label="Whose homework" value={mine ? 'mine' : 'all'} onChange={(e) => setMine(e.target.value === 'mine')} className="w-auto"><option value="mine">Set by me</option><option value="all">All my classes</option></Select>}
      </div>
      <Card>
        {list.loading ? <Loading /> : list.error ? <ErrorNote message={list.error.message} /> : !list.data?.items.length ? <Empty>No homework here.</Empty> : (
          <Table>
            <THead><Tr><Th>Homework</Th><Th>Class</Th><Th>Due</Th><Th className="text-right">{isStaff ? 'Submissions' : 'Status'}</Th></Tr></THead>
            <TBody>{list.data.items.map((h) => (
              <Tr key={h.id}>
                <Td><Link href={`/homework/${h.id}`} className="font-medium hover:underline">{h.title}</Link><div className="text-xs text-muted-foreground">{h.subject.name} · {h.createdBy.user.fullName}</div></Td>
                <Td className="text-muted-foreground">{h.section.grade.name} {h.section.name}</Td>
                <Td className="text-muted-foreground">{formatDateTime(h.dueAt)}</Td>
                <Td className="text-right">{isStaff
                  ? <span className="tabular-nums">{h.submissionCount} / {h.classStrength}{h.toGrade ? <Badge className="ml-2">{h.toGrade} to grade</Badge> : null}</span>
                  : h.submission ? <StatusBadge status={h.submission.status} label={h.submission.status === 'GRADED' && h.submission.marks !== null ? `${Number(h.submission.marks)}${h.maxMarks ? ` / ${h.maxMarks}` : ''}` : undefined} />
                    : !h.allowSubmissions ? <Badge tone="muted">In notebook</Badge> : new Date(h.dueAt) < new Date() ? <Badge tone="danger">Not submitted</Badge> : <Badge tone="muted">To do</Badge>}
                </Td>
              </Tr>
            ))}</TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
