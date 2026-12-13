'use client';

import { CalendarClock, ExternalLink, Plus, Search, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { Pager } from '@/components/fees/shared';
import { StatusBadge } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, type Paged, useApi } from '@/lib/api';
import { cn, formatDate, formatDateTime, titleCase } from '@/lib/utils';

export const STAGES = ['ENQUIRY', 'APPLIED', 'INTERVIEW', 'OFFERED', 'ADMITTED', 'REJECTED', 'WITHDRAWN'] as const;
const STAGE_LABEL: Record<string, string> = { ENQUIRY: 'Enquiries', APPLIED: 'Applied', INTERVIEW: 'Interview', OFFERED: 'Offered', ADMITTED: 'Admitted', REJECTED: 'Rejected', WITHDRAWN: 'Withdrawn' };
const MOVE_LABEL: Record<string, string> = { APPLIED: 'Mark applied', INTERVIEW: 'Schedule interview', OFFERED: 'Offer a seat', REJECTED: 'Reject', WITHDRAWN: 'Withdrawn' };

interface Application {
  id: string; applicationNumber: string; firstName: string; lastName: string | null; dateOfBirth: string; gender: string; previousSchool: string | null;
  guardianName: string; guardianRelation: string; guardianPhone: string; guardianEmail: string | null; address: string | null; notes: string | null;
  source: 'ONLINE' | 'OFFICE'; status: string; interviewAt: string | null; decisionNote: string | null; createdAt: string;
  academicYear: { id: string; name: string }; grade: { id: string; name: string }; student: { id: string; admissionNumber: string } | null;
  ageAtStart: number; nextSteps: string[]; canAdmit: boolean;
}
interface Detail extends Application { sections: { id: string; name: string; capacity: number | null; enrolled: number }[]; history: { action: string; at: string; by: string | null; note: string | null }[] }
interface Year { id: string; name: string; isCurrent: boolean }
interface Grade { id: string; name: string }

const name = (a: { firstName: string; lastName: string | null }) => [a.firstName, a.lastName].filter(Boolean).join(' ');

