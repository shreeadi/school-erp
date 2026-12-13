'use client';

import { Check, Plus, Save, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { StatTile, StatusBadge, Textarea } from '@/components/portal/bits';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { cn, formatDate, todayIso } from '@/lib/utils';

export interface LeaveType { id: string; code: string; name: string; annualDays: string | number | null; isPaid: boolean; isActive: boolean }
interface Balance { leaveType: { id: string; code: string; name: string; isPaid: boolean }; annualDays: number | null; approved: number; pending: number; remaining: number | null; year: string }
interface StaffLeave {
  id: string; fromDate: string; toDate: string; halfDay: boolean; days: number; reason: string; status: string; reviewNote: string | null; createdAt: string;
  leaveType: { code: string; name: string; isPaid: boolean };
  staff: { id: string; employeeCode: string; designation: string; user: { fullName: string }; department: { name: string } | null };
  reviewedBy: { fullName: string } | null; canReview: boolean; canCancel: boolean;
}

const dates = (l: { fromDate: string; toDate: string; halfDay: boolean; days: number }) => (
  <>{formatDate(l.fromDate)}{l.fromDate !== l.toDate && <> to {formatDate(l.toDate)}</>}<div className="text-xs text-muted-foreground">{l.halfDay ? 'Half day' : `${l.days} day${l.days === 1 ? '' : 's'}`}</div></>
);

// ───────── My leave ─────────
export function MyLeave() {
  const balances = useApi<Balance[]>('/hr/leave/balance');
  const types = useApi<LeaveType[]>('/hr/leave-types');
  const mine = useApi<StaffLeave[]>('/hr/leave?mine=true');
  const [applying, setApplying] = useState(false);
  const reload = () => { balances.reload(); mine.reload(); };
  const cancel = async (id: string) => { await api(`/hr/leave/${id}/cancel`, { method: 'POST' }); reload(); };
  return (
    <div className="space-y-6">
      {balances.loading && <Loading />}
      <ErrorNote message={balances.error?.message} />
      {balances.data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {balances.data.map((b) => (
            <StatTile key={b.leaveType.id} label={b.leaveType.name} value={b.remaining === null ? 'No limit' : `${b.remaining} left`}
              hint={b.annualDays === null ? `${b.approved} taken this year` : `${b.approved} taken · ${b.pending} waiting · ${b.annualDays} a year`} />
          ))}
        </div>
      )}
      {!applying && <Button onClick={() => setApplying(true)}><Plus className="size-4" />Apply for leave</Button>}
      {applying && types.data && <ApplyLeave types={types.data.filter((t) => t.isActive)} onDone={() => { setApplying(false); reload(); }} />}
      <Card>
        <CardHeader><CardTitle>My applications</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {mine.data && !mine.data.length && <Empty>No leave applications yet.</Empty>}
          {mine.data && mine.data.length > 0 && (
            <Table>
              <THead><Tr><Th>Dates</Th><Th>Type</Th><Th>Reason</Th><Th>Status</Th><Th /></Tr></THead>
              <TBody>{mine.data.map((l) => (
                <Tr key={l.id}>
                  <Td className="whitespace-nowrap">{dates(l)}</Td>
                  <Td>{l.leaveType.name}{!l.leaveType.isPaid && <div className="text-xs text-muted-foreground">Unpaid</div>}</Td>
                  <Td className="max-w-sm">{l.reason}{l.reviewNote && <div className="text-xs text-muted-foreground">Note: {l.reviewNote}</div>}</Td>
                  <Td><StatusBadge status={l.status} />{l.reviewedBy && <div className="text-xs text-muted-foreground">{l.reviewedBy.fullName}</div>}</Td>
                  <Td className="text-right">{l.canCancel && <Button size="sm" variant="ghost" onClick={() => cancel(l.id)}>Withdraw</Button>}</Td>
                </Tr>
              ))}</TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ApplyLeave({ types, onDone }: { types: LeaveType[]; onDone: () => void }) {
  const [leaveTypeId, setType] = useState(types[0]?.id ?? '');
  const [fromDate, setFrom] = useState(todayIso());
  const [toDate, setTo] = useState(todayIso());
  const [halfDay, setHalf] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try { await api('/hr/leave', { method: 'POST', json: { leaveTypeId, fromDate, toDate: halfDay ? fromDate : toDate, halfDay, reason } }); onDone(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>Apply for leave</CardTitle><CardDescription>Only working days count against your allowance. HR decides.</CardDescription></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
          <Field label="Leave type"><Select value={leaveTypeId} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
          <Field label="From"><Input type="date" required value={fromDate} onChange={(e) => { setFrom(e.target.value); if (e.target.value > toDate) setTo(e.target.value); }} /></Field>
          <Field label="To"><Input type="date" required min={fromDate} value={halfDay ? fromDate : toDate} disabled={halfDay} onChange={(e) => setTo(e.target.value)} /></Field>
          <label className="flex items-center gap-2 text-sm md:col-span-3"><input type="checkbox" checked={halfDay} onChange={(e) => setHalf(e.target.checked)} />Half day</label>
          <div className="md:col-span-3"><Field label="Reason"><Textarea required minLength={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
          {error && <div className="md:col-span-3"><ErrorNote message={error} /></div>}
          <div className="flex gap-2 md:col-span-3"><Button type="submit">Send to HR</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

// ───────── Approvals ─────────
export function LeaveApprovals() {
  const [status, setStatus] = useState('PENDING');
  const { data, loading, error, reload } = useApi<StaffLeave[]>(`/hr/leave${status ? `?status=${status}` : ''}`);
  return (
    <div className="space-y-4">
      <Field label="Show"><Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-56">
        <option value="PENDING">Waiting for a decision</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="">All</option>
      </Select></Field>
      {loading && <Loading />}
      <ErrorNote message={error?.message} />
      {data && !data.length && <Empty>Nothing here.</Empty>}
      {data && data.length > 0 && (
        <Card><CardContent className="overflow-x-auto pt-6">
          <Table>
            <THead><Tr><Th>Staff member</Th><Th>Dates</Th><Th>Type</Th><Th>Reason</Th><Th>Status</Th><Th /></Tr></THead>
            <TBody>{data.map((l) => (
              <Tr key={l.id}>
                <Td><div className="font-medium">{l.staff.user.fullName}</div><div className="text-xs text-muted-foreground">{l.staff.designation}{l.staff.department ? ` · ${l.staff.department.name}` : ''}</div></Td>
                <Td className="whitespace-nowrap">{dates(l)}</Td>
                <Td>{l.leaveType.name}</Td>
                <Td className="max-w-xs">{l.reason}{l.reviewNote && <div className="text-xs text-muted-foreground">Note: {l.reviewNote}</div>}</Td>
                <Td><StatusBadge status={l.status} />{l.reviewedBy && <div className="text-xs text-muted-foreground">{l.reviewedBy.fullName}</div>}</Td>
                <Td className="text-right">{l.canReview && <Decide id={l.id} onDone={reload} />}</Td>
              </Tr>
            ))}</TBody>
          </Table>
        </CardContent></Card>
      )}
    </div>
  );
}

function Decide({ id, onDone }: { id: string; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const decide = async (decision: 'APPROVED' | 'REJECTED') => {
    setError(undefined);
    try { await api(`/hr/leave/${id}/review`, { method: 'POST', json: { decision, note: note || undefined } }); onDone(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Input aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="h-8 w-40" />
      <Button size="sm" onClick={() => decide('APPROVED')}><Check className="size-4" />Approve</Button>
      <Button size="sm" variant="outline" onClick={() => decide('REJECTED')}><X className="size-4" />Reject</Button>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

// ───────── Staff attendance ─────────
interface RollRow { staffId: string; employeeCode: string; name: string; designation: string; department: string | null; status: string | null; note: string | null; leave: { type: string; halfDay: boolean } | null }
interface Roll { date: string; workingDay: boolean; marked: number; summary: { total: number; present: number; absent: number; halfDay: number; onLeave: number }; rows: RollRow[] }
const MARKS = [['PRESENT', 'Present'], ['ABSENT', 'Absent'], ['HALF_DAY', 'Half day'], ['ON_LEAVE', 'On leave']] as const;

export function StaffRoll({ canMark }: { canMark: boolean }) {
  const [date, setDate] = useState(todayIso());
  const { data, loading, error, reload } = useApi<Roll>(`/hr/attendance?date=${date}`);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  useEffect(() => {
    if (!data) return;
    setMarks(Object.fromEntries(data.rows.map((r) => [r.staffId, r.status ?? (r.leave && !r.leave.halfDay ? 'ON_LEAVE' : r.leave?.halfDay ? 'HALF_DAY' : 'PRESENT')])));
    setSaved(undefined);
  }, [data]);
  const save = async () => {
    setSaveError(undefined);
    try {
      const r = await api<{ saved: number }>('/hr/attendance', { method: 'PUT', json: { date, entries: Object.entries(marks).map(([staffId, status]) => ({ staffId, status })) } });
      setSaved(`Saved ${r.saved} staff for ${formatDate(date)}`); reload();
    } catch (e) { setSaveError((e as Error).message); }
  };
  const counts = useMemo(() => Object.values(marks).reduce<Record<string, number>>((m, s) => ({ ...m, [s]: (m[s] ?? 0) + 1 }), {}), [marks]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Date"><Input type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className="w-44" /></Field>
        {data && <div className="pb-2 text-sm text-muted-foreground">{data.marked ? `${data.marked} of ${data.summary.total} marked` : 'Not marked yet'}{!data.workingDay && ' · not a working day'}</div>}
        {canMark && data && <div className="ml-auto flex items-center gap-2"><Button variant="outline" onClick={() => setMarks(Object.fromEntries(data.rows.map((r) => [r.staffId, r.leave && !r.leave.halfDay ? 'ON_LEAVE' : 'PRESENT'])))}>Everyone present</Button><Button onClick={save}><Save className="size-4" />Save attendance</Button></div>}
      </div>
      {saved && <div className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">{saved}</div>}
      <ErrorNote message={saveError ?? error?.message} />
      {loading && <Loading />}
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <StatTile label="Present" value={counts.PRESENT ?? 0} tone="success" />
            <StatTile label="Absent" value={counts.ABSENT ?? 0} tone={(counts.ABSENT ?? 0) > 0 ? 'danger' : undefined} />
            <StatTile label="Half day" value={counts.HALF_DAY ?? 0} />
            <StatTile label="On leave" value={counts.ON_LEAVE ?? 0} />
          </div>
          <Card><CardContent className="overflow-x-auto pt-6">
            <Table>
              <THead><Tr><Th>Staff member</Th><Th>Approved leave</Th><Th>Attendance</Th></Tr></THead>
              <TBody>{data.rows.map((r) => (
                <Tr key={r.staffId}>
                  <Td><div className="font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{r.employeeCode} · {r.designation}{r.department ? ` · ${r.department}` : ''}</div></Td>
                  <Td>{r.leave ? <span className="text-sm">{r.leave.type}{r.leave.halfDay && ' (half day)'}</span> : <span className="text-muted-foreground">—</span>}</Td>
                  <Td>
                    {canMark ? (
                      <div role="radiogroup" aria-label={`Attendance for ${r.name}`} className="flex flex-wrap gap-1">
                        {MARKS.map(([v, label]) => (
                          <button key={v} type="button" role="radio" aria-checked={marks[r.staffId] === v} onClick={() => setMarks({ ...marks, [r.staffId]: v })}
                            className={cn('rounded-md border px-2 py-1 text-xs', marks[r.staffId] === v ? (v === 'ABSENT' ? 'border-destructive bg-destructive/10 text-destructive' : v === 'PRESENT' ? 'border-success bg-success/10 text-success' : 'border-primary bg-primary/10 text-primary') : 'border-border text-muted-foreground hover:bg-muted')}>
                            {label}
                          </button>
                        ))}
                      </div>
                    ) : r.status ? <StatusBadge status={r.status} /> : <span className="text-muted-foreground">—</span>}
                  </Td>
                </Tr>
              ))}</TBody>
            </Table>
          </CardContent></Card>
        </>
      )}
    </div>
  );
}

// ───────── Reports ─────────
interface ReportRow { staffId: string; employeeCode: string; name: string; designation: string; present: number; absent: number; halfDay: number; onLeave: number }
export function AttendanceReport() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { data, loading, error } = useApi<{ month: string; rows: ReportRow[] }>(`/hr/attendance/report?month=${month}`);
  return (
    <div className="space-y-4">
      <Field label="Month"><Input type="month" value={month} max={todayIso().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="w-44" /></Field>
      {loading && <Loading />}
      <ErrorNote message={error?.message} />
      {data && (
        <Card><CardContent className="overflow-x-auto pt-6">
          <Table>
            <THead><Tr><Th>Staff member</Th><Th className="text-right">Present</Th><Th className="text-right">Half days</Th><Th className="text-right">On leave</Th><Th className="text-right">Absent</Th></Tr></THead>
            <TBody>{data.rows.map((r) => (
              <Tr key={r.staffId}>
                <Td><div className="font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{r.employeeCode} · {r.designation}</div></Td>
                <Td className="text-right tabular-nums">{r.present}</Td><Td className="text-right tabular-nums">{r.halfDay}</Td><Td className="text-right tabular-nums">{r.onLeave}</Td>
                <Td className={cn('text-right tabular-nums', r.absent > 0 && 'text-destructive')}>{r.absent}</Td>
              </Tr>
            ))}</TBody>
          </Table>
        </CardContent></Card>
      )}
    </div>
  );
}

interface MonthView { name: string; month: string; summary: { present: number; absent: number; halfDay: number; onLeave: number; percent: number | null }; days: { date: string; status: string; note: string | null }[] }
export function MyAttendance() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { data, loading, error } = useApi<MonthView>(`/hr/attendance/month?month=${month}`);
  return (
    <div className="space-y-4">
      <Field label="Month"><Input type="month" value={month} max={todayIso().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="w-44" /></Field>
      {loading && <Loading />}
      <ErrorNote message={error?.message} />
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <StatTile label="Attendance" value={data.summary.percent === null ? '—' : `${data.summary.percent}%`} />
            <StatTile label="Present" value={data.summary.present} tone="success" />
            <StatTile label="On leave" value={data.summary.onLeave} />
            <StatTile label="Absent" value={data.summary.absent} tone={data.summary.absent ? 'danger' : undefined} />
          </div>
          {!data.days.length ? <Empty>No attendance marked this month.</Empty> : (
            <div className="flex flex-wrap gap-2">{data.days.map((d) => (
              <div key={d.date} className="rounded-md border border-border bg-card px-3 py-2 text-sm"><div className="text-xs text-muted-foreground">{formatDate(d.date)}</div><StatusBadge status={d.status} /></div>
            ))}</div>
          )}
        </>
      )}
    </div>
  );
}

// ───────── Leave types ─────────
export function LeaveTypes() {
  const { data, reload } = useApi<LeaveType[]>('/hr/leave-types');
  const [form, setForm] = useState({ code: '', name: '', annualDays: '', isPaid: true });
  const [error, setError] = useState<string>();
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      await api('/hr/leave-types', { method: 'POST', json: { code: form.code, name: form.name, isPaid: form.isPaid, ...(form.annualDays ? { annualDays: Number(form.annualDays) } : {}) } });
      setForm({ code: '', name: '', annualDays: '', isPaid: true }); reload();
    } catch (err) { setError((err as Error).message); }
  };
  const toggle = async (t: LeaveType) => { await api(`/hr/leave-types/${t.id}`, { method: 'PATCH', json: { isActive: !t.isActive } }); reload(); };
  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <Card><CardContent className="overflow-x-auto pt-6">
        <Table>
          <THead><Tr><Th>Leave type</Th><Th>Days a year</Th><Th>Paid</Th><Th /></Tr></THead>
          <TBody>{data?.map((t) => (
            <Tr key={t.id} className={cn(!t.isActive && 'opacity-50')}>
              <Td><div className="font-medium">{t.name}</div><div className="text-xs text-muted-foreground">{t.code}</div></Td>
              <Td>{t.annualDays === null ? 'No limit' : Number(t.annualDays)}</Td><Td>{t.isPaid ? 'Yes' : 'No'}</Td>
              <Td className="text-right"><Button size="sm" variant="ghost" onClick={() => toggle(t)}>{t.isActive ? 'Retire' : 'Bring back'}</Button></Td>
            </Tr>
          ))}</TBody>
        </Table>
      </CardContent></Card>
      <Card>
        <CardHeader><CardTitle>Add a leave type</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={add} className="space-y-3">
            <Field label="Code"><Input required maxLength={12} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="ML" /></Field>
            <Field label="Name"><Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Maternity leave" /></Field>
            <Field label="Days a year" hint="Leave empty for no limit"><Input type="number" min={0} max={365} step={0.5} value={form.annualDays} onChange={(e) => setForm({ ...form, annualDays: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isPaid} onChange={(e) => setForm({ ...form, isPaid: e.target.checked })} />Paid leave</label>
            <ErrorNote message={error} />
            <Button type="submit"><Plus className="size-4" />Add</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
