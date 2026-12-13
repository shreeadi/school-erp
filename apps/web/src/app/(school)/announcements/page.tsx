'use client';

import { CalendarDays, Pin, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Textarea } from '@/components/portal/bits';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { api, useApi } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/utils';

interface Announcement {
  id: string; title: string; body: string; audience: string; gradeIds: string[]; sectionIds: string[]; eventDate: string | null;
  isPinned: boolean; publishedAt: string; createdBy: { id: string; fullName: string }; canDelete?: boolean;
}

const AUDIENCE_LABEL: Record<string, string> = {
  EVERYONE: 'Everyone', STAFF: 'Staff', STUDENTS: 'Students', GUARDIANS: 'Parents', STUDENTS_AND_GUARDIANS: 'Students and parents',
};

function NewAnnouncement({ onDone }: { onDone: () => void }) {
  const me = useSession();
  const office = can(me, 'announcements:manage', 'ALL');
  const mySections = useMemo(() => {
    const m = new Map<string, string>();
    me.teaching?.classTeacherOf.forEach((s) => m.set(s.sectionId, s.label));
    me.teaching?.subjects.forEach((s) => m.set(s.sectionId, s.label));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  }, [me.teaching]);
  const grades = useApi<{ id: string; name: string }[]>(office ? '/academics/grades' : null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState(office ? 'EVERYONE' : 'STUDENTS_AND_GUARDIANS');
  const [gradeIds, setGradeIds] = useState<string[]>([]);
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [eventDate, setEventDate] = useState('');
  const [isPinned, setPinned] = useState(false);
  const [error, setError] = useState<string>();
  const audiences = office ? Object.keys(AUDIENCE_LABEL) : ['STUDENTS_AND_GUARDIANS', 'STUDENTS', 'GUARDIANS'];
  const toggle = (list: string[], set: (v: string[]) => void, id: string, on: boolean) => set(on ? [...list, id] : list.filter((x) => x !== id));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      await api('/announcements', { method: 'POST', json: { title, body, audience, gradeIds, sectionIds, eventDate: eventDate || undefined, isPinned: office ? isPinned : undefined } });
      onDone();
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>New notice</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2"><Field label="Title"><Input required minLength={3} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field></div>
          <div className="md:col-span-2"><Field label="Message"><Textarea required value={body} onChange={(e) => setBody(e.target.value)} /></Field></div>
          <Field label="Who should see it"><Select value={audience} onChange={(e) => setAudience(e.target.value)}>{audiences.map((a) => <option key={a} value={a}>{AUDIENCE_LABEL[a]}</option>)}</Select></Field>
          <Field label="Event date (optional)" hint="Adds it to the events calendar"><Input type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} /></Field>
          {office && audience !== 'STAFF' && (
            <div className="md:col-span-2"><Field label="Limit to classes" hint="Leave empty for the whole school">
              <div className="flex flex-wrap gap-3 pt-1">{(grades.data ?? []).map((g) => (
                <label key={g.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={gradeIds.includes(g.id)} onChange={(e) => toggle(gradeIds, setGradeIds, g.id, e.target.checked)} />{g.name}</label>
              ))}</div>
            </Field></div>
          )}
          {!office && (
            <div className="md:col-span-2"><Field label="Sections" hint="Only sections you teach">
              <div className="flex flex-wrap gap-3 pt-1">{mySections.map(([id, label]) => (
                <label key={id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={sectionIds.includes(id)} onChange={(e) => toggle(sectionIds, setSectionIds, id, e.target.checked)} />{label}</label>
              ))}</div>
            </Field></div>
          )}
          {office && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={isPinned} onChange={(e) => setPinned(e.target.checked)} />Pin to the top</label>}
          {error && <div className="md:col-span-2"><ErrorNote message={error} /></div>}
          <div className="flex gap-2 md:col-span-2"><Button type="submit" disabled={!office && !sectionIds.length}>Publish</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

export default function AnnouncementsPage() {
  const me = useSession();
  const { data, loading, error, reload } = useApi<Announcement[]>('/announcements?limit=100');
  const events = useApi<Announcement[]>('/announcements?events=true&limit=20');
  const [creating, setCreating] = useState(false);
  const isStaff = me.user.userType === 'STAFF';
  const remove = async (id: string) => { await api(`/announcements/${id}`, { method: 'DELETE' }); reload(); events.reload(); };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Notices & events"
        description={isStaff ? 'School notices, and messages you have sent to your classes' : 'Notices from the school and your class teachers'}
        actions={can(me, 'announcements:manage') && !creating ? <Button onClick={() => setCreating(true)}><Plus className="size-4" />New notice</Button> : undefined}
      />
      {creating && <NewAnnouncement onDone={() => { setCreating(false); reload(); events.reload(); }} />}
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          {loading && <Loading />}
          <ErrorNote message={error?.message} />
          {data && !data.length && <Empty>No notices right now.</Empty>}
          {data?.map((a) => (
            <Card key={a.id}>
              <CardContent className="space-y-2 pt-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="flex items-center gap-2 font-semibold">{a.isPinned && <Pin className="size-4 text-primary" aria-label="Pinned" />}{a.title}</h3>
                    <p className="text-xs text-muted-foreground">{a.createdBy.fullName} · {formatDateTime(a.publishedAt)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {a.eventDate && <Badge><CalendarDays className="mr-1 size-3" aria-hidden />{formatDate(a.eventDate)}</Badge>}
                    {isStaff && <Badge tone="muted">{AUDIENCE_LABEL[a.audience]}{a.sectionIds.length ? ` · ${a.sectionIds.length} section${a.sectionIds.length > 1 ? 's' : ''}` : a.gradeIds.length ? ` · ${a.gradeIds.length} class${a.gradeIds.length > 1 ? 'es' : ''}` : ''}</Badge>}
                    {a.canDelete && <Button size="sm" variant="ghost" aria-label="Remove notice" onClick={() => remove(a.id)}><Trash2 className="size-4" /></Button>}
                  </div>
                </div>
                <p className="whitespace-pre-line text-sm">{a.body}</p>
              </CardContent>
            </Card>
          ))}
        </div>
        <Card className="h-fit">
          <CardHeader><CardTitle>Upcoming events</CardTitle></CardHeader>
          <CardContent>
            {events.data && !events.data.length && <p className="text-sm text-muted-foreground">Nothing scheduled.</p>}
            <ul className="space-y-3">{events.data?.map((e) => (
              <li key={e.id} className="flex gap-3">
                <div className="w-12 shrink-0 rounded-md bg-primary/10 py-1 text-center text-primary">
                  <div className="text-xs uppercase">{new Date(e.eventDate!).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })}</div>
                  <div className="text-lg font-semibold leading-none">{new Date(e.eventDate!).getUTCDate()}</div>
                </div>
                <div className="text-sm"><div className="font-medium">{e.title}</div><div className="line-clamp-2 text-muted-foreground">{e.body}</div></div>
              </li>
            ))}</ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