export function AdmissionsDesk({ schoolCode }: { schoolCode: string }) {
  const [status, setStatus] = useState<string>('');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { data, loading, error, reload } = useApi<Paged<Application> & { counts: Record<string, number>; onlineForm: boolean }>(
    `/admissions?page=${page}&pageSize=20${status ? `&status=${status}` : ''}${term ? `&search=${encodeURIComponent(term)}` : ''}`,
  );
  return (
    <div className="space-y-6">
      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {STAGES.map((s) => (
            <button key={s} type="button" onClick={() => { setStatus(status === s ? '' : s); setPage(1); }}
              className={cn('stat-tile rounded-xl border bg-card p-3 text-left shadow-xs transition', status === s ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:border-primary/40')}>
              <div className="text-xs font-medium text-muted-foreground">{STAGE_LABEL[s]}</div>
              <div className="text-2xl font-semibold tabular-nums">{data.counts[s] ?? 0}</div>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); setTerm(search); setPage(1); }}>
          <Field label="Search"><div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" /><Input className="w-72 pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Child, parent, phone or number" /></div></Field>
          <Button type="submit" variant="outline">Search</Button>
        </form>
        <div className="ml-auto flex items-center gap-2">
          {data?.onlineForm && <a href={`/apply/${schoolCode}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline"><ExternalLink className="size-4" />Public enquiry form</a>}
          <Button onClick={() => setAdding(!adding)}><Plus className="size-4" />New application</Button>
        </div>
      </div>
      {data && !data.onlineForm && <p className="text-sm text-muted-foreground">The public enquiry form is off. Turn on <code>onlineAdmissions</code> in the school settings to take enquiries online.</p>}
      {adding && <NewApplication onDone={() => { setAdding(false); reload(); }} />}
      {loading && <Loading />}
      <ErrorNote message={error?.message} />
      {data && !data.items.length && <Empty>No applications here.</Empty>}
      {data && data.items.length > 0 && (
        <Card><CardContent className="overflow-x-auto pt-6">
          <Table>
            <THead><Tr><Th>Child</Th><Th>Class</Th><Th>Parent</Th><Th>Stage</Th><Th>Received</Th></Tr></THead>
            <TBody>{data.items.map((a) => (
              <Tr key={a.id} className={cn('cursor-pointer', openId === a.id && 'bg-primary/5')} onClick={() => setOpenId(openId === a.id ? null : a.id)}>
                <Td><div className="font-medium">{name(a)}</div><div className="text-xs text-muted-foreground">{a.applicationNumber} · age {a.ageAtStart}</div></Td>
                <Td>{a.grade.name}<div className="text-xs text-muted-foreground">{a.academicYear.name}</div></Td>
                <Td>{a.guardianName}<div className="text-xs text-muted-foreground">{a.guardianPhone}</div></Td>
                <Td><StageBadge status={a.status} />{a.status === 'INTERVIEW' && a.interviewAt && <div className="text-xs text-muted-foreground">{formatDateTime(a.interviewAt)}</div>}</Td>
                <Td className="whitespace-nowrap">{formatDate(a.createdAt)}<div className="text-xs text-muted-foreground">{a.source === 'ONLINE' ? 'Online form' : 'At the office'}</div></Td>
              </Tr>
            ))}</TBody>
          </Table>
          <div className="mt-4"><Pager page={data.page} totalPages={data.totalPages} onPage={setPage} /></div>
        </CardContent></Card>
      )}
      {openId && <ApplicationDetail key={openId} id={openId} onChange={reload} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function StageBadge({ status }: { status: string }) {
  const tone = status === 'ADMITTED' ? 'success' : status === 'REJECTED' ? 'danger' : status === 'WITHDRAWN' ? 'muted' : 'default';
  return <Badge tone={tone}>{titleCase(status)}</Badge>;
}

function ApplicationDetail({ id, onChange, onClose }: { id: string; onChange: () => void; onClose: () => void }) {
  const { data, loading, error, reload } = useApi<Detail>(`/admissions/${id}`);
  const [interviewAt, setInterviewAt] = useState('');
  const [note, setNote] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [msg, setMsg] = useState<string>();
  const [err, setErr] = useState<string>();
  const done = () => { reload(); onChange(); };
  const move = async (status: string) => {
    setErr(undefined); setMsg(undefined);
    try {
      await api(`/admissions/${id}/status`, { method: 'POST', json: { status, note: note || undefined, ...(status === 'INTERVIEW' && interviewAt ? { interviewAt: new Date(interviewAt).toISOString() } : {}) } });
      setNote(''); done();
    } catch (e) { setErr((e as Error).message); }
  };
  const admit = async () => {
    setErr(undefined);
    try {
      const r = await api<Application & { linkedExistingGuardian: boolean }>(`/admissions/${id}/admit`, { method: 'POST', json: { sectionId: sectionId || data?.sections[0]?.id } });
      setMsg(`Admitted as ${r.student?.admissionNumber}.${r.linkedExistingGuardian ? ' Linked to the parent the school already has.' : ''}`); done();
    } catch (e) { setErr((e as Error).message); }
  };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error.message} />;
  if (!data) return null;
  return (
    <Card className="border-primary/30">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div><CardTitle>{name(data)} <span className="text-sm font-normal text-muted-foreground">{data.applicationNumber}</span></CardTitle>
          <CardDescription>{data.grade.name}, {data.academicYear.name} · born {formatDate(data.dateOfBirth)} (age {data.ageAtStart} at the start of the year) · {titleCase(data.gender)}</CardDescription></div>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-3 text-sm">
          <div><span className="text-muted-foreground">Parent:</span> {data.guardianName} ({titleCase(data.guardianRelation)}) · {data.guardianPhone}{data.guardianEmail && ` · ${data.guardianEmail}`}</div>
          {data.previousSchool && <div><span className="text-muted-foreground">Previous school:</span> {data.previousSchool}</div>}
          {data.address && <div><span className="text-muted-foreground">Address:</span> {data.address}</div>}
          {data.notes && <div><span className="text-muted-foreground">Notes:</span> {data.notes}</div>}
          {data.decisionNote && <div><span className="text-muted-foreground">Decision note:</span> {data.decisionNote}</div>}
          {data.student && <div className="rounded-md bg-success/10 px-3 py-2 text-success">Admitted: {data.student.admissionNumber}</div>}
          <div>
            <div className="mb-1 font-medium">History</div>
            <ol className="space-y-1 border-l-2 border-indigo-200 pl-3">
              {!data.history.some((h) => h.action === 'enquiry_received' || h.action === 'created') && <li><span className="font-medium">Received</span> <span className="text-muted-foreground">{formatDateTime(data.createdAt)} · {data.source === 'ONLINE' ? 'Online form' : 'At the office'}</span></li>}
              {data.history.map((h, i) => (
              <li key={i}><span className="font-medium">{titleCase(h.action)}</span> <span className="text-muted-foreground">{formatDateTime(h.at)}{h.by ? ` · ${h.by}` : ''}</span>{h.note ? <div className="text-xs text-muted-foreground">{String(h.note)}</div> : null}</li>
            ))}</ol>
          </div>
        </div>
        <div className="space-y-4">
          {data.nextSteps.length > 0 && (
            <div className="space-y-3 rounded-lg bg-muted/60 p-4">
              <div className="font-medium">Next step</div>
              {data.nextSteps.includes('INTERVIEW') && <Field label="Interview date and time"><Input type="datetime-local" value={interviewAt} onChange={(e) => setInterviewAt(e.target.value)} /></Field>}
              <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <div className="flex flex-wrap gap-2">{data.nextSteps.map((s) => (
                <Button key={s} size="sm" variant={s === 'REJECTED' || s === 'WITHDRAWN' ? 'outline' : 'default'} disabled={s === 'INTERVIEW' && !interviewAt} onClick={() => move(s)}>
                  {s === 'INTERVIEW' && <CalendarClock className="size-4" />}{data.status === 'INTERVIEW' && s === 'INTERVIEW' ? 'Reschedule interview' : MOVE_LABEL[s]}
                </Button>
              ))}</div>
            </div>
          )}
          {data.canAdmit && (
            <div className="space-y-3 rounded-lg border border-success/40 bg-success/5 p-4">
              <div className="font-medium">Admit</div>
              {data.sections.length ? (
                <>
                  <Field label="Section"><Select value={sectionId || data.sections[0].id} onChange={(e) => setSectionId(e.target.value)}>
                    {data.sections.map((s) => <option key={s.id} value={s.id}>{data.grade.name} {s.name} · {s.enrolled}{s.capacity ? ` of ${s.capacity}` : ''} students</option>)}
                  </Select></Field>
                  <Button onClick={admit}><UserCheck className="size-4" />Admit and create the student record</Button>
                </>
              ) : <p className="text-sm text-muted-foreground">{data.grade.name} has no sections in {data.academicYear.name} yet. Add one in Academic setup first.</p>}
            </div>
          )}
          {msg && <div className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">{msg}</div>}
          <ErrorNote message={err} />
        </div>
      </CardContent>
    </Card>
  );
}

export function EnquiryFields({ years, grades, value, onChange }: { years: Year[]; grades: Grade[]; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="Academic year"><Select required value={value.academicYearId} onChange={set('academicYearId')}>{years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isCurrent ? ' (this year)' : ''}</option>)}</Select></Field>
      <Field label="Class"><Select required value={value.gradeId} onChange={set('gradeId')}><option value="">Choose a class</option>{grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></Field>
      <Field label="Child's first name"><Input required value={value.firstName} onChange={set('firstName')} /></Field>
      <Field label="Last name"><Input value={value.lastName} onChange={set('lastName')} /></Field>
      <Field label="Date of birth"><Input type="date" required value={value.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
      <Field label="Gender"><Select required value={value.gender} onChange={set('gender')}><option value="FEMALE">Female</option><option value="MALE">Male</option><option value="OTHER">Other</option><option value="UNDISCLOSED">Prefer not to say</option></Select></Field>
      <div className="md:col-span-2"><Field label="Previous school (if any)"><Input value={value.previousSchool} onChange={set('previousSchool')} /></Field></div>
      <Field label="Parent or guardian's name"><Input required value={value.guardianName} onChange={set('guardianName')} /></Field>
      <Field label="Relationship"><Select value={value.guardianRelation} onChange={set('guardianRelation')}><option value="MOTHER">Mother</option><option value="FATHER">Father</option><option value="GUARDIAN">Guardian</option><option value="GRANDPARENT">Grandparent</option><option value="OTHER">Other</option></Select></Field>
      <Field label="Mobile number"><Input required type="tel" value={value.guardianPhone} onChange={set('guardianPhone')} placeholder="+91 98450 12345" /></Field>
      <Field label="Email"><Input type="email" value={value.guardianEmail} onChange={set('guardianEmail')} /></Field>
      <div className="md:col-span-2"><Field label="Address"><Input value={value.address} onChange={set('address')} /></Field></div>
    </div>
  );
}

export const blankEnquiry = (yearId = '') => ({ academicYearId: yearId, gradeId: '', firstName: '', lastName: '', dateOfBirth: '', gender: 'FEMALE', previousSchool: '', guardianName: '', guardianRelation: 'MOTHER', guardianPhone: '', guardianEmail: '', address: '' });
export const cleanEnquiry = (v: Record<string, string>) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== ''));

function NewApplication({ onDone }: { onDone: () => void }) {
  const years = useApi<Year[]>('/academics/years');
  const grades = useApi<Grade[]>('/academics/grades');
  const [v, setV] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<string>();
  const value = v ?? blankEnquiry(years.data?.find((y) => y.isCurrent)?.id ?? years.data?.[0]?.id ?? '');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try { await api('/admissions', { method: 'POST', json: { ...cleanEnquiry(value), status: 'APPLIED' } }); onDone(); } catch (err) { setError((err as Error).message); }
  };
  if (!years.data || !grades.data) return <Loading />;
  return (
    <Card>
      <CardHeader><CardTitle>New application</CardTitle><CardDescription>For a family at the office. It starts as Applied.</CardDescription></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <EnquiryFields years={years.data} grades={grades.data} value={value} onChange={setV} />
          <ErrorNote message={error} />
          <div className="flex gap-2"><Button type="submit">Save application</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}
