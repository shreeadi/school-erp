'use client';

import { CheckCircle2, Download, FileText, Lock, Pencil, Plus, RefreshCw, Trash2, Wallet, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { StatTile } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { formatDate, formatDateTime, todayIso } from '@/lib/utils';

// ───────── Types ─────────
export interface PayLine { kind: 'EARNING' | 'DEDUCTION'; name: string; amountPaise: number; manual?: boolean }
interface SalaryLine { kind: 'EARNING' | 'DEDUCTION'; name: string; amountPaise: number | null; percentOfBasic: number | null }
interface Salary { basicPaise: number; effectiveFrom: string; bankName: string | null; bankAccount: string | null; ifsc: string | null; pan: string | null; lines: SalaryLine[]; monthly?: { grossPaise: number; deductionsPaise: number; netPaise: number } }
interface SalaryRow { staffId: string; name: string; employeeCode: string; designation: string; staffType: string; salary: Salary | null }
type RunStatus = 'DRAFT' | 'FINALISED' | 'PAID';
interface RunSummary { id: string; month: string; monthLabel: string; status: RunStatus; workingDays: number; staffCount: number; grossPaise: number; deductionsPaise: number; netPaise: number; finalisedAt: string | null; paidAt: string | null; paymentReference: string | null }
export interface Payslip {
  id: string; workingDays: number; paidDays: number; lopDays: number; grossPaise: number; deductionsPaise: number; netPaise: number; lines: PayLine[]; note: string | null; monthLabel: string;
  lopDetail: { absent: number; halfDays: number; unpaidLeave: number; beforeJoining: number };
  staff: { id: string; employeeCode: string; designation: string; user: { fullName: string }; department: { name: string } | null };
  run: { id: string; month: string; status: RunStatus; finalisedAt: string | null; paidAt: string | null };
}
interface RunDetail extends RunSummary { payslips: Payslip[]; withoutSalary: { staffId: string; employeeCode: string; name: string }[] }

const STATUS: Record<RunStatus, { label: string; tone: 'default' | 'success' | 'muted' }> = {
  DRAFT: { label: 'Draft', tone: 'default' }, FINALISED: { label: 'Finalised', tone: 'muted' }, PAID: { label: 'Paid', tone: 'success' },
};
export const RunBadge = ({ status }: { status: RunStatus }) => <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const thisMonth = () => todayIso().slice(0, 7);

// ───────── Runs ─────────
export function PayrollRuns({ manage }: { manage: boolean }) {
  const runs = useApi<RunSummary[]>('/payroll/runs');
  const [open, setOpen] = useState<string | null>(null);
  const [month, setMonth] = useState(thisMonth());
  const [error, setError] = useState<string>();
  const prepare = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try { const r = await api<RunDetail>('/payroll/runs', { method: 'POST', json: { month } }); runs.reload(); setOpen(r.id); } catch (err) { setError((err as Error).message); }
  };
  if (open) return <RunView id={open} manage={manage} onBack={() => { setOpen(null); runs.reload(); }} />;
  const latest = runs.data?.[0];
  return (
    <div className="space-y-6">
      {runs.loading && <Loading />}
      <ErrorNote message={runs.error?.message} />
      {latest && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label={`Net pay · ${latest.monthLabel}`} value={formatPaise(latest.netPaise)} hint={STATUS[latest.status].label} />
          <StatTile label="Gross" value={formatPaise(latest.grossPaise)} />
          <StatTile label="Deductions" value={formatPaise(latest.deductionsPaise)} />
          <StatTile label="Staff paid" value={latest.staffCount} hint={`${days(latest.workingDays)} working`} />
        </div>
      )}
      {manage && (
        <Card>
          <CardHeader><CardTitle>Prepare payroll</CardTitle><CardDescription>Builds a draft from salaries, staff attendance and approved unpaid leave. Nothing is final until you finalise it.</CardDescription></CardHeader>
          <CardContent>
            <form onSubmit={prepare} className="flex flex-wrap items-end gap-3">
              <Field label="Month"><Input type="month" required max={thisMonth()} value={month} onChange={(e) => setMonth(e.target.value)} className="w-44" /></Field>
              <Button type="submit"><Plus className="size-4" />Prepare draft</Button>
            </form>
            <ErrorNote message={error} />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Payroll by month</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          {runs.data && !runs.data.length && <Empty>No payroll yet.</Empty>}
          {runs.data && runs.data.length > 0 && (
            <Table>
              <THead><Tr><Th>Month</Th><Th>Status</Th><Th className="text-right">Staff</Th><Th className="text-right">Gross</Th><Th className="text-right">Deductions</Th><Th className="text-right">Net pay</Th><Th /></Tr></THead>
              <TBody>{runs.data.map((r) => (
                <Tr key={r.id}>
                  <Td className="font-medium">{r.monthLabel}</Td>
                  <Td><RunBadge status={r.status} />{r.paidAt && <div className="text-xs text-muted-foreground">Paid {formatDate(r.paidAt)}</div>}</Td>
                  <Td className="text-right tabular-nums">{r.staffCount}</Td>
                  <Td className="text-right tabular-nums">{formatPaise(r.grossPaise)}</Td>
                  <Td className="text-right tabular-nums">{formatPaise(r.deductionsPaise)}</Td>
                  <Td className="text-right font-medium tabular-nums">{formatPaise(r.netPaise)}</Td>
                  <Td className="text-right"><Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>Open</Button></Td>
                </Tr>
              ))}</TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RunView({ id, manage, onBack }: { id: string; manage: boolean; onBack: () => void }) {
  const run = useApi<RunDetail>(`/payroll/runs/${id}`);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const act = async (path: string, init: { method: string; json?: unknown }, then?: () => void) => {
    setError(undefined);
    try { await api(path, init); then ? then() : run.reload(); } catch (e) { setError((e as Error).message); }
  };
  if (run.loading && !run.data) return <Loading />;
  if (!run.data) return <ErrorNote message={run.error?.message ?? 'Payroll not found'} />;
  const r = run.data;
  const draft = r.status === 'DRAFT';
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack}>← All months</Button>
          <h2 className="text-lg font-semibold">{r.monthLabel}</h2><RunBadge status={r.status} />
        </div>
        {manage && (
          <div className="flex flex-wrap gap-2">
            {draft && <Button variant="outline" onClick={() => act(`/payroll/runs/${id}/recalculate`, { method: 'POST' })}><RefreshCw className="size-4" />Recalculate</Button>}
            {draft && <Button onClick={() => act(`/payroll/runs/${id}/finalise`, { method: 'POST' })}><Lock className="size-4" />Finalise and send payslips</Button>}
            {draft && <Button variant="ghost" onClick={() => act(`/payroll/runs/${id}`, { method: 'DELETE' }, onBack)}><Trash2 className="size-4" />Discard draft</Button>}
            {!draft && <a href={`/api/v1/payroll/runs/${id}/bank-file`} download={`salaries-${r.month}.csv`}><Button variant="outline"><Download className="size-4" />Bank transfer file</Button></a>}
          </div>
        )}
      </div>
      <ErrorNote message={error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Net pay" value={formatPaise(r.netPaise)} hint={`${r.staffCount} staff`} />
        <StatTile label="Gross" value={formatPaise(r.grossPaise)} />
        <StatTile label="Deductions" value={formatPaise(r.deductionsPaise)} />
        <StatTile label="Working days" value={r.workingDays} hint={r.finalisedAt ? `Finalised ${formatDateTime(r.finalisedAt)}` : 'Draft: changes with attendance and leave'} />
      </div>
      {manage && r.status === 'FINALISED' && (
        <Card><CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <Field label="Bank batch or transfer reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="NEFT batch 1123" className="w-72" /></Field>
          <Button onClick={() => act(`/payroll/runs/${id}/pay`, { method: 'POST', json: { reference: reference || undefined } })}><Wallet className="size-4" />Mark salaries paid</Button>
        </CardContent></Card>
      )}
      {r.paymentReference && <p className="text-sm text-muted-foreground">Paid {formatDate(r.paidAt)} · reference {r.paymentReference}</p>}
      {draft && r.withoutSalary.length > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Not in this payroll because no salary is set: {r.withoutSalary.map((m) => m.name).join(', ')}.
        </p>
      )}
      <Card>
        <CardContent className="overflow-x-auto pt-6">
          {!r.payslips.length && <Empty>No payslips. Set salaries first.</Empty>}
          {r.payslips.length > 0 && (
            <Table>
              <THead><Tr><Th>Staff member</Th><Th className="text-right">Paid days</Th><Th>Loss of pay</Th><Th className="text-right">Gross</Th><Th className="text-right">Deductions</Th><Th className="text-right">Net</Th><Th /></Tr></THead>
              <TBody>{r.payslips.map((p) => (
                <PayslipRow key={p.id} p={p} draft={draft && manage} editing={editing === p.id} onEdit={() => setEditing(editing === p.id ? null : p.id)} onSaved={() => { setEditing(null); run.reload(); }} />
              ))}</TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function lopText(p: Payslip) {
  const d = p.lopDetail;
  const parts = [d.absent && `${d.absent} absent`, d.halfDays && `${d.halfDays} from half days`, d.unpaidLeave && `${d.unpaidLeave} unpaid leave`, d.beforeJoining && `${d.beforeJoining} before joining`].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'None';
}

function PayslipRow({ p, draft, editing, onEdit, onSaved }: { p: Payslip; draft: boolean; editing: boolean; onEdit: () => void; onSaved: () => void }) {
  const extras = p.lines.filter((l) => l.manual);
  return (
    <>
      <Tr>
        <Td><div className="font-medium">{p.staff.user.fullName}</div><div className="text-xs text-muted-foreground">{p.staff.employeeCode} · {p.staff.designation}</div></Td>
        <Td className="text-right tabular-nums">{p.paidDays} / {p.workingDays}</Td>
        <Td className="text-sm">{p.lopDays ? <><span className="font-medium text-destructive">{days(p.lopDays)}</span><div className="text-xs text-muted-foreground">{lopText(p)}</div></> : <span className="text-muted-foreground">None</span>}</Td>
        <Td className="text-right tabular-nums">{formatPaise(p.grossPaise)}</Td>
        <Td className="text-right tabular-nums">{formatPaise(p.deductionsPaise)}{p.lines.some((l) => l.name === 'Library fines') && <div className="text-xs text-muted-foreground">incl. library fines</div>}</Td>
        <Td className="text-right font-medium tabular-nums">{formatPaise(p.netPaise)}{extras.length > 0 && <div className="text-xs text-muted-foreground">{extras.length} adjustment{extras.length === 1 ? '' : 's'}</div>}</Td>
        <Td className="text-right whitespace-nowrap">
          <Link href={`/payroll/payslips/${p.id}`} className="mr-1 inline-flex"><Button size="sm" variant="ghost"><FileText className="size-4" />Payslip</Button></Link>
          {draft && <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="size-3.5" />Adjust</Button>}
        </Td>
      </Tr>
      {editing && <Tr><Td colSpan={7} className="bg-muted/40"><Adjust p={p} onSaved={onSaved} onCancel={onEdit} /></Td></Tr>}
    </>
  );
}

function Adjust({ p, onSaved, onCancel }: { p: Payslip; onSaved: () => void; onCancel: () => void }) {
  const [rows, setRows] = useState(p.lines.filter((l) => l.manual).map((l) => ({ kind: l.kind, name: l.name, amount: String(l.amountPaise / 100) })));
  const [note, setNote] = useState(p.note ?? '');
  const [error, setError] = useState<string>();
  const save = async () => {
    setError(undefined);
    try {
      await api(`/payroll/payslips/${p.id}`, { method: 'PATCH', json: { note: note || undefined, adjustments: rows.filter((r) => r.name.trim() && Number(r.amount) > 0).map((r) => ({ kind: r.kind, name: r.name, amountPaise: Math.round(Number(r.amount) * 100) })) } });
      onSaved();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="space-y-3 py-2">
      <div className="text-sm font-medium">One-off lines for {p.staff.user.fullName} this month</div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[9rem_1fr_9rem_auto] items-center gap-2">
          <Select aria-label="Kind" value={r.kind} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, kind: e.target.value as PayLine['kind'] } : x)))}><option value="EARNING">Earning</option><option value="DEDUCTION">Deduction</option></Select>
          <Input aria-label="What for" value={r.name} placeholder="Exam duty allowance" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <Input aria-label="Amount (₹)" type="number" min={1} value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
          <Button size="icon" variant="ghost" aria-label="Remove line" onClick={() => setRows(rows.filter((_, j) => j !== i))}><X className="size-4" /></Button>
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => setRows([...rows, { kind: 'EARNING', name: '', amount: '' }])}><Plus className="size-4" />Add line</Button>
      <Field label="Note on the payslip"><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorNote message={error} />
      <div className="flex gap-2"><Button size="sm" onClick={save}>Save</Button><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

// ───────── Salaries ─────────
export function Salaries({ myStaffId }: { myStaffId: string | null }) {
  const rows = useApi<SalaryRow[]>('/payroll/salaries');
  const [editing, setEditing] = useState<string | null>(null);
  if (rows.loading) return <Loading />;
  if (!rows.data) return <ErrorNote message={rows.error?.message} />;
  const set = rows.data.filter((r) => r.salary);
  const monthly = set.reduce((n, r) => n + (r.salary?.monthly?.netPaise ?? 0), 0);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Staff with a salary" value={`${set.length} of ${rows.data.length}`} />
        <StatTile label="Monthly net (full attendance)" value={formatPaise(monthly)} />
        <StatTile label="Monthly gross" value={formatPaise(set.reduce((n, r) => n + (r.salary?.monthly?.grossPaise ?? 0), 0))} />
      </div>
      <Card><CardContent className="overflow-x-auto pt-6">
        <Table>
          <THead><Tr><Th>Staff member</Th><Th className="text-right">Basic</Th><Th className="text-right">Gross</Th><Th className="text-right">Net (full month)</Th><Th>Bank</Th><Th /></Tr></THead>
          <TBody>{rows.data.map((r) => (
            <SalaryRowView key={r.staffId} r={r} own={r.staffId === myStaffId} editing={editing === r.staffId} onEdit={() => setEditing(editing === r.staffId ? null : r.staffId)} onSaved={() => { setEditing(null); rows.reload(); }} />
          ))}</TBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}

function SalaryRowView({ r, own, editing, onEdit, onSaved }: { r: SalaryRow; own: boolean; editing: boolean; onEdit: () => void; onSaved: () => void }) {
  return (
    <>
      <Tr>
        <Td><div className="font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{r.employeeCode} · {r.designation}</div></Td>
        <Td className="text-right tabular-nums">{r.salary ? formatPaise(r.salary.basicPaise) : '—'}</Td>
        <Td className="text-right tabular-nums">{r.salary?.monthly ? formatPaise(r.salary.monthly.grossPaise) : '—'}</Td>
        <Td className="text-right font-medium tabular-nums">{r.salary?.monthly ? formatPaise(r.salary.monthly.netPaise) : <Badge tone="muted">Not set</Badge>}</Td>
        <Td className="text-sm">{r.salary?.bankAccount ? <>{r.salary.bankName ?? 'Bank'} ••{r.salary.bankAccount.slice(-4)}</> : <span className="text-muted-foreground">—</span>}</Td>
        <Td className="text-right">{own ? <span className="text-xs text-muted-foreground">Set by a colleague</span> : <Button size="sm" variant="outline" onClick={onEdit}>{r.salary ? 'Edit' : 'Set salary'}</Button>}</Td>
      </Tr>
      {editing && <Tr><Td colSpan={6} className="bg-muted/40"><SalaryForm r={r} onSaved={onSaved} onCancel={onEdit} /></Td></Tr>}
    </>
  );
}

const DEFAULT_LINES: { kind: 'EARNING' | 'DEDUCTION'; name: string; mode: 'fixed' | 'percent'; value: string }[] = [
  { kind: 'EARNING', name: 'House rent allowance', mode: 'percent', value: '20' },
  { kind: 'DEDUCTION', name: 'Provident fund', mode: 'percent', value: '12' },
  { kind: 'DEDUCTION', name: 'Professional tax', mode: 'fixed', value: '200' },
];

function SalaryForm({ r, onSaved, onCancel }: { r: SalaryRow; onSaved: () => void; onCancel: () => void }) {
  const s = r.salary;
  const [f, setF] = useState({
    basic: s ? String(s.basicPaise / 100) : '', effectiveFrom: s?.effectiveFrom ?? todayIso(),
    bankName: s?.bankName ?? '', bankAccount: s?.bankAccount ?? '', ifsc: s?.ifsc ?? '', pan: s?.pan ?? '',
  });
  const [lines, setLines] = useState(s ? s.lines.map((l) => ({ kind: l.kind, name: l.name, mode: (l.percentOfBasic !== null ? 'percent' : 'fixed') as 'fixed' | 'percent', value: String(l.percentOfBasic ?? (l.amountPaise ?? 0) / 100) })) : DEFAULT_LINES);
  const [error, setError] = useState<string>();
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      await api(`/payroll/salaries/${r.staffId}`, {
        method: 'PUT',
        json: {
          basicPaise: Math.round(Number(f.basic) * 100), effectiveFrom: f.effectiveFrom,
          bankName: f.bankName || undefined, bankAccount: f.bankAccount || undefined, ifsc: f.ifsc.toUpperCase() || undefined, pan: f.pan.toUpperCase() || undefined,
          lines: lines.filter((l) => l.name.trim() && l.value !== '').map((l) => (l.mode === 'percent' ? { kind: l.kind, name: l.name, percentOfBasic: Number(l.value) } : { kind: l.kind, name: l.name, amountPaise: Math.round(Number(l.value) * 100) })),
        },
      });
      onSaved();
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <form onSubmit={save} className="space-y-4 py-2">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Basic pay a month (₹)"><Input type="number" min={0} required value={f.basic} onChange={(e) => setF({ ...f, basic: e.target.value })} /></Field>
        <Field label="Effective from"><Input type="date" required value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
        <Field label="PAN"><Input value={f.pan} maxLength={10} onChange={(e) => setF({ ...f, pan: e.target.value })} placeholder="ABCDE1234F" /></Field>
        <Field label="Bank"><Input value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} placeholder="State Bank of India" /></Field>
        <Field label="Account number"><Input value={f.bankAccount} inputMode="numeric" onChange={(e) => setF({ ...f, bankAccount: e.target.value })} /></Field>
        <Field label="IFSC"><Input value={f.ifsc} maxLength={11} onChange={(e) => setF({ ...f, ifsc: e.target.value })} placeholder="SBIN0001234" /></Field>
      </div>
      <div className="space-y-2">
        <div className="text-sm font-medium">Allowances and deductions</div>
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[9rem_1fr_10rem_8rem_auto] items-center gap-2">
            <Select aria-label="Kind" value={l.kind} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, kind: e.target.value as 'EARNING' | 'DEDUCTION' } : x)))}><option value="EARNING">Earning</option><option value="DEDUCTION">Deduction</option></Select>
            <Input aria-label="Name" value={l.name} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <Select aria-label="How" value={l.mode} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, mode: e.target.value as 'fixed' | 'percent' } : x)))}><option value="fixed">Fixed ₹ a month</option><option value="percent">% of basic</option></Select>
            <Input aria-label="Value" type="number" min={0} step="0.01" value={l.value} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
            <Button type="button" size="icon" variant="ghost" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}><X className="size-4" /></Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => setLines([...lines, { kind: 'EARNING', name: '', mode: 'fixed', value: '' }])}><Plus className="size-4" />Add line</Button>
      </div>
      <ErrorNote message={error} />
      <div className="flex gap-2"><Button type="submit">Save salary</Button><Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

