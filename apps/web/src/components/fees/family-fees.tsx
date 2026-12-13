'use client';

import { CheckCircle2, ChevronDown, ChevronRight, CreditCard, Receipt } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { StatTile } from '@/components/portal/bits';
import { useStudentFocus } from '@/components/portal/child-picker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatPaise, invoiceState, PAYMENT_METHOD_LABEL } from '@/lib/money';
import { formatDate, formatDateTime } from '@/lib/utils';
import { InvoiceLines } from './invoice-lines';
import { payInvoice } from './razorpay';
import type { FeeAccount, OnlineStatus } from './types';

/** A parent's view of a child's fees: what is due, paying online, and receipts. */
export function FamilyFees() {
  const focus = useStudentFocus();
  const { data, error, loading, reload } = useApi<FeeAccount>(focus.studentId ? `/fees/students/${focus.studentId}` : null);
  const { data: online } = useApi<OnlineStatus>('/fees/online-payments');
  const [open, setOpen] = useState<string | null>(null);
  const [paying, setPaying] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string; receiptId?: string }>();

  const pay = async (invoiceId: string) => {
    setPaying(invoiceId); setMessage(undefined);
    try {
      const r = await payInvoice(invoiceId);
      if (r.kind === 'paid') setMessage({ tone: 'ok', text: `Payment received. Receipt ${r.receiptNumber ?? ''}`.trim(), receiptId: r.paymentId });
      if (r.kind === 'failed') setMessage({ tone: 'error', text: r.message });
    } catch (e) {
      setMessage({ tone: 'error', text: (e as Error).message });
    } finally {
      setPaying(null);
      void reload();
    }
  };

  const payable = Boolean(data?.canPayOnline && online?.enabled);
  return (
    <div className="space-y-6">
      <PageHeader title="Fees" description="What is due for the year, paying online and your receipts" actions={focus.picker} />
      {online?.enabled && online.testMode && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Online payment is in <strong>test mode</strong>. Use Razorpay&apos;s test cards or UPI ID <code>success@razorpay</code>; no real money moves.</div>}
      {message && (
        message.tone === 'ok'
          ? <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-success/30 bg-success/10 p-3 text-sm text-success"><CheckCircle2 className="h-4 w-4" />{message.text}{message.receiptId && <Link className="font-medium underline" href={`/fees/receipts/${message.receiptId}`}>View receipt</Link>}</div>
          : <ErrorNote message={message.text} />
      )}
      {(!focus.ready || loading) && <Loading />}
      {focus.isParent && focus.children.length === 0 && <Empty>No children are linked to your account yet. Please contact the school office.</Empty>}
      <ErrorNote message={error?.message} />
      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Due now" value={formatPaise(data.totals.duePaise)} tone={data.totals.overduePaise > 0 ? 'danger' : undefined} hint={data.totals.overduePaise > 0 ? `${formatPaise(data.totals.overduePaise)} is overdue` : data.totals.duePaise > 0 ? 'Nothing overdue' : 'All paid'} />
            <StatTile label="Next installment" value={data.nextDue ? formatDate(data.nextDue.dueDate) : '—'} hint={data.nextDue ? `${data.nextDue.title}: ${formatPaise(data.nextDue.balancePaise)}` : 'Nothing left to pay'} />
            <StatTile label="Paid this year" value={formatPaise(data.totals.paidPaise)} tone="success" hint={`of ${formatPaise(data.totals.billedPaise + data.totals.lateFeePaise)} billed`} />
            <StatTile label="Concessions" value={formatPaise(data.totals.discountPaise)} hint={data.concessions.map((c) => c.reason).join(', ') || 'None'} />
          </div>

          <Card>
            <CardHeader><CardTitle>Installments</CardTitle><CardDescription>{payable ? 'Pay any installment online by card, UPI or net banking.' : 'Pay at the school office by cash, cheque or bank transfer.'}</CardDescription></CardHeader>
            <CardContent className="overflow-x-auto px-2">
              {data.invoices.length === 0 ? <Empty>No fees have been billed for this year yet.</Empty> : (
                <Table>
                  <THead><Tr><Th /><Th>Installment</Th><Th>Due</Th><Th className="text-right">Amount</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th><Th>Status</Th><Th /></Tr></THead>
                  <TBody>{data.invoices.map((inv) => {
                    const st = invoiceState(inv);
                    return (
                      <Fragment key={inv.id}>
                        <Tr>
                          <Td className="w-8"><button type="button" aria-label={open === inv.id ? 'Hide details' : 'Show details'} onClick={() => setOpen(open === inv.id ? null : inv.id)} className="rounded p-1 hover:bg-muted">{open === inv.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button></Td>
                          <Td className="font-medium">{inv.title}</Td>
                          <Td className="whitespace-nowrap">{formatDate(inv.dueDate)}{inv.overdue && <div className="text-xs text-destructive">{inv.daysOverdue} days late</div>}</Td>
                          <Td className="text-right tabular-nums">{formatPaise(inv.netPaise + inv.lateFeePaise)}{inv.lateFeePaise > 0 && <div className="text-xs text-muted-foreground">incl. {formatPaise(inv.lateFeePaise)} late fee</div>}</Td>
                          <Td className="text-right tabular-nums">{formatPaise(inv.paidPaise)}</Td>
                          <Td className="text-right font-medium tabular-nums">{formatPaise(inv.balancePaise)}</Td>
                          <Td><Badge tone={st.tone}>{st.label}</Badge></Td>
                          <Td className="text-right">{payable && inv.balancePaise > 0 && inv.status !== 'CANCELLED' && (
                            <Button size="sm" disabled={paying !== null} onClick={() => pay(inv.id)}><CreditCard className="h-4 w-4" />{paying === inv.id ? 'Opening…' : `Pay ${formatPaise(inv.balancePaise)}`}</Button>
                          )}</Td>
                        </Tr>
                        {open === inv.id && <Tr><Td colSpan={8} className="bg-muted/40"><InvoiceLines invoiceId={inv.id} /></Td></Tr>}
                      </Fragment>
                    );
                  })}</TBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Receipts</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto px-2">
              {data.payments.length === 0 ? <Empty>No payments yet.</Empty> : (
                <Table>
                  <THead><Tr><Th>Receipt</Th><Th>Date</Th><Th>Method</Th><Th className="text-right">Amount</Th><Th /></Tr></THead>
                  <TBody>{data.payments.map((p) => (
                    <Tr key={p.id}>
                      <Td className="font-mono text-xs">{p.receiptNumber}</Td>
                      <Td>{formatDateTime(p.paidAt)}</Td>
                      <Td>{PAYMENT_METHOD_LABEL[p.method] ?? p.method}{p.status === 'REFUNDED' && <Badge tone="muted" className="ml-2">Refunded</Badge>}</Td>
                      <Td className="text-right tabular-nums">{formatPaise(p.amountPaise)}</Td>
                      <Td className="text-right"><Link href={`/fees/receipts/${p.id}`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><Receipt className="h-4 w-4" />Receipt</Link></Td>
                    </Tr>
                  ))}</TBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
