'use client';

import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { ErrorNote, Loading } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import type { InvoiceDetail } from './types';

/** The fee heads behind an invoice, with concessions and the late fee. */
export function InvoiceLines({ invoiceId }: { invoiceId: string }) {
  const { data, error, loading } = useApi<InvoiceDetail>(`/fees/invoices/${invoiceId}`);
  if (loading) return <Loading />;
  if (error || !data) return <ErrorNote message={error?.message} />;
  return (
    <Table>
      <THead><Tr><Th>Fee</Th><Th className="text-right">Amount</Th><Th className="text-right">Concession</Th><Th className="text-right">Payable</Th></Tr></THead>
      <TBody>
        {data.lines.map((l) => (
          <Tr key={l.id}><Td>{l.name}</Td><Td className="text-right tabular-nums">{formatPaise(l.amountPaise)}</Td><Td className="text-right tabular-nums">{l.discountPaise ? `− ${formatPaise(l.discountPaise)}` : '—'}</Td><Td className="text-right tabular-nums">{formatPaise(l.amountPaise - l.discountPaise)}</Td></Tr>
        ))}
        {data.lateFeePaise > 0 && <Tr><Td colSpan={3}>Late fee</Td><Td className="text-right tabular-nums">{formatPaise(data.lateFeePaise)}</Td></Tr>}
        {data.lateFeeWaived && <Tr><Td colSpan={4} className="text-xs text-muted-foreground">Late fee waived by the school</Td></Tr>}
        <Tr><Td colSpan={3} className="font-medium">Paid so far</Td><Td className="text-right tabular-nums">{formatPaise(data.paidPaise)}</Td></Tr>
        <Tr><Td colSpan={3} className="font-semibold">Balance</Td><Td className="text-right font-semibold tabular-nums">{formatPaise(data.balancePaise)}</Td></Tr>
      </TBody>
    </Table>
  );
}
