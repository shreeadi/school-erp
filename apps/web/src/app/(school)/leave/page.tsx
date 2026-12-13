'use client';

import { Check, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge, Textarea } from '@/components/portal/bits';
import { useStudentFocus } from '@/components/portal/child-picker';
import { can, useSession } from '@/components/shell/session';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { formatDate, fullName, todayIso } from '@/lib/utils';

interface Leave {
  id: string; fromDate: string; toDate: string; days: number; reason: string; status: string; reviewNote: string | null; reviewedAt: string | null; createdAt: string;
  student: { id: string; firstName: string; lastName: string | null; admissionNumber: string }; section: { id: string; label: string } | null;
  requestedBy: { fullName: string }; reviewedBy: { fullName: string } | null; canReview: boolean; canCancel: boolean;
}

function ApplyForm({ studentId, onDone }: { studentId: string; onDone: () => void }) {
  const [fromDate, setFrom] = useState(todayIso());
  const [toDate, setTo] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try { await api('/student-leave', { method: 'POST', json: { studentId, fromDate, toDate, reason } }); onDone(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>Apply for leave</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <Field label="From"><Input type="date" required value={fromDate} onChange={(e) => { setFrom(e.target.value); if (e.target.value > toDate) setTo(e.target.value); }} /></Field>
          <Field label="To"><Input type="date" required min={fromDate} value={toDate} onChange={(e) => setTo(e.target.value)} /></Field>
          <div className="md:col-span-2"><Field label="Reason" hint="The class teacher sees this"><Textarea required minLength={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
          {error && <div className="md:col-span-2"><ErrorNote message={error} /></div>}
          <div className="flex gap-2 md:col-span-2"><Button type="submit">Send to class teacher</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

function Review({ leave, onDone }: { leave: Leave; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const decide = async (decision: 'APPROVED' | 'REJECTED') => {
    setError(undefined);
    try { await api(`/student-leave/${leave.id}/review`, { method: 'POST', json: { decision, note: note || undefined } }); onDone(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input aria-label="Note to parent" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="h-8 w-44" />
      <Button size="sm" onClick={() => decide('APPROVED')}><Check className="size-4" />Approve</Button>
      <Button size="sm" variant="outline" onClick={() => decide('REJECTED')}><X className="size-4" />Reject</Button>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

export default function LeavePage() {
  const me = useSession();
  const focus = useStudentFocus();
  const isStaff = me.user.userType === 'STAFF';
  const [status, setStatus] = useState(isStaff ? 'PENDING' : '');
  const [applying, setApplying] = useState(false);
  const path = isStaff ? `/student-leave${status ? `?status=${status}` : ''}` : focus.studentId ? `/student-leave?studentId=${focus.studentId}` : null;
  const { data, loading, error, reload } = useApi<Leave[]>(path);
  const cancel = async (id: string) => { await api(`/student-leave/${id}/cancel`, { method: 'POST' }); reload(); };
  const canApply = focus.isParent && can(me, 'student_leave:apply') && focus.studentId;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave"
        description={isStaff ? 'Leave applications from parents. Class teachers decide for their own class.' : 'Apply for leave and see what the class teacher decided'}
        actions={<div className="flex gap-2">{focus.picker}{canApply && !applying && <Button onClick={() => setApplying(true)}><Plus className="size-4" />Apply for leave</Button>}</div>}
      />
      {applying && focus.studentId && <ApplyForm studentId={focus.studentId} onDone={() => { setApplying(false); reload(); }} />}
      {isStaff && (
        <Field label="Show"><Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-48">
          <option value="PENDING">Waiting for a decision</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="">All</option>
        </Select></Field>
      )}
      {loading && <Loading />}
      <ErrorNote message={error?.message} />
      {data && !data.length && <Empty>{isStaff ? 'No applications here.' : 'No leave applications yet.'}</Empty>}
      {data && data.length > 0 && (
        <Card>
          <CardContent className="overflow-x-auto pt-6">
            <Table>
              <THead><Tr>{isStaff && <Th>Student</Th>}<Th>Dates</Th><Th>Reason</Th><Th>Status</Th><Th /></Tr></THead>
              <TBody>{data.map((l) => (
                <Tr key={l.id}>
                  {isStaff && <Td><div className="font-medium">{fullName(l.student)}</div><div className="text-xs text-muted-foreground">{l.section?.label} · by {l.requestedBy.fullName}</div></Td>}
                  <Td className="whitespace-nowrap">{formatDate(l.fromDate)}{l.days > 1 && <> to {formatDate(l.toDate)}</>}<div className="text-xs text-muted-foreground">{l.days} day{l.days > 1 ? 's' : ''}</div></Td>
                  <Td className="max-w-sm">{l.reason}{l.reviewNote && <div className="text-xs text-muted-foreground">Note: {l.reviewNote}</div>}</Td>
                  <Td><StatusBadge status={l.status} />{l.reviewedBy && <div className="text-xs text-muted-foreground">{l.reviewedBy.fullName}</div>}</Td>
                  <Td className="text-right">
                    {l.canReview && <Review leave={l} onDone={reload} />}
                    {l.canCancel && <Button size="sm" variant="ghost" onClick={() => cancel(l.id)}>Withdraw</Button>}
                  </Td>
                </Tr>
              ))}</TBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
