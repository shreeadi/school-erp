'use client';

import Link from 'next/link';
import { NoticesCard, type Notice } from '@/components/portal/notices';
import { StatTile } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty } from '@/components/ui/feedback';
import { Table, TBody, Td, Tr } from '@/components/ui/table';
import { useApi } from '@/lib/api';
import { formatDate, pct } from '@/lib/utils';

interface Summary {
  attendanceToday: { percent: number | null; absent: number; sectionsMarked: number; sections: number };
  attendance30Days: { percent: number | null };
  exams: { id: string; name: string; startDate: string; endDate: string; schedulePublished: boolean; resultsPublishedAt: string | null }[];
  pendingLeave: number | null;
  announcements: Notice[]; events: Notice[];
}

export function ManagementPortalSummary() {
  const { data } = useApi<Summary>('/portal/management/summary');
  if (!data) return null;
  return (
    <div className="mt-6 space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Attendance today" value={pct(data.attendanceToday.percent)} hint={`${data.attendanceToday.sectionsMarked} of ${data.attendanceToday.sections} sections marked`} />
        <StatTile label="Attendance, last 30 days" value={pct(data.attendance30Days.percent)} hint={<Link className="text-primary hover:underline" href="/attendance">School-wide report</Link>} />
        <StatTile label="Absent today" value={data.attendanceToday.absent} />
        <StatTile label="Leave awaiting decision" value={data.pendingLeave ?? '—'} hint={<Link className="text-primary hover:underline" href="/leave">Review</Link>} />
      </div>
      <Card>
        <CardHeader className="flex-row items-center justify-between"><CardTitle>Examinations</CardTitle><Link href="/exams" className="text-xs text-primary hover:underline">Manage exams</Link></CardHeader>
        <CardContent className="px-2">
          {data.exams.length === 0 ? <Empty>No exams scheduled.</Empty> : (
            <Table><TBody>{data.exams.map((e) => (
              <Tr key={e.id}>
                <Td><Link href={`/exams?exam=${e.id}`} className="font-medium hover:underline">{e.name}</Link><div className="text-xs text-muted-foreground">{formatDate(e.startDate)} to {formatDate(e.endDate)}</div></Td>
                <Td className="text-right">{e.resultsPublishedAt ? <Badge tone="success">Results published</Badge> : e.schedulePublished ? <Badge>Schedule published</Badge> : <Badge tone="muted">Draft</Badge>}</Td>
              </Tr>
            ))}</TBody></Table>
          )}
        </CardContent>
      </Card>
      <NoticesCard announcements={data.announcements} events={data.events} />
    </div>
  );
}
