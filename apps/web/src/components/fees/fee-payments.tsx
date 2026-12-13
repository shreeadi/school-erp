'use client';

import { Receipt } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useMemo, useState } from 'react';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, type Paged, useApi } from '@/lib/api';
import { formatPaise, PAYMENT_METHOD_LABEL } from '@/lib/money';
import { formatDateTime, fullName, todayIso } from '@/lib/utils';
import { Pager } from './shared';
import type { Payment, StudentRef } from './types';

type Row = Payment & { student: StudentRef; invoice: { id: string; title: string } };

function RefundForm({ p, onDone }: { p: Row; onDone: (done: boolean) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined); setBusy(true);
    try { await api(`/fees/payments/${p.id}/refund`, { method: 'POST', json: { reason } }); onDone(true); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 p-2">
      <Field label={`Refund ${formatPaise(p.amountPaise)} on ${p.receiptNumber}`} hint={p.method === 'ONLINE' ? 'Razorpay returns the money to the card or account it came from.' : 'Hand the money back, then record it here. The invoice reopens.'}>
        <Input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="w-96" placeholder="Reason for the refund" />
      </Field>
      <Button type="submit" variant="destructive" disabled={busy}>{busy ? 'Refunding…' : 'Refund in full'}</Button><Button type="button" variant="ghost" onClick={() => onDone(false)}>Keep it</Button>
      {error && <ErrorNote message={error} />}
    </form>
  );
}

/** Every payment received, newest first, with the total for the filter. */
export function FeePayments() {
  const me = useSession();
  const canRefund = can(me, 'fees:manage', 'ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>();
  const path = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (method) p.set('method', method);
    if (status) p.set('status', status);
    return `/fees/payments?${p}`;
  }, [page, from, to, method, status]);
  const { data, error, loading, reload } = useApi<Paged<Row> & { collectedPaise: number }>(path);
  const reset = () => setPage(1);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From"><Input type="date" max={todayIso()} value={from} onChange={(e) => { setFrom(e.target.value); reset(); }} /></Field>
        <Field label="To"><Input type="date" max={todayIso()} value={to} onChange={(e) => { setTo(e.target.value); reset(); }} /></Field>
        <Field label="Method"><Select value={method} onChange={(e) => { setMethod(e.target.value); reset(); }} className="w-44"><option value="">All methods</option>{Object.entries(PAYMENT_METHOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Status"><Select value={status} onChange={(e) => { setStatus(e.target.value); reset(); }} className="w-36"><option value="">All</option><option value="SUCCESS">Received</option><option value="REFUNDED">Refunded</option></Select></Field>
        <Button variant="outline" onClick={() => { setFrom(todayIso()); setTo(todayIso()); reset(); }}>Today</Button>
      </div>
      {data && <div className="text-sm text-muted-foreground">{data.total} payments · <span className="font-medium text-foreground">{formatPaise(data.collectedPaise)}</span> received (refunds excluded)</div>}
      {notice && <div role="status" className="rounded-md border border-success/30 bg-success/10 p-3 text-sm text-success">{notice}</div>}
      <ErrorNote message={error?.message} />
      {loading && !data && <Loading />}
      {data && data.items.length === 0 && <Empty>No payments match.</Empty>}
      {data && data.items.length > 0 && (
        <Card>
          <CardContent className="overflow-x-auto px-2 pt-2">
            <Table>
              <THead><Tr><Th>Receipt</Th><Th>Date</Th><Th>Student</Th><Th>For</Th><Th>Method</Th><Th className="text-right">Amount</Th><Th /></Tr></THead>
              <TBody>{data.items.map((p) => (
                <Fragment key={p.id}>
                  <Tr>
                    <Td className="font-mono text-xs">{p.receiptNumber}</Td>
                    <Td className="whitespace-nowrap">{formatDateTime(p.paidAt)}</Td>
                    <Td><div className="font-medium">{fullName(p.student)}</div><div className="text-xs text-muted-foreground">{p.student.admissionNumber}</div></Td>
                    <Td>{p.invoice.title}</Td>
                    <Td>{PAYMENT_METHOD_LABEL[p.method] ?? p.method}{p.reference && <div className="max-w-40 truncate text-xs text-muted-foreground" title={p.reference}>{p.reference}</div>}{p.status === 'REFUNDED' && <Badge tone="muted">Refunded</Badge>}</Td>
                    <Td className={`text-right tabular-nums ${p.status === 'REFUNDED' ? 'text-muted-foreground line-through' : ''}`}>{formatPaise(p.amountPaise)}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <Link href={`/fees/receipts/${p.id}`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><Receipt className="h-4 w-4" />Receipt</Link>
                      {canRefund && p.status === 'SUCCESS' && <Button size="sm" variant="ghost" className="ml-2" onClick={() => setRefunding(p.id)}>Refund</Button>}
                    </Td>
                  </Tr>
                  {refunding === p.id && <Tr><Td colSpan={7} className="bg-muted/40"><RefundForm p={p} onDone={(done) => { setRefunding(null); if (done) { setNotice(`Refunded ${formatPaise(p.amountPaise)} to ${fullName(p.student)}`); void reload(); } }} /></Td></Tr>}
                </Fragment>
              ))}</TBody>
            </Table>
            <Pager page={data.page} totalPages={data.totalPages} onPage={setPage} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
