'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, type Paged, useApi } from '@/lib/api';
import { formatPaise, rupeesToPaise } from '@/lib/money';
import { formatDate, fullName } from '@/lib/utils';
import type { StudentRef } from './types';

interface Head { id: string; name: string; code: string; description: string | null; isActive: boolean }
interface Structure {
  id: string; name: string; lateFeePaise: number; lateFeeGraceDays: number; totalPaise: number; invoiceCount: number;
  grade: { id: string; name: string }; academicYear: { id: string; name: string };
  installments: { id: string; name: string; dueDate: string; totalPaise: number; lines: { id: string; amountPaise: number; feeHead: { id: string; name: string; code: string } }[] }[];
}
interface Grade { id: string; name: string }
interface Year { id: string; name: string; isCurrent: boolean; startDate: string; endDate: string }
interface ConcessionRow { id: string; type: 'PERCENT' | 'AMOUNT'; value: number; reason: string; createdAt: string; feeHead: { id: string; name: string } | null; grantedBy: { fullName: string } | null; student: StudentRef }

function HeadsCard({ heads, reload, canManage }: { heads: Head[]; reload: () => void; canManage: boolean }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try { await api('/fees/heads', { method: 'POST', json: { name, code } }); setName(''); setCode(''); reload(); } catch (err) { setError((err as Error).message); }
  };
  const toggle = async (h: Head) => { try { await api(`/fees/heads/${h.id}`, { method: 'PATCH', json: { isActive: !h.isActive } }); reload(); } catch (err) { setError((err as Error).message); } };
  return (
    <Card>
      <CardHeader><CardTitle>Fee heads</CardTitle><CardDescription>The kinds of fee a structure can charge.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">{heads.map((h) => (
          <span key={h.id} className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-sm">
            {h.name}<span className="font-mono text-xs text-muted-foreground">{h.code}</span>
            {!h.isActive && <Badge tone="muted">Off</Badge>}
            {canManage && <button type="button" className="text-xs text-primary hover:underline" onClick={() => toggle(h)}>{h.isActive ? 'Switch off' : 'Switch on'}</button>}
          </span>
        ))}</div>
        {canManage && (
          <form onSubmit={add} className="flex flex-wrap items-end gap-2">
            <Field label="New fee head"><Input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Transport fee" /></Field>
            <Field label="Code"><Input required pattern="[A-Za-z0-9_\-]{2,20}" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="TRANSPORT" className="w-36" /></Field>
            <Button type="submit" variant="outline"><Plus className="h-4 w-4" />Add</Button>
          </form>
        )}
        <ErrorNote message={error} />
      </CardContent>
    </Card>
  );
}

interface DraftInstallment { name: string; dueDate: string; amounts: Record<string, string> }

