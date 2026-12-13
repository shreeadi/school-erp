'use client';

import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorNote, Loading } from '@/components/ui/feedback';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatPaise, PAYMENT_METHOD_LABEL } from '@/lib/money';
import { formatDate, formatDateTime, fullName } from '@/lib/utils';

interface ReceiptData {
  id: string; amountPaise: number; method: string; status: 'SUCCESS' | 'REFUNDED'; receiptNumber: string; reference: string | null; note: string | null;
  paidAt: string; refundedAt: string | null; refundReason: string | null; gatewayPaymentId: string | null;
  collectedBy: { fullName: string; userType: string } | null;
  school: { name: string; city: string | null; state: string | null; boardName: string | null };
  student: { firstName: string; lastName: string | null; admissionNumber: string; section: string | null };
  invoice: { title: string; dueDate: string; netPaise: number; paidPaise: number; discountPaise: number; lateFeeChargedPaise: number; status: string; academicYear: { name: string }; lines: { name: string; amountPaise: number; discountPaise: number }[] };
}

/** A printable fee receipt. */
export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, loading } = useApi<ReceiptData>(`/fees/payments/${id}`);
  if (loading) return <Loading />;
  if (error || !data) return <ErrorNote message={error?.message ?? 'Receipt not found'} />;
  const inv = data.invoice;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="no-print flex items-center justify-between">
        <Link href="/fees" className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ArrowLeft className="h-4 w-4" />Fees</Link>
        <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" />Print or save as PDF</Button>
      </div>
      <Card className="print-plain">
        <CardContent className="space-y-6 p-8">
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div>
              <div className="text-xl font-semibold">{data.school.name}</div>
              <div className="text-sm text-muted-foreground">{[data.school.city, data.school.state].filter(Boolean).join(', ')}{data.school.boardName && ` · ${data.school.boardName}`}</div>
            </div>
            <div className="text-right">
              <div className="text-sm font-semibold uppercase tracking-wide text-indigo-700">Fee receipt</div>
              <div className="font-mono text-sm">{data.receiptNumber}</div>
              <div className="text-xs text-muted-foreground">{formatDateTime(data.paidAt)}</div>
            </div>
          </div>
          {data.status === 'REFUNDED' && <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">Refunded on {formatDate(data.refundedAt)}{data.refundReason && `: ${data.refundReason}`}. This receipt is no longer valid.</div>}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Student</dt><dd className="font-medium">{fullName(data.student)}</dd>
            <dt className="text-muted-foreground">Admission no.</dt><dd>{data.student.admissionNumber}</dd>
            {data.student.section && <><dt className="text-muted-foreground">Class</dt><dd>{data.student.section}</dd></>}
            <dt className="text-muted-foreground">For</dt><dd>{inv.title}{!inv.title.includes(inv.academicYear.name) && ` · ${inv.academicYear.name}`}</dd>
            <dt className="text-muted-foreground">Paid by</dt><dd>{PAYMENT_METHOD_LABEL[data.method] ?? data.method}{data.reference && ` · ${data.reference}`}</dd>
            {data.collectedBy && <><dt className="text-muted-foreground">{data.collectedBy.userType === 'STAFF' ? 'Received by' : 'Paid online by'}</dt><dd>{data.collectedBy.fullName}</dd></>}
          </dl>
          <Table>
            <THead><Tr><Th>Fee</Th><Th className="text-right">Amount</Th><Th className="text-right">Concession</Th></Tr></THead>
            <TBody>
              {inv.lines.map((l) => <Tr key={l.name}><Td>{l.name}</Td><Td className="text-right tabular-nums">{formatPaise(l.amountPaise)}</Td><Td className="text-right tabular-nums">{l.discountPaise ? `− ${formatPaise(l.discountPaise)}` : '—'}</Td></Tr>)}
              {inv.lateFeeChargedPaise > 0 && <Tr><Td>Late fee</Td><Td className="text-right tabular-nums">{formatPaise(inv.lateFeeChargedPaise)}</Td><Td /></Tr>}
              <Tr><Td className="font-medium">Installment total</Td><Td className="text-right font-medium tabular-nums" colSpan={2}>{formatPaise(inv.netPaise + inv.lateFeeChargedPaise)}</Td></Tr>
            </TBody>
          </Table>
          <div className="flex items-end justify-between rounded-lg bg-indigo-50 p-4">
            <div className="text-sm text-muted-foreground">Amount received</div>
            <div className="text-2xl font-semibold tabular-nums text-indigo-900">{formatPaise(data.amountPaise)}</div>
          </div>
          <p className="text-xs text-muted-foreground">Paid on this installment so far: {formatPaise(inv.paidPaise)}. {data.note}</p>
          <p className="text-xs text-muted-foreground">This is a computer-generated receipt and needs no signature.</p>
        </CardContent>
      </Card>
    </div>
  );
}
