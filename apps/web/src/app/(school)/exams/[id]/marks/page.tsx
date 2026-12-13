'use client';

import { ArrowLeft, Lock } from 'lucide-react';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi, useQueryParam } from '@/lib/api';
import { formatDate, fullName } from '@/lib/utils';

interface Sheet {
  paper: { id: string; exam: { id: string; name: string }; subject: { name: string }; grade: { name: string }; maxMarks: number; passingMarks: number | null; date: string };
  locked: boolean; canEnter: boolean;
  students: { id: string; firstName: string; lastName: string | null; rollNumber: number | null; marks: number | null; isAbsent: boolean; entered: boolean }[];
}

export default function MarksEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const paperId = useQueryParam('paperId');
  const sectionId = useQueryParam('sectionId');
  const { data, loading, error, reload } = useApi<Sheet>(paperId && sectionId ? `/exams/${id}/papers/${paperId}/marks?sectionId=${sectionId}` : null);
  const [rows, setRows] = useState<Record<string, { marks: string; absent: boolean }>>({});
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  useEffect(() => {
    if (data) setRows(Object.fromEntries(data.students.map((s) => [s.id, { marks: s.marks === null ? '' : String(s.marks), absent: s.isAbsent }])));
  }, [data]);
  if (loading || !paperId) return <Loading />;
  if (error || !data) return <ErrorNote message={error?.message} />;
  const max = data.paper.maxMarks;
  const filled = Object.values(rows).filter((r) => r.absent || r.marks !== '');
  const invalid = Object.values(rows).some((r) => !r.absent && r.marks !== '' && (Number(r.marks) < 0 || Number(r.marks) > max));
  const save = async () => {
    setMsg({});
    const entries = Object.entries(rows).filter(([, r]) => r.absent || r.marks !== '').map(([studentId, r]) => ({ studentId, isAbsent: r.absent, marks: r.absent ? null : Number(r.marks) }));
    try { const out = await api<{ saved: number }>(`/exams/${id}/papers/${paperId}/marks`, { method: 'PUT', json: { sectionId, entries } }); setMsg({ ok: `Saved ${out.saved} entries.` }); await reload(); } catch (e) { setMsg({ err: (e as Error).message }); }
  };

  return (
    <>
      <Link href={`/exams?exam=${id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Examinations</Link>
      <PageHeader title={`${data.paper.subject.name} marks`} description={`${data.paper.exam.name} · ${data.paper.grade.name} · ${formatDate(data.paper.date)} · out of ${max}${data.paper.passingMarks ? `, pass ${data.paper.passingMarks}` : ''}`} />
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div><CardTitle>Marks sheet</CardTitle><CardDescription>{filled.length} of {data.students.length} entered</CardDescription></div>
          {data.locked && <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Lock className="h-4 w-4" />Results published. Marks are locked.</span>}
        </CardHeader>
        <CardContent className="space-y-3 px-2">
          <Table>
            <THead><Tr><Th className="w-14">Roll</Th><Th>Student</Th><Th className="w-32">Marks</Th><Th className="w-24">Absent</Th></Tr></THead>
            <TBody>{data.students.map((s) => {
              const r = rows[s.id] ?? { marks: '', absent: false };
              const bad = !r.absent && r.marks !== '' && (Number(r.marks) < 0 || Number(r.marks) > max);
              return (
                <Tr key={s.id}>
                  <Td className="tabular-nums text-muted-foreground">{s.rollNumber}</Td>
                  <Td className="font-medium">{fullName(s)}</Td>
                  <Td><Input aria-label={`Marks for ${fullName(s)}`} type="number" step="0.5" min={0} max={max} disabled={!data.canEnter || r.absent} value={r.absent ? '' : r.marks} onChange={(e) => setRows({ ...rows, [s.id]: { ...r, marks: e.target.value } })} className={bad ? 'border-destructive' : ''} /></Td>
                  <Td><input type="checkbox" aria-label={`${fullName(s)} absent`} disabled={!data.canEnter} checked={r.absent} onChange={(e) => setRows({ ...rows, [s.id]: { ...r, absent: e.target.checked } })} /></Td>
                </Tr>
              );
            })}</TBody>
          </Table>
          {data.canEnter && <div className="flex items-center gap-3 px-3"><Button onClick={save} disabled={invalid || filled.length === 0}>Save marks</Button>{invalid && <span className="text-sm text-destructive">Marks must be between 0 and {max}.</span>}{msg.ok && <span className="text-sm text-success">{msg.ok}</span>}</div>}
          {msg.err && <div className="px-3"><ErrorNote message={msg.err} /></div>}
        </CardContent>
      </Card>
    </>
  );
}
