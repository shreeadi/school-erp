'use client';

import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { AnswerText } from '@/components/ai/answer';
import { AiSettings } from '@/components/ai/ai-settings';
import { Tabs } from '@/components/fees/shared';
import { PercentBars, PercentLine } from '@/components/portal/charts';
import { StatTile } from '@/components/portal/bits';
import { can, useSession } from '@/components/shell/session';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { api, useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { formatDate, pct } from '@/lib/utils';

interface Analytics {
  generatedFor: string;
  academicYear: string | null;
  students: { active: number };
  attendance: { weekly: { weekStart: string; percent: number | null }[]; last30Days: number | null; byClass: { sectionId: string; className: string; percent: number | null }[]; threshold: number };
  results: { exam: string; averagePercent: number | null; passRate: number | null; byClass: { className: string; averagePercent: number | null }[]; bySubject: { subject: string; averagePercent: number | null }[] } | null;
  studentsNeedingAttention: { high: number; medium: number; topClasses: { sectionId: string; className: string; high: number; medium: number }[] } | null;
  fees: { billedPaise: number; collectedPaise: number; collectionRate: number | null; overdueInvoices: number; overduePaise: number } | null;
  admissions: { byStatus: Record<string, number> } | null;
  library: { onLoan: number; overdue: number } | null;
  staff: { pendingLeave: number; markedToday: number; presentToday: number } | null;
  highlights: string[];
}

type Tab = 'overview' | 'settings';

function Overview() {
  const { data, error, loading } = useApi<Analytics>('/ai/analytics/overview');
  const [briefing, setBriefing] = useState<{ text: string | null; reason: string | null } | null>(null);
  const [writing, setWriting] = useState(false);

  async function brief() {
    setWriting(true);
    try {
      const r = await api<{ available: boolean; summary: string | null; reason: string | null }>('/ai/analytics/briefing', { method: 'POST' });
      setBriefing({ text: r.summary, reason: r.available ? null : r.reason });
    } catch (e) {
      setBriefing({ text: null, reason: (e as Error).message });
    } finally {
      setWriting(false);
    }
  }

  if (loading && !data) return <Loading label="Working out the figures" />;
  if (!data) return <ErrorNote message={error?.message} />;
  const att = data.attendance;
  const need = data.studentsNeedingAttention;
  const open = data.admissions ? ['ENQUIRY', 'APPLIED', 'INTERVIEW', 'OFFERED'].reduce((s, k) => s + (data.admissions!.byStatus[k] ?? 0), 0) : 0;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Attendance, last 30 days" value={pct(att.last30Days)} tone={att.last30Days !== null && att.last30Days < att.threshold ? 'danger' : undefined} hint={`${data.students.active} students`} />
        <StatTile label={data.results ? `Average, ${data.results.exam}` : 'Latest exam'} value={pct(data.results?.averagePercent ?? null)} hint={data.results ? `${pct(data.results.passRate)} of papers passed` : undefined} />
        {need && <StatTile label="Students to look at" value={need.high} tone={need.high ? 'danger' : undefined} hint={`${need.medium} more with one concern`} />}
        {data.fees && <StatTile label="Fees collected" value={pct(data.fees.collectionRate)} hint={`${formatPaise(data.fees.overduePaise)} overdue on ${data.fees.overdueInvoices} invoices`} />}
      </div>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Highlights</CardTitle>
            <CardDescription>As of {formatDate(data.generatedFor)}{data.academicYear ? `, academic year ${data.academicYear}` : ''}. The AI briefing sees these totals, never individual students.</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={brief} disabled={writing}>{writing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}AI briefing</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="list-disc space-y-1 pl-5 text-sm">{data.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
          {briefing?.text && <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-4"><div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-indigo-700"><Sparkles className="size-3.5" />AI briefing</div><AnswerText text={briefing.text} /></div>}
          {briefing?.reason && <p className="text-sm text-muted-foreground">No briefing: {briefing.reason}.</p>}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Attendance by week</CardTitle><CardDescription>Dashed line: the school&apos;s {att.threshold}% mark</CardDescription></CardHeader>
          <CardContent><PercentLine label="Attendance by week" reference={att.threshold} data={att.weekly.map((w) => ({ name: formatDate(w.weekStart).replace(/ \d{4}$/, ''), value: w.percent }))} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Attendance by class</CardTitle><CardDescription>Last 30 days</CardDescription></CardHeader>
          <CardContent><PercentBars label="Attendance by class" reference={att.threshold} data={att.byClass.map((c) => ({ name: c.className.replace('Class ', '').replace(' ', ''), value: c.percent }))} /></CardContent>
        </Card>
        {data.results && (
          <>
            <Card>
              <CardHeader><CardTitle>{data.results.exam}: by class</CardTitle><CardDescription>Average percentage</CardDescription></CardHeader>
              <CardContent><PercentBars label="Exam average by class" data={data.results.byClass.map((c) => ({ name: c.className.replace('Class ', ''), value: c.averagePercent }))} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>{data.results.exam}: by subject</CardTitle><CardDescription>Lowest first</CardDescription></CardHeader>
              <CardContent><PercentBars label="Exam average by subject" data={data.results.bySubject.map((s) => ({ name: s.subject, value: s.averagePercent }))} /></CardContent>
            </Card>
          </>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {need && <StatTile label="Classes with most flags" value={need.topClasses[0]?.className ?? '—'} hint={need.topClasses.slice(0, 3).map((c) => `${c.className}: ${c.high} to talk to first, ${c.medium} to watch`).join(' · ') || undefined} />}
        {data.admissions && <StatTile label="Open admission applications" value={open} hint={`${data.admissions.byStatus.ADMITTED ?? 0} admitted`} />}
        {data.library && <StatTile label="Library books overdue" value={data.library.overdue} hint={`${data.library.onLoan} on loan`} tone={data.library.overdue ? 'danger' : undefined} />}
        {data.staff && <StatTile label="Staff leave to decide" value={data.staff.pendingLeave} hint={data.staff.markedToday ? `${data.staff.presentToday} of ${data.staff.markedToday} staff present today` : 'Staff attendance not marked today'} />}
      </div>
    </div>
  );
}

export default function AnalyticsPage() {
  const me = useSession();
  const manage = can(me, 'ai:manage', 'ALL');
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <div className="space-y-6">
      <PageHeader title="School analytics" description="How the school is doing, from live records, with a written briefing on request" />
      {manage && <Tabs value={tab} tabs={[{ id: 'overview', label: 'Overview' }, { id: 'settings', label: 'AI settings' }]} onChange={setTab} />}
      {tab === 'overview' ? <Overview /> : <AiSettings />}
    </div>
  );
}
