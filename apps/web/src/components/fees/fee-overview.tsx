'use client';

import Link from 'next/link';
import { StatTile } from '@/components/portal/bits';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatPaise, formatPaiseShort, PAYMENT_METHOD_LABEL } from '@/lib/money';
import { formatDate, fullName, pct } from '@/lib/utils';
import type { StudentRef } from './types';

interface Summary {
  academicYear: { id: string; name: string }; date: string;
  totals: { billedPaise: number; discountPaise: number; lateFeePaise: number; collectedPaise: number; outstandingPaise: number; overduePaise: number; overdueInvoices: number; invoices: number; collectionRatePercent: number | null };
  byGrade: { gradeId: string; grade: string; billedPaise: number; collectedPaise: number; outstandingPaise: number; overduePaise: number; students: number }[];
  byMethod: { method: string; amountPaise: number }[];
  last30Days: { date: string; amountPaise: number }[];
  topOverdue: { student: StudentRef; grade: string; overduePaise: number; oldestDueDate: string; daysOverdue: number }[];
}

/** Collection position for the year: totals, by class, by method, and who owes the most. */
export function FeeOverview({ onOpenStudent }: { onOpenStudent: (search: string) => void }) {
  const { data, error, loading } = useApi<Summary>('/fees/reports/summary');
  if (loading) return <Loading />;
  if (error || !data) return <ErrorNote message={error?.message} />;
  const t = data.totals;
  const last30 = data.last30Days.reduce((n, d) => n + d.amountPaise, 0);
  const peak = Math.max(1, ...data.last30Days.map((d) => d.amountPaise));
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={`Billed, ${data.academicYear.name}`} value={formatPaiseShort(t.billedPaise)} hint={`${t.invoices} invoices · ${formatPaiseShort(t.discountPaise)} in concessions`} />
        <StatTile label="Collected" value={formatPaiseShort(t.collectedPaise)} tone="success" hint={`${pct(t.collectionRatePercent)} of billed and late fees`} />
        <StatTile label="Outstanding" value={formatPaiseShort(t.outstandingPaise)} hint={`incl. ${formatPaiseShort(t.lateFeePaise)} late fees`} />
        <StatTile label="Overdue" value={formatPaiseShort(t.overduePaise)} tone={t.overduePaise > 0 ? 'danger' : undefined} hint={`${t.overdueInvoices} invoices past due`} />
      </div>

      <Card>
        <CardHeader><CardTitle>Collections, last 30 days</CardTitle></CardHeader>
        <CardContent>
          {data.last30Days.length === 0 ? <Empty>No collections in the last 30 days.</Empty> : (
            <>
              <div className="flex h-32 items-end gap-1" aria-label={`Daily collections, ${formatPaise(last30)} in total`}>
                {data.last30Days.map((d) => (
                  <div key={d.date} title={`${formatDate(d.date)}: ${formatPaise(d.amountPaise)}`} className="flex-1 rounded-t bg-indigo-500/80 hover:bg-indigo-600" style={{ height: `${Math.max(4, (d.amountPaise / peak) * 100)}%` }} />
                ))}
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{formatPaise(last30)} collected over {data.last30Days.length} days with payments.</p>
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>By class</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto px-2">
            <Table>
              <THead><Tr><Th>Class</Th><Th className="text-right">Students</Th><Th className="text-right">Billed</Th><Th className="text-right">Collected</Th><Th className="text-right">Outstanding</Th><Th className="text-right">Overdue</Th></Tr></THead>
              <TBody>{data.byGrade.map((g) => (
                <Tr key={g.gradeId}>
                  <Td className="font-medium">{g.grade}</Td><Td className="text-right tabular-nums">{g.students}</Td>
                  <Td className="text-right tabular-nums">{formatPaiseShort(g.billedPaise)}</Td><Td className="text-right tabular-nums">{formatPaiseShort(g.collectedPaise)}</Td>
                  <Td className="text-right tabular-nums">{formatPaiseShort(g.outstandingPaise)}</Td>
                  <Td className={`text-right tabular-nums ${g.overduePaise > 0 ? 'text-destructive' : ''}`}>{formatPaiseShort(g.overduePaise)}</Td>
                </Tr>
              ))}</TBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>By payment method</CardTitle></CardHeader>
          <CardContent className="px-2">
            {data.byMethod.length === 0 ? <Empty>No payments yet.</Empty> : (
              <Table><TBody>{data.byMethod.map((m) => (
                <Tr key={m.method}><Td>{PAYMENT_METHOD_LABEL[m.method] ?? m.method}</Td><Td className="text-right tabular-nums">{formatPaise(m.amountPaise)}</Td></Tr>
              ))}</TBody></Table>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Largest overdue balances</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto px-2">
          {data.topOverdue.length === 0 ? <Empty>Nothing is overdue.</Empty> : (
            <Table>
              <THead><Tr><Th>Student</Th><Th>Class</Th><Th>Oldest due date</Th><Th className="text-right">Overdue</Th></Tr></THead>
              <TBody>{data.topOverdue.map((o) => (
                <Tr key={o.student.id}>
                  <Td><button type="button" className="font-medium text-primary hover:underline" onClick={() => onOpenStudent(o.student.admissionNumber)}>{fullName(o.student)}</button><div className="text-xs text-muted-foreground">{o.student.admissionNumber}</div></Td>
                  <Td>{o.grade}</Td>
                  <Td>{formatDate(o.oldestDueDate)}<div className="text-xs text-destructive">{o.daysOverdue} days</div></Td>
                  <Td className="text-right font-medium tabular-nums text-destructive">{formatPaise(o.overduePaise)}</Td>
                </Tr>
              ))}</TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** Dashboard for fee staff (e.g. the accountant) who have no school-wide dashboard. */
export function FeeDeskDashboard() {
  const { data, error } = useApi<Summary>('/fees/reports/summary');
  if (error) return <ErrorNote message={error.message} />;
  if (!data) return <Loading />;
  const t = data.totals;
  const today = data.last30Days.find((d) => d.date === data.date)?.amountPaise ?? 0;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Fees collected today" value={formatPaise(today)} hint={<Link className="text-primary hover:underline" href="/fees?tab=payments">Collections register</Link>} />
        <StatTile label="Collected this year" value={formatPaiseShort(t.collectedPaise)} tone="success" hint={`${pct(t.collectionRatePercent)} of billed and late fees`} />
        <StatTile label="Outstanding" value={formatPaiseShort(t.outstandingPaise)} hint={`${t.invoices} invoices in ${data.academicYear.name}`} />
        <StatTile label="Fees overdue" value={formatPaiseShort(t.overduePaise)} tone={t.overduePaise > 0 ? 'danger' : undefined} hint={<Link className="text-primary hover:underline" href="/fees?tab=invoices&overdue=1">{t.overdueInvoices} overdue invoices</Link>} />
      </div>
      <Card>
        <CardHeader className="flex-row items-center justify-between"><CardTitle>Largest overdue balances</CardTitle><Link href="/fees" className="text-xs text-primary hover:underline">Open the fee desk</Link></CardHeader>
        <CardContent className="px-2">
          {data.topOverdue.length === 0 ? <Empty>Nothing is overdue.</Empty> : (
            <Table><TBody>{data.topOverdue.slice(0, 8).map((o) => (
              <Tr key={o.student.id}>
                <Td><div className="font-medium">{fullName(o.student)}</div><div className="text-xs text-muted-foreground">{o.student.admissionNumber} · {o.grade}</div></Td>
                <Td className="text-xs text-destructive">{o.daysOverdue} days</Td>
                <Td className="text-right font-medium tabular-nums text-destructive">{formatPaise(o.overduePaise)}</Td>
              </Tr>
            ))}</TBody></Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
