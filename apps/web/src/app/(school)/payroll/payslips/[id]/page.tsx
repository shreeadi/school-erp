'use client';

import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import type { Payslip } from '@/components/payroll/payroll';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorNote, Loading } from '@/components/ui/feedback';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { formatDate } from '@/lib/utils';

interface PayslipData extends Payslip {
  school: { name: string; city: string | null };
  bank: { bankName: string | null; account: string | null; pan: string | null } | null;
}

/** A printable payslip. */
export default function PayslipPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, loading } = useApi<PayslipData>(`/payroll/payslips/${id}`);
  if (loading) return <Loading />;
  if (error || !data) return <ErrorNote message={error?.message ?? 'Payslip not found'} />;
  const earnings = data.lines.filter((l) => l.kind === 'EARNING');
  const deductions = data.lines.filter((l) => l.kind === 'DEDUCTION');
  const rows = Math.max(earnings.length, deductions.length);
  const d = data.lopDetail;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="no-print flex items-center justify-between">
        <Link href="/payroll" className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ArrowLeft className="h-4 w-4" />Payroll</Link>
        <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" />Print or save as PDF</Button>
      </div>
      <Card className="print-plain">
        <CardContent className="space-y-6 p-8">
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div>
              <div className="text-xl font-semibold">{data.school.name}</div>
              {data.school.city && <div className="text-sm text-muted-foreground">{data.school.city}</div>}
            </div>
            <div className="text-right">
              <div className="text-sm font-semibold uppercase tracking-wide text-indigo-700">Payslip</div>
              <div className="font-medium">{data.monthLabel}</div>
              {data.run.status === 'DRAFT' && <div className="text-xs font-medium text-amber-700">Draft: not final</div>}
              {data.run.paidAt && <div className="text-xs text-muted-foreground">Paid {formatDate(data.run.paidAt)}</div>}
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
            <dt className="text-muted-foreground">Name</dt><dd className="font-medium">{data.staff.user.fullName}</dd>
            <dt className="text-muted-foreground">Employee code</dt><dd>{data.staff.employeeCode}</dd>
            <dt className="text-muted-foreground">Designation</dt><dd>{data.staff.designation}</dd>
            <dt className="text-muted-foreground">Department</dt><dd>{data.staff.department?.name ?? '—'}</dd>
            <dt className="text-muted-foreground">Working days</dt><dd className="tabular-nums">{data.workingDays}</dd>
            <dt className="text-muted-foreground">Paid days</dt><dd className="tabular-nums">{data.paidDays}</dd>
            {data.bank && <><dt className="text-muted-foreground">Bank</dt><dd>{[data.bank.bankName, data.bank.account].filter(Boolean).join(' ') || '—'}</dd></>}
            {data.bank?.pan && <><dt className="text-muted-foreground">PAN</dt><dd>{data.bank.pan}</dd></>}
          </dl>
          {data.lopDays > 0 && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              Loss of pay: {data.lopDays} day{data.lopDays === 1 ? '' : 's'} ({[d.absent && `${d.absent} absent`, d.halfDays && `${d.halfDays} from half days`, d.unpaidLeave && `${d.unpaidLeave} unpaid leave`, d.beforeJoining && `${d.beforeJoining} before joining`].filter(Boolean).join(', ')}).
            </p>
          )}
          <Table>
            <THead><Tr><Th>Earnings</Th><Th className="text-right">Amount</Th><Th>Deductions</Th><Th className="text-right">Amount</Th></Tr></THead>
            <TBody>
              {Array.from({ length: rows }, (_, i) => (
                <Tr key={i}>
                  <Td>{earnings[i]?.name ?? ''}</Td><Td className="text-right tabular-nums">{earnings[i] ? formatPaise(earnings[i].amountPaise) : ''}</Td>
                  <Td>{deductions[i]?.name ?? ''}</Td><Td className="text-right tabular-nums">{deductions[i] ? formatPaise(deductions[i].amountPaise) : ''}</Td>
                </Tr>
              ))}
              <Tr><Td className="font-medium">Gross earnings</Td><Td className="text-right font-medium tabular-nums">{formatPaise(data.grossPaise)}</Td><Td className="font-medium">Total deductions</Td><Td className="text-right font-medium tabular-nums">{formatPaise(data.deductionsPaise)}</Td></Tr>
            </TBody>
          </Table>
          <div className="flex items-end justify-between rounded-lg bg-indigo-50 p-4">
            <div className="text-sm text-muted-foreground">Net pay</div>
            <div className="text-2xl font-semibold tabular-nums text-indigo-900">{formatPaise(data.netPaise)}</div>
          </div>
          {data.note && <p className="text-sm text-muted-foreground">Note: {data.note}</p>}
          <p className="text-xs text-muted-foreground">This is a computer-generated payslip and needs no signature.</p>
        </CardContent>
      </Card>
    </div>
  );
}
