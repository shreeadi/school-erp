'use client';

import { Banknote, ChevronDown, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, type Paged, useApi } from '@/lib/api';
import { formatPaise, invoiceState, paiseToRupeeInput, rupeesToPaise } from '@/lib/money';
import { formatDate, fullName, todayIso } from '@/lib/utils';
import { InvoiceLines } from './invoice-lines';
import { Pager } from './shared';
import type { Invoice } from './types';

const METHODS = [['CASH', 'Cash'], ['UPI', 'UPI'], ['CARD', 'Card'], ['CHEQUE', 'Cheque'], ['BANK_TRANSFER', 'Bank transfer']] as const;

/** Taking money at the counter. The API checks the amount against today's balance. */
function CollectForm({ inv, onDone }: { inv: Invoice; onDone: (receiptId?: string) => void }) {
  const [amount, setAmount] = useState(paiseToRupeeInput(inv.balancePaise));
  const [method, setMethod] = useState<string>('CASH');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(todayIso());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const needsRef = method === 'CHEQUE' || method === 'BANK_TRANSFER';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    const amountPaise = rupeesToPaise(amount);
    if (!amountPaise) { setError('Enter an amount in rupees, like 12500 or 12500.50'); return; }
    setBusy(true);
    try {
      const p = await api<{ id: string }>(`/fees/invoices/${inv.id}/payments`, { method: 'POST', json: { amountPaise, method, reference: reference || undefined, note: note || undefined, paidOn } });
      onDone(p.id);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 p-2 md:grid-cols-5">
      <Field label="Amount (₹)" hint={`Balance ${formatPaise(inv.balancePaise)}`}><Input inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Method"><Select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      <Field label={needsRef ? 'Cheque / reference no.' : 'Reference (optional)'}><Input required={needsRef} minLength={2} maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      <Field label="Received on"><Input type="date" required max={todayIso()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
      <Field label="Note (optional)"><Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {error && <div className="md:col-span-5"><ErrorNote message={error} /></div>}
      <div className="flex gap-2 md:col-span-5"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Record payment and issue receipt'}</Button><Button type="button" variant="ghost" onClick={() => onDone()}>Cancel</Button></div>
    </form>
  );
}

function CancelForm({ inv, onDone }: { inv: Invoice; onDone: (done: boolean) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try { await api(`/fees/invoices/${inv.id}/cancel`, { method: 'POST', json: { reason } }); onDone(true); } catch (err) { setError((err as Error).message); }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 p-2">
      <Field label={`Why cancel ${inv.title}?`}><Input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="w-80" placeholder="For example: student left in May" /></Field>
      <Button type="submit" variant="destructive">Cancel invoice</Button><Button type="button" variant="ghost" onClick={() => onDone(false)}>Keep it</Button>
      {error && <ErrorNote message={error} />}
    </form>
  );
}

interface Grade { id: string; name: string }