// ───────── Own payslips ─────────
export function MyPayslips() {
  const slips = useApi<Payslip[]>('/payroll/payslips/mine');
  if (slips.loading) return <Loading />;
  if (!slips.data) return <ErrorNote message={slips.error?.message} />;
  if (!slips.data.length) return <Empty>No payslips yet. They appear here once the school finalises a month&apos;s payroll.</Empty>;
  const last = slips.data[0];
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label={`Net pay · ${last.monthLabel}`} value={formatPaise(last.netPaise)} hint={last.run.status === 'PAID' ? 'Paid' : 'Being paid'} tone="success" />
        <StatTile label="Paid days" value={`${last.paidDays} / ${last.workingDays}`} hint={last.lopDays ? `${days(last.lopDays)} loss of pay` : 'No loss of pay'} />
        <StatTile label="Deductions" value={formatPaise(last.deductionsPaise)} />
      </div>
      <Card><CardContent className="overflow-x-auto pt-6">
        <Table>
          <THead><Tr><Th>Month</Th><Th className="text-right">Paid days</Th><Th className="text-right">Gross</Th><Th className="text-right">Deductions</Th><Th className="text-right">Net pay</Th><Th>Status</Th><Th /></Tr></THead>
          <TBody>{slips.data.map((p) => (
            <Tr key={p.id}>
              <Td className="font-medium">{p.monthLabel}</Td>
              <Td className="text-right tabular-nums">{p.paidDays} / {p.workingDays}</Td>
              <Td className="text-right tabular-nums">{formatPaise(p.grossPaise)}</Td>
              <Td className="text-right tabular-nums">{formatPaise(p.deductionsPaise)}</Td>
              <Td className="text-right font-medium tabular-nums">{formatPaise(p.netPaise)}</Td>
              <Td>{p.run.status === 'PAID' ? <Badge tone="success"><CheckCircle2 className="mr-1 size-3" />Paid</Badge> : <RunBadge status={p.run.status} />}</Td>
              <Td className="text-right"><Link href={`/payroll/payslips/${p.id}`}><Button size="sm" variant="outline"><FileText className="size-4" />View</Button></Link></Td>
            </Tr>
          ))}</TBody>
        </Table>
      </CardContent></Card>
    </div>
  );
}
