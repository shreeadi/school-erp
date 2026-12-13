'use client';

import { CalendarDays, Megaphone, Pin } from 'lucide-react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty } from '@/components/ui/feedback';
import { formatDate } from '@/lib/utils';

export interface Notice { id: string; title: string; body: string; audience: string; eventDate: string | null; isPinned: boolean; publishedAt: string; createdBy: { fullName: string } }

export function NoticesCard({ announcements, events }: { announcements: Notice[]; events: Notice[] }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><Megaphone className="h-4 w-4" />Announcements</CardTitle><Link href="/announcements" className="text-xs text-primary hover:underline">All notices</Link></CardHeader>
        <CardContent className="space-y-3">
          {announcements.length === 0 ? <Empty>No announcements.</Empty> : announcements.map((a) => (
            <div key={a.id} className="border-b border-border pb-3 last:border-0 last:pb-0">
              <div className="flex items-center gap-1.5 text-sm font-medium">{a.isPinned && <Pin className="h-3.5 w-3.5 text-primary" />}{a.title}</div>
              <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{a.body}</p>
              <div className="mt-1 text-xs text-muted-foreground">{a.createdBy.fullName} · {formatDate(a.publishedAt)}</div>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><CalendarDays className="h-4 w-4" />Upcoming events</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {events.length === 0 ? <Empty>No upcoming events.</Empty> : events.map((e) => (
            <div key={e.id} className="flex gap-3">
              <div className="w-14 shrink-0 rounded-md bg-primary/10 py-1.5 text-center text-primary">
                <div className="text-lg font-semibold leading-none">{new Date(e.eventDate!).getUTCDate()}</div>
                <div className="text-[11px] uppercase">{new Date(e.eventDate!).toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' })}</div>
              </div>
              <div className="min-w-0"><div className="text-sm font-medium">{e.title}</div><p className="line-clamp-2 text-sm text-muted-foreground">{e.body}</p></div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