/** Every student's invoices, with counter collection, late-fee waivers and cancellation. */
export function FeeInvoices({ initialSearch, initialOverdue }: { initialSearch?: string; initialOverdue?: boolean }) {
  const me = useSession();
  const canCollect = can(me, 'fees:collect', 'ALL');
  const canManage = can(me, 'fees:manage', 'ALL');
  const grades = useApi<Grade[]>('/academics/grades');
  const [search, setSearch] = useState(initialSearch ?? '');
  const [debounced, setDebounced] = useState(initialSearch ?? '');
  const [gradeId, setGradeId] = useState('');
  const [status, setStatus] = useState(initialOverdue ? 'OVERDUE' : '');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<{ id: string; mode: 'lines' | 'collect' | 'cancel' } | null>(null);
  const [notice, setNotice] = useState<{ text: string; receiptId?: string }>();
  const [actionError, setActionError] = useState<string>();
  useEffect(() => { setSearch(initialSearch ?? ''); setDebounced(initialSearch ?? ''); }, [initialSearch]);
  useEffect(() => { const t = setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const path = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (debounced.trim()) p.set('search', debounced.trim());
    if (gradeId) p.set('gradeId', gradeId);
    if (status === 'OVERDUE') p.set('overdue', 'true'); else if (status) p.set('status', status);
    return `/fees/invoices?${p}`;
  }, [page, debounced, gradeId, status]);
  const { data, error, loading, reload } = useApi<Paged<Invoice>>(path);

  const act = async (fn: () => Promise<unknown>, text: string) => {
    setActionError(undefined);
    try { await fn(); setNotice({ text }); void reload(); } catch (e) { setActionError((e as Error).message); }
  };
  const waive = (inv: Invoice) => act(() => api(`/fees/invoices/${inv.id}/waive-late-fee`, { method: 'POST' }), `Late fee waived for ${fullName(inv.student)}`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Student"><Input placeholder="Name or admission no." value={search} onChange={(e) => setSearch(e.target.value)} className="w-60" /></Field>
        <Field label="Class"><Select value={gradeId} onChange={(e) => { setGradeId(e.target.value); setPage(1); }} className="w-40"><option value="">All classes</option>{grades.data?.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></Field>
        <Field label="Show"><Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-44">
          <option value="">All invoices</option><option value="OVERDUE">Overdue</option><option value="DUE">Due</option><option value="PARTIAL">Part paid</option><option value="PAID">Paid</option><option value="CANCELLED">Cancelled</option>
        </Select></Field>
        {data && <div className="pb-2 text-sm text-muted-foreground">{data.total} invoices</div>}
      </div>
      {notice && <div role="status" className="rounded-md border border-success/30 bg-success/10 p-3 text-sm text-success">{notice.text}{notice.receiptId && <> · <Link className="font-medium underline" href={`/fees/receipts/${notice.receiptId}`}>Print receipt</Link></>}</div>}
      <ErrorNote message={actionError ?? error?.message} />
      {loading && !data && <Loading />}
      {data && data.items.length === 0 && <Empty>No invoices match.</Empty>}
      {data && data.items.length > 0 && (
        <Card>
          <CardContent className="overflow-x-auto px-2 pt-2">
            <Table>
              <THead><Tr><Th /><Th>Student</Th><Th>Installment</Th><Th>Due</Th><Th className="text-right">Amount</Th><Th className="text-right">Balance</Th><Th>Status</Th><Th /></Tr></THead>
              <TBody>{data.items.map((inv) => {
                const st = invoiceState(inv);
                const isOpen = open?.id === inv.id;
                return (
                  <Fragment key={inv.id}>
                    <Tr>
                      <Td className="w-8"><button type="button" aria-label="Fee details" onClick={() => setOpen(isOpen && open.mode === 'lines' ? null : { id: inv.id, mode: 'lines' })} className="rounded p-1 hover:bg-muted">{isOpen && open.mode === 'lines' ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button></Td>
                      <Td><div className="font-medium">{fullName(inv.student)}</div><div className="text-xs text-muted-foreground">{inv.student.admissionNumber}{inv.section && ` · ${inv.section.label}`}</div></Td>
                      <Td>{inv.title}{inv.discountPaise > 0 && <div className="text-xs text-muted-foreground">{formatPaise(inv.discountPaise)} concession</div>}</Td>
                      <Td className="whitespace-nowrap">{formatDate(inv.dueDate)}{inv.overdue && <div className="text-xs text-destructive">{inv.daysOverdue} days late</div>}</Td>
                      <Td className="text-right tabular-nums">{formatPaise(inv.netPaise + inv.lateFeePaise)}{inv.lateFeePaise > 0 && <div className="text-xs text-muted-foreground">incl. {formatPaise(inv.lateFeePaise)} late fee</div>}</Td>
                      <Td className="text-right font-medium tabular-nums">{formatPaise(inv.balancePaise)}</Td>
                      <Td><Badge tone={st.tone}>{st.label}</Badge>{inv.cancelledReason && <div className="max-w-40 truncate text-xs text-muted-foreground" title={inv.cancelledReason}>{inv.cancelledReason}</div>}</Td>
                      <Td className="whitespace-nowrap text-right">
                        {canCollect && inv.balancePaise > 0 && inv.status !== 'CANCELLED' && <Button size="sm" onClick={() => setOpen({ id: inv.id, mode: 'collect' })}><Banknote className="h-4 w-4" />Collect</Button>}
                        {canManage && inv.lateFeePaise > 0 && !inv.lateFeeWaived && inv.lateFeeChargedPaise === 0 && <Button size="sm" variant="ghost" onClick={() => waive(inv)}>Waive late fee</Button>}
                        {canManage && inv.paidPaise === 0 && inv.status !== 'CANCELLED' && <Button size="sm" variant="ghost" onClick={() => setOpen({ id: inv.id, mode: 'cancel' })}>Cancel</Button>}
                      </Td>
                    </Tr>
                    {isOpen && (
                      <Tr><Td colSpan={8} className="bg-muted/40">
                        {open.mode === 'lines' ? <InvoiceLines invoiceId={inv.id} /> : open.mode === 'cancel' ? (
                          <CancelForm inv={inv} onDone={(done) => { setOpen(null); if (done) { setNotice({ text: `Invoice cancelled for ${fullName(inv.student)}` }); void reload(); } }} />
                        ) : <CollectForm inv={inv} onDone={(receiptId) => { setOpen(null); if (receiptId) { setNotice({ text: `Payment recorded for ${fullName(inv.student)}`, receiptId }); void reload(); } }} />}
                      </Td></Tr>
                    )}
                  </Fragment>
                );
              })}</TBody>
            </Table>
            <Pager page={data.page} totalPages={data.totalPages} onPage={setPage} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
