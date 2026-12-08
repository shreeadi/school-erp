'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { use, useState } from 'react';
import { FileLink, FileUploader, StatusBadge, Textarea, type FileRef } from '@/components/portal/bits';
import { useSession } from '@/components/shell/session';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { formatDate, formatDateTime, fullName } from '@/lib/utils';

interface Submission { id: string; text: string | null; status: string; submittedAt: string; marks: string | null; feedback: string | null; gradedAt: string | null; gradedBy: { user: { fullName: string } } | null; attachments: FileRef[] }
interface Detail {
  id: string; title: string; instructions: string; assignedOn: string; dueAt: string; maxMarks: number | null; allowSubmissions: boolean; allowLate: boolean;
  subject: { name: string }; section: { name: string; grade: { name: string } }; createdBy: { user: { fullName: string } }; attachments: FileRef[];
  canEdit: boolean; canGrade: boolean; canSubmit: boolean;
  students: { id: string; firstName: string; lastName: string | null; rollNumber: number | null; submission: Submission | null }[];
}

function SubmitForm({ hw, current, onDone }: { hw: Detail; current: Submission | null; onDone: () => void }) {
  const [text, setText] = useState(current?.text ?? '');
  const [files, setFiles] = useState<FileRef[]>([]);
  const [error, setError] = useState<string>();
  const late = new Date(hw.dueAt) < new Date();
  if (late && !hw.allowLate) return <ErrorNote message="The due date has passed and this homework no longer takes submissions." />;
  const submit = async () => {
    setError(undefined);
    try { await api(`/homework/${hw.id}/submission`, { method: 'PUT', json: { text: text || undefined, fileIds: files.map((f) => f.id) } }); setFiles([]); onDone(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="space-y-3">
      {late && <p className="text-sm text-destructive">The due date has passed. Your work will be marked late.</p>}
      <Textarea placeholder="Type your answer, or attach your work below" value={text} onChange={(e) => setText(e.target.value)} />
      <FileUploader files={files} onChange={setFiles} />
      {error && <ErrorNote message={error} />}
      <Button onClick={submit}>{current ? 'Resubmit' : 'Submit'}</Button>
    </div>
  );
}

function GradeRow({ hw, s, onDone }: { hw: Detail; s: Detail['students'][number]; onDone: () => void }) {
  const sub = s.submission;
  const [marks, setMarks] = useState(sub?.marks !== null && sub?.marks !== undefined ? String(Number(sub.marks)) : '');
  const [feedback, setFeedback] = useState(sub?.feedback ?? '');
  const [error, setError] = useState<string>();
  const send = async (status: 'GRADED' | 'RETURNED') => {
    setError(undefined);
    try { await api(`/homework/submissions/${sub!.id}`, { method: 'PATCH', json: { status, marks: status === 'GRADED' && hw.maxMarks ? Number(marks) : undefined, feedback: feedback || undefined } }); onDone(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <Tr>
      <Td className="tabular-nums text-muted-foreground">{s.rollNumber ?? '—'}</Td>
      <Td>
        <div className="font-medium">{fullName(s)}</div>
        {sub && <div className="mt-1 space-y-1 text-xs text-muted-foreground">{sub.text && <p className="line-clamp-2">{sub.text}</p>}<div className="flex flex-wrap gap-1">{sub.attachments.map((f) => <FileLink key={f.id} file={f} />)}</div><div>Submitted {formatDateTime(sub.submittedAt)}</div></div>}
      </Td>
      <Td>{sub ? <StatusBadge status={sub.status} /> : <span className="text-xs text-muted-foreground">Not submitted</span>}</Td>
      <Td className="min-w-64">
        {sub && hw.canGrade && (
          <div className="space-y-1.5">
            <div className="flex gap-2">
              {hw.maxMarks && <Input aria-label="Marks" type="number" step="0.5" min={0} max={hw.maxMarks} value={marks} onChange={(e) => setMarks(e.target.value)} className="w-20" />}
              <Input aria-label="Feedback" placeholder="Feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
            </div>
            <div className="flex gap-2"><Button size="sm" onClick={() => send('GRADED')}>{sub.status === 'GRADED' ? 'Update' : 'Grade'}</Button><Button size="sm" variant="outline" onClick={() => send('RETURNED')}>Return for rework</Button></div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
        )}
      </Td>
    </Tr>
  );
}

export default function HomeworkDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const me = useSession();
  const { data: hw, error, loading, reload } = useApi<Detail>(`/homework/${id}`);
  if (loading) return <Loading />;
  if (error || !hw) return <ErrorNote message={error?.status === 404 ? 'This homework is not available to you.' : error?.message} />;
  const isStaff = me.user.userType === 'STAFF';
  const submitted = hw.students.filter((s) => s.submission).length;

  return (
    <>
      <Link href="/homework" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Homework</Link>
      <PageHeader title={hw.title} description={`${hw.subject.name} · ${hw.section.grade.name} ${hw.section.name} · set by ${hw.createdBy.user.fullName}`} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Instructions</CardTitle><CardDescription>Assigned {formatDate(hw.assignedOn)} · due {formatDateTime(hw.dueAt)}{hw.maxMarks ? ` · ${hw.maxMarks} marks` : ''}</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <p className="whitespace-pre-wrap text-sm">{hw.instructions}</p>
            {hw.attachments.length > 0 && <div className="flex flex-wrap gap-2">{hw.attachments.map((f) => <FileLink key={f.id} file={f} />)}</div>}
          </CardContent>
        </Card>
        {!isStaff && hw.students.map((s) => (
          <Card key={s.id}>
            <CardHeader><CardTitle>{me.user.userType === 'GUARDIAN' ? `${fullName(s)}'s work` : 'Your work'}</CardTitle>{s.submission && <CardDescription>Submitted {formatDateTime(s.submission.submittedAt)}</CardDescription>}</CardHeader>
            <CardContent className="space-y-3 text-sm">
              {s.submission ? (
                <>
                  <StatusBadge status={s.submission.status} label={s.submission.status === 'GRADED' && s.submission.marks !== null ? `Graded: ${Number(s.submission.marks)}${hw.maxMarks ? ` / ${hw.maxMarks}` : ''}` : s.submission.status === 'RETURNED' ? 'Returned for rework' : undefined} />
                  {s.submission.text && <p className="whitespace-pre-wrap">{s.submission.text}</p>}
                  <div className="flex flex-wrap gap-2">{s.submission.attachments.map((f) => <FileLink key={f.id} file={f} />)}</div>
                  {s.submission.feedback && <div className="rounded-md bg-muted p-3"><div className="text-xs font-medium text-muted-foreground">Feedback from {s.submission.gradedBy?.user.fullName}</div><p>{s.submission.feedback}</p></div>}
                </>
              ) : <p className="text-muted-foreground">{hw.allowSubmissions ? 'Not submitted yet.' : 'Hand this in in your notebook.'}</p>}
              {hw.canSubmit && hw.allowSubmissions && s.submission?.status !== 'GRADED' && <SubmitForm hw={hw} current={s.submission} onDone={reload} />}
            </CardContent>
          </Card>
        ))}
        {isStaff && (
          <Card><CardContent className="p-5"><div className="text-sm text-muted-foreground">Submitted</div><div className="text-2xl font-semibold tabular-nums">{submitted} / {hw.students.length}</div><div className="mt-1 text-xs text-muted-foreground">{hw.students.filter((s) => s.submission?.status === 'GRADED').length} graded</div></CardContent></Card>
        )}
      </div>
      {isStaff && (
        <Card className="mt-6">
          <CardHeader><CardTitle>Submissions</CardTitle></CardHeader>
          <CardContent className="px-2">
            {hw.students.length === 0 ? <Empty>No students.</Empty> : (
              <Table><THead><Tr><Th>Roll</Th><Th>Student</Th><Th>Status</Th><Th>{hw.canGrade ? 'Evaluate' : ''}</Th></Tr></THead>
                <TBody>{hw.students.map((s) => <GradeRow key={s.id} hw={hw} s={s} onDone={reload} />)}</TBody></Table>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}
