'use client';

import { useState } from 'react';
import { useStudentFocus } from '@/components/portal/child-picker';
import { can, useSession } from '@/components/shell/session';
import { Card, CardContent } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Select } from '@/components/ui/input';
import { api, useApi } from '@/lib/api';
import { cn, todayIso, weekdayName } from '@/lib/utils';

interface Period { id: string; name: string; startTime: string; endTime: string; isBreak: boolean; sortOrder: number }
interface Entry { id: string; dayOfWeek: number; periodId: string; room: string | null; subject: { id: string; name: string; code: string }; staff: { id: string; user: { fullName: string } } | null; section: { id: string; name: string; grade: { name: string } } }
interface Grid { periods: Period[]; entries: Entry[]; section?: { id: string; name: string; grade: { id: string; name: string } } | null }
interface SectionOpt { id: string; name: string; grade: { id: string; name: string } }
interface CurriculumRow { subject: { id: string; name: string } }

const DAYS = [1, 2, 3, 4, 5, 6];

function TimetableGrid({ grid, show, onCell }: { grid: Grid; show: 'subject' | 'section'; onCell?: (day: number, period: Period, entry?: Entry) => void }) {
  const today = new Date(`${todayIso()}T00:00:00Z`).getUTCDay() || 7;
  if (!grid.periods.length) return <Empty>The bell schedule has not been set up yet.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-separate border-spacing-1 text-sm">
        <thead>
          <tr><th className="w-28" />{DAYS.map((d) => <th key={d} className={cn('rounded-md px-2 py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground', d === today && 'bg-primary/10 text-primary')}>{weekdayName(d, true)}</th>)}</tr>
        </thead>
        <tbody>
          {grid.periods.map((p) => (
            <tr key={p.id}>
              <td className="pr-2 align-top text-xs"><div className="font-medium">{p.name}</div><div className="tabular-nums text-muted-foreground">{p.startTime}–{p.endTime}</div></td>
              {p.isBreak ? <td colSpan={6} className="rounded-md bg-muted/60 py-1 text-center text-xs text-muted-foreground">{p.name}</td> : DAYS.map((d) => {
                const e = grid.entries.find((x) => x.dayOfWeek === d && x.periodId === p.id);
                const body = e ? (
                  <>
                    <div className="font-medium leading-tight">{show === 'subject' ? e.subject.name : `${e.section.grade.name} ${e.section.name}`}</div>
                    <div className="truncate text-xs text-muted-foreground">{show === 'subject' ? e.staff?.user.fullName ?? 'No teacher' : e.subject.name}</div>
                  </>
                ) : <span className="text-xs text-muted-foreground">{onCell ? '+ Add' : 'Free'}</span>;
                return (
                  <td key={d} className={cn('h-14 rounded-md border border-border p-1.5 align-top', e ? 'bg-card' : 'bg-muted/30', d === today && 'border-primary/40')}>
                    {onCell ? <button type="button" className="h-full w-full text-left" onClick={() => onCell(d, p, e)}>{body}</button> : body}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectionEditor() {
  const sections = useApi<SectionOpt[]>('/academics/sections');
  const [sectionId, setSectionId] = useState('');
  const grid = useApi<Grid>(sectionId ? `/timetable/sections/${sectionId}` : null);
  const gradeId = sections.data?.find((s) => s.id === sectionId)?.grade.id;
  const curriculum = useApi<CurriculumRow[]>(gradeId ? `/academics/curriculum?gradeId=${gradeId}` : null);
  const [editing, setEditing] = useState<{ day: number; period: Period; entry?: Entry } | null>(null);
  const [error, setError] = useState<string>();

  const save = async (subjectId: string | null) => {
    if (!editing) return;
    setError(undefined);
    try {
      await api(`/timetable/sections/${sectionId}/slots`, { method: 'PUT', json: { dayOfWeek: editing.day, periodId: editing.period.id, subjectId } });
      setEditing(null);
      await grid.reload();
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="space-y-4">
      <Select aria-label="Section" value={sectionId} onChange={(e) => { setSectionId(e.target.value); setEditing(null); }} className="w-auto min-w-48">
        <option value="">Choose a section…</option>
        {sections.data?.map((s) => <option key={s.id} value={s.id}>{s.grade.name} {s.name}</option>)}
      </Select>
      {editing && (
        <Card><CardContent className="flex flex-wrap items-center gap-3 p-4 text-sm">
          <span className="font-medium">{weekdayName(editing.day)}, {editing.period.name}</span>
          <Select aria-label="Subject" defaultValue={editing.entry?.subject.id ?? ''} onChange={(e) => void save(e.target.value || null)} className="w-auto min-w-48">
            <option value="">Free period</option>
            {curriculum.data?.map((c) => <option key={c.subject.id} value={c.subject.id}>{c.subject.name}</option>)}
          </Select>
          <span className="text-muted-foreground">The subject teacher of this section is assigned automatically. Clashes are refused.</span>
          <button type="button" className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => setEditing(null)}>Close</button>
          {error && <div className="w-full"><ErrorNote message={error} /></div>}
        </CardContent></Card>
      )}
      {sectionId && (grid.loading ? <Loading /> : grid.data ? <Card><CardContent className="p-3"><TimetableGrid grid={grid.data} show="subject" onCell={(day, period, entry) => setEditing({ day, period, entry })} /></CardContent></Card> : <ErrorNote message={grid.error?.message} />)}
    </div>
  );
}

export default function TimetablePage() {
  const me = useSession();
  const focus = useStudentFocus();
  const isStaff = me.user.userType === 'STAFF';
  const manage = can(me, 'timetable:manage', 'ALL');
  const [view, setView] = useState<'mine' | 'sections'>(manage && !me.teaching?.isSubjectTeacher ? 'sections' : 'mine');
  const mine = useApi<Grid>(isStaff && view === 'mine' && me.staffId ? '/timetable/staff/me' : null);
  const family = useApi<Grid>(!isStaff && focus.studentId ? `/timetable/students/${focus.studentId}` : null);

  return (
    <>
      <PageHeader
        title="Timetable"
        description={isStaff ? (view === 'mine' ? 'Your weekly teaching timetable' : 'Edit a section\'s weekly timetable') : family.data?.section ? `${family.data.section.grade.name} ${family.data.section.name}, weekly` : 'Weekly class timetable'}
        actions={<>
          {focus.picker}
          {manage && me.staffId && <Select aria-label="View" value={view} onChange={(e) => setView(e.target.value as 'mine' | 'sections')} className="w-auto"><option value="mine">My timetable</option><option value="sections">Section timetables</option></Select>}
        </>}
      />
      {view === 'sections' && manage ? <SectionEditor /> : isStaff ? (
        mine.loading ? <Loading /> : mine.data ? <Card><CardContent className="p-3"><TimetableGrid grid={mine.data} show="section" /></CardContent></Card> : <ErrorNote message={mine.error?.message ?? 'No timetable'} />
      ) : (
        !focus.studentId || family.loading ? <Loading /> : family.data ? <Card><CardContent className="p-3"><TimetableGrid grid={family.data} show="subject" /></CardContent></Card> : <ErrorNote message={family.error?.message} />
      )}
    </>
  );
}
