'use client';

import { ExternalLink, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStudentFocus } from '@/components/portal/child-picker';
import { FileLink, FileUploader, Textarea, type FileRef } from '@/components/portal/bits';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { api, useApi } from '@/lib/api';
import { formatDate } from '@/lib/utils';

interface Material {
  id: string; chapter: string; title: string; description: string | null; linkUrl: string | null; createdAt: string; canEdit: boolean;
  grade: { id: string; name: string }; subject: { id: string; name: string }; createdBy: { user: { fullName: string } }; sections: { id: string; name: string }[]; files: FileRef[];
}

function NewMaterial({ onDone }: { onDone: () => void }) {
  const me = useSession();
  const subjects = me.teaching?.subjects ?? [];
  const subjectOptions = useMemo(() => [...new Map(subjects.map((s) => [s.subjectId, s.subject])).entries()], [subjects]);
  const [subjectId, setSubjectId] = useState(subjectOptions[0]?.[0] ?? '');
  const sectionsForSubject = subjects.filter((s) => s.subjectId === subjectId);
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [chapter, setChapter] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [files, setFiles] = useState<FileRef[]>([]);
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      await api('/materials', { method: 'POST', json: { subjectId, sectionIds, chapter, title, description: description || undefined, linkUrl: linkUrl || undefined, fileIds: files.map((f) => f.id) } });
      onDone();
    } catch (err) { setError((err as Error).message); }
  };
  if (!subjects.length) return <ErrorNote message="You have no subject assignments this year." />;
  return (
    <Card>
      <CardHeader><CardTitle>Share notes or material</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <Field label="Subject"><Select value={subjectId} onChange={(e) => { setSubjectId(e.target.value); setSectionIds([]); }}>{subjectOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></Field>
          <Field label="Share with" hint="Sections of one class at a time">
            <div className="flex flex-wrap gap-3 pt-1">{sectionsForSubject.map((s) => (
              <label key={s.sectionId} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={sectionIds.includes(s.sectionId)} onChange={(e) => setSectionIds(e.target.checked ? [...sectionIds, s.sectionId] : sectionIds.filter((x) => x !== s.sectionId))} />{s.label}</label>
            ))}</div>
          </Field>
          <Field label="Chapter"><Input required value={chapter} onChange={(e) => setChapter(e.target.value)} placeholder="Chapter 3: Fractions" /></Field>
          <Field label="Title"><Input required minLength={3} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <div className="md:col-span-2"><Field label="Description"><Textarea value={description} onChange={(e) => setDescription(e.target.value)} className="min-h-16" /></Field></div>
          <Field label="Link (optional)"><Input type="url" placeholder="https://" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} /></Field>
          <div><FileUploader files={files} onChange={setFiles} /></div>
          {error && <div className="md:col-span-2"><ErrorNote message={error} /></div>}
          <div className="flex gap-2 md:col-span-2"><Button type="submit" disabled={!sectionIds.length}>Share</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

export default function MaterialsPage() {
  const me = useSession();
  const focus = useStudentFocus();
  const isStaff = me.user.userType === 'STAFF';
  const [creating, setCreating] = useState(false);
  const [subject, setSubject] = useState('');
  const path = isStaff ? '/materials' : focus.studentId ? `/materials?studentId=${focus.studentId}` : null;
  const { data, loading, error, reload } = useApi<Material[]>(path);
  const subjects = useMemo(() => [...new Map((data ?? []).map((m) => [m.subject.id, m.subject.name])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [data]);
  const grouped = useMemo(() => {
    const out = new Map<string, Map<string, Material[]>>();
    for (const m of (data ?? []).filter((x) => !subject || x.subject.id === subject)) {
      const key = isStaff ? `${m.grade.name} · ${m.subject.name}` : m.subject.name;
      const chapters = out.get(key) ?? new Map<string, Material[]>();
      chapters.set(m.chapter, [...(chapters.get(m.chapter) ?? []), m]);
      out.set(key, chapters);
    }
    return [...out.entries()];
  }, [data, subject, isStaff]);

  const remove = async (id: string) => { await api(`/materials/${id}`, { method: 'DELETE' }); await reload(); };

  return (
    <>
      <PageHeader title="Notes & study materials" description="Subject-wise and chapter-wise resources shared by teachers"
        actions={<>{focus.picker}{can(me, 'materials:manage') && me.teaching?.isSubjectTeacher && !creating && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />Share material</Button>}</>} />
      {creating && <div className="mb-6"><NewMaterial onDone={() => { setCreating(false); void reload(); }} /></div>}
      {subjects.length > 1 && (
        <div className="mb-4"><Select aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} className="w-auto"><option value="">All subjects</option>{subjects.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</Select></div>
      )}
      {loading ? <Loading /> : error ? <ErrorNote message={error.message} /> : grouped.length === 0 ? <Card><Empty>No materials shared yet.</Empty></Card> : (
        <div className="space-y-6">
          {grouped.map(([group, chapters]) => (
            <Card key={group}>
              <CardHeader><CardTitle>{group}</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                {[...chapters.entries()].map(([chapter, items]) => (
                  <div key={chapter}>
                    <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{chapter}</div>
                    <div className="space-y-2">{items.map((m) => (
                      <div key={m.id} className="rounded-md border border-border p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div><div className="font-medium">{m.title}</div>{m.description && <p className="text-sm text-muted-foreground">{m.description}</p>}</div>
                          {m.canEdit && <button type="button" aria-label="Remove" onClick={() => void remove(m.id)} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {m.files.map((f) => <FileLink key={f.id} file={f} />)}
                          {m.linkUrl && <a href={m.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><ExternalLink className="h-3.5 w-3.5" />Open link</a>}
                          <span className="ml-auto text-xs text-muted-foreground">{m.createdBy.user.fullName} · {formatDate(m.createdAt)}</span>
                          {isStaff && <Badge tone="muted">{m.sections.map((s) => s.name).join(', ')}</Badge>}
                        </div>
                      </div>
                    ))}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