function StructureForm({ heads, onDone }: { heads: Head[]; onDone: () => void }) {
  const grades = useApi<Grade[]>('/academics/grades');
  const years = useApi<Year[]>('/academics/years');
  const active = heads.filter((h) => h.isActive);
  const current = years.data?.find((y) => y.isCurrent);
  const [name, setName] = useState('Annual fees');
  const [gradeId, setGradeId] = useState('');
  const [lateFee, setLateFee] = useState('');
  const [grace, setGrace] = useState('7');
  const [rows, setRows] = useState<DraftInstallment[]>([{ name: 'Term 1', dueDate: '', amounts: {} }]);
  const [error, setError] = useState<string>();
  const set = (i: number, patch: Partial<DraftInstallment>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    if (!current) { setError('Set a current academic year first'); return; }
    const installments = [];
    for (const r of rows) {
      const lines = [];
      for (const h of active) {
        const raw = r.amounts[h.id]?.trim();
        if (!raw) continue;
        const paise = rupeesToPaise(raw);
        if (!paise) { setError(`${r.name}: ${h.name} is not a valid amount`); return; }
        lines.push({ feeHeadId: h.id, amountPaise: paise });
      }
      if (!lines.length) { setError(`${r.name}: enter at least one amount`); return; }
      installments.push({ name: r.name, dueDate: r.dueDate, lines });
    }
    const lateFeePaise = lateFee.trim() ? rupeesToPaise(lateFee) : 0;
    if (lateFeePaise === null) { setError('The late fee is not a valid amount'); return; }
    try {
      await api('/fees/structures', { method: 'POST', json: { academicYearId: current.id, gradeId, name, lateFeePaise, lateFeeGraceDays: Number(grace || 0), installments } });
      onDone();
    } catch (err) { setError((err as Error).message); }
  };
  const total = rows.reduce((n, r) => n + active.reduce((m, h) => m + (rupeesToPaise(r.amounts[h.id] ?? '') ?? 0), 0), 0);
  return (
    <Card>
      <CardHeader><CardTitle>New fee structure</CardTitle><CardDescription>{current ? `For ${current.name}. Amounts in rupees; leave a box empty if that fee does not apply.` : 'Loading the academic year…'}</CardDescription></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="Name"><Input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Class"><Select required value={gradeId} onChange={(e) => setGradeId(e.target.value)}><option value="">Choose a class</option>{grades.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></Field>
            <Field label="Late fee (₹)" hint="Charged once per late installment"><Input inputMode="decimal" value={lateFee} onChange={(e) => setLateFee(e.target.value)} placeholder="0" /></Field>
            <Field label="Grace days"><Input type="number" min={0} max={365} value={grace} onChange={(e) => setGrace(e.target.value)} /></Field>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <THead><Tr><Th>Installment</Th><Th>Due date</Th>{active.map((h) => <Th key={h.id}>{h.name}</Th>)}<Th /></Tr></THead>
              <TBody>{rows.map((r, i) => (
                <Tr key={i}>
                  <Td><Input required aria-label="Installment name" value={r.name} onChange={(e) => set(i, { name: e.target.value })} className="w-32" /></Td>
                  <Td><Input required type="date" aria-label="Due date" min={current?.startDate.slice(0, 10)} max={current?.endDate.slice(0, 10)} value={r.dueDate} onChange={(e) => set(i, { dueDate: e.target.value })} /></Td>
                  {active.map((h) => <Td key={h.id}><Input inputMode="decimal" aria-label={`${r.name} ${h.name}`} value={r.amounts[h.id] ?? ''} onChange={(e) => set(i, { amounts: { ...r.amounts, [h.id]: e.target.value } })} className="w-28" /></Td>)}
                  <Td>{rows.length > 1 && <Button type="button" size="icon" variant="ghost" aria-label="Remove installment" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}</Td>
                </Tr>
              ))}</TBody>
            </Table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {rows.length < 12 && <Button type="button" variant="outline" onClick={() => setRows([...rows, { name: `Term ${rows.length + 1}`, dueDate: '', amounts: {} }])}><Plus className="h-4 w-4" />Add installment</Button>}
            <span className="text-sm text-muted-foreground">Total per student: <span className="font-medium text-foreground">{formatPaise(total)}</span></span>
          </div>
          <ErrorNote message={error} />
          <div className="flex gap-2"><Button type="submit">Save structure</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

function ConcessionsCard({ heads, canManage }: { heads: Head[]; canManage: boolean }) {
  const { data, error, loading, reload } = useApi<ConcessionRow[]>('/fees/concessions');
  const [search, setSearch] = useState('');
  const found = useApi<Paged<StudentRef & { section?: { label: string } | null }>>(search.trim().length >= 2 ? `/students?search=${encodeURIComponent(search.trim())}&pageSize=8` : null);
  const [student, setStudent] = useState<StudentRef | null>(null);
  const [type, setType] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [value, setValue] = useState('');
  const [feeHeadId, setFeeHeadId] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const grant = async (e: React.FormEvent) => {
    e.preventDefault(); setFormError(undefined);
    if (!student) { setFormError('Pick a student'); return; }
    const v = type === 'PERCENT' ? Number(value) : rupeesToPaise(value);
    if (!v || (type === 'PERCENT' && (!Number.isInteger(v) || v > 100))) { setFormError(type === 'PERCENT' ? 'Enter a whole percentage from 1 to 100' : 'Enter an amount in rupees'); return; }
    try {
      const r = await api<{ repricedInvoices?: number }>('/fees/concessions', { method: 'POST', json: { studentId: student.id, type, value: v, feeHeadId: feeHeadId || undefined, reason } });
      setNotice(`Concession granted to ${fullName(student)}${r?.repricedInvoices ? `; ${r.repricedInvoices} unpaid invoices re-priced` : ''}`);
      setStudent(null); setSearch(''); setValue(''); setReason(''); reload();
    } catch (err) { setFormError((err as Error).message); }
  };
  const revoke = async (c: ConcessionRow) => {
    try { await api(`/fees/concessions/${c.id}`, { method: 'DELETE' }); setNotice(`Concession revoked for ${fullName(c.student)}`); reload(); } catch (err) { setFormError((err as Error).message); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>Concessions</CardTitle><CardDescription>Applied to invoices that have not been paid yet. Paid invoices keep their price.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        {canManage && (
          <form onSubmit={grant} className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-6">
            <div className="relative md:col-span-2">
              <Field label="Student">{student
                ? <div className="flex h-9 items-center justify-between rounded-md border border-border px-3 text-sm">{fullName(student)} · {student.admissionNumber}<button type="button" className="text-xs text-primary" onClick={() => setStudent(null)}>Change</button></div>
                : <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or admission no." />}
              </Field>
              {!student && found.data && found.data.items.length > 0 && (
                <div className="absolute z-10 mt-1 w-full rounded-md border border-border bg-card shadow-lg">
                  {found.data.items.map((s) => <button type="button" key={s.id} className="block w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => setStudent(s)}>{fullName(s)} <span className="text-muted-foreground">· {s.admissionNumber}</span></button>)}
                </div>
              )}
            </div>
            <Field label="Type"><Select value={type} onChange={(e) => setType(e.target.value as 'PERCENT' | 'AMOUNT')}><option value="PERCENT">Percent off</option><option value="AMOUNT">₹ off each installment</option></Select></Field>
            <Field label={type === 'PERCENT' ? 'Percent' : 'Amount (₹)'}><Input required inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
            <Field label="Fee head"><Select value={feeHeadId} onChange={(e) => setFeeHeadId(e.target.value)}><option value="">All fees</option>{heads.filter((h) => h.isActive).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</Select></Field>
            <Field label="Reason"><Input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Sibling concession" /></Field>
            <div className="md:col-span-6"><Button type="submit"><Plus className="h-4 w-4" />Grant concession</Button></div>
          </form>
        )}
        {notice && <div role="status" className="rounded-md border border-success/30 bg-success/10 p-3 text-sm text-success">{notice}</div>}
        <ErrorNote message={formError ?? error?.message} />
        {loading && !data && <Loading />}
        {data && data.length === 0 && <Empty>No concessions this year.</Empty>}
        {data && data.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <THead><Tr><Th>Student</Th><Th>Concession</Th><Th>Reason</Th><Th>Granted</Th><Th /></Tr></THead>
              <TBody>{data.map((c) => (
                <Tr key={c.id}>
                  <Td><div className="font-medium">{fullName(c.student)}</div><div className="text-xs text-muted-foreground">{c.student.admissionNumber}</div></Td>
                  <Td>{c.type === 'PERCENT' ? `${c.value}% off` : `${formatPaise(c.value)} off`} {c.feeHead ? c.feeHead.name : 'all fees'}</Td>
                  <Td>{c.reason}</Td>
                  <Td className="whitespace-nowrap">{formatDate(c.createdAt)}<div className="text-xs text-muted-foreground">{c.grantedBy?.fullName}</div></Td>
                  <Td className="text-right">{canManage && <Button size="sm" variant="ghost" onClick={() => revoke(c)}>Revoke</Button>}</Td>
                </Tr>
              ))}</TBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Fee heads, class fee structures with invoice generation, and concessions. */
export function FeeSetup({ section }: { section: 'structures' | 'concessions' }) {
  const me = useSession();
  const canManage = can(me, 'fees:manage', 'ALL');
  const heads = useApi<Head[]>('/fees/heads');
  const structures = useApi<Structure[]>(section === 'structures' ? '/fees/structures' : null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  if (heads.loading && !heads.data) return <Loading />;
  if (section === 'concessions') return <ConcessionsCard heads={heads.data ?? []} canManage={canManage} />;

  const generate = async (s: Structure) => {
    setError(undefined);
    try {
      const r = await api<{ created: number; students: number }>(`/fees/structures/${s.id}/generate`, { method: 'POST' });
      setNotice(r.created ? `Raised ${r.created} invoices for ${r.students} students in ${s.grade.name}` : `Every student in ${s.grade.name} already has these invoices`);
      void structures.reload();
    } catch (err) { setError((err as Error).message); }
  };
  const remove = async (s: Structure) => {
    setError(undefined);
    try { await api(`/fees/structures/${s.id}`, { method: 'DELETE' }); void structures.reload(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <div className="space-y-6">
      <HeadsCard heads={heads.data ?? []} reload={heads.reload} canManage={canManage} />
      {canManage && !creating && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New fee structure</Button>}
      {creating && <StructureForm heads={heads.data ?? []} onDone={() => { setCreating(false); void structures.reload(); }} />}
      {notice && <div role="status" className="rounded-md border border-success/30 bg-success/10 p-3 text-sm text-success">{notice}</div>}
      <ErrorNote message={error ?? structures.error?.message} />
      {structures.loading && !structures.data && <Loading />}
      {structures.data && structures.data.length === 0 && <Empty>No fee structures for this year yet.</Empty>}
      <div className="grid gap-4 lg:grid-cols-2">
        {structures.data?.map((s) => (
          <Card key={s.id}>
            <CardHeader className="flex-row items-start justify-between gap-2">
              <div>
                <CardTitle>{s.grade.name}: {s.name}</CardTitle>
                <CardDescription>{formatPaise(s.totalPaise)} a year · {s.lateFeePaise ? `${formatPaise(s.lateFeePaise)} late fee after ${s.lateFeeGraceDays} days` : 'No late fee'}</CardDescription>
              </div>
              <Badge tone={s.invoiceCount ? 'success' : 'muted'}>{s.invoiceCount ? `${s.invoiceCount} invoices` : 'Not billed yet'}</Badge>
            </CardHeader>
            <CardContent className="space-y-3 px-2">
              <Table>
                <THead><Tr><Th>Installment</Th><Th>Due</Th><Th>Fees</Th><Th className="text-right">Total</Th></Tr></THead>
                <TBody>{s.installments.map((i) => (
                  <Tr key={i.id}>
                    <Td className="font-medium">{i.name}</Td><Td className="whitespace-nowrap">{formatDate(i.dueDate)}</Td>
                    <Td className="text-xs text-muted-foreground">{i.lines.map((l) => `${l.feeHead.name} ${formatPaise(l.amountPaise)}`).join(' · ')}</Td>
                    <Td className="text-right tabular-nums">{formatPaise(i.totalPaise)}</Td>
                  </Tr>
                ))}</TBody>
              </Table>
              {canManage && (
                <div className="flex gap-2 px-2">
                  <Button size="sm" variant={s.invoiceCount ? 'outline' : 'default'} onClick={() => generate(s)}>{s.invoiceCount ? 'Bill new admissions' : 'Raise invoices'}</Button>
                  {!s.invoiceCount && <Button size="sm" variant="ghost" onClick={() => remove(s)}><Trash2 className="h-4 w-4" />Delete</Button>}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
