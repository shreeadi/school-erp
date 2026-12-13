'use client';

import { CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { StatTile } from '@/components/portal/bits';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { api, useApi } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

interface AdminStatus {
  settings: { assistantEnabled: boolean; assistantDailyLimit: number; insightsEnabled: boolean };
  service: { reachable: boolean; llmConfigured: boolean; model: string | null; embeddingModel: string | null };
  index: { materials: number; indexed: number; failed: number; notIndexed: number; chunks: number };
  failed: { materialId: string; error: string | null; updatedAt: string; material: { title: string; chapter: string } }[];
}

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return <div className="flex items-center gap-2 text-sm">{ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-muted-foreground" />}{children}</div>;
}

/** AI settings and the study-material index (school office). */
export function AiSettings() {
  const st = useApi<AdminStatus>('/ai/admin/status');
  const [form, setForm] = useState<AdminStatus['settings'] | null>(null);
  const [saving, setSaving] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => { if (st.data && !form) setForm(st.data.settings); }, [st.data, form]);

  async function save() {
    if (!form) return;
    setSaving(true); setError(undefined); setNote(undefined);
    try {
      await api('/school', { method: 'PATCH', json: { settings: { ai: form } } });
      setNote('Saved.');
      void st.reload();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }

  async function reindex(force: boolean) {
    setIndexing(true); setError(undefined); setNote(undefined);
    try {
      const r = await api<{ attempted: number; indexed: number; failed: unknown[]; remaining: number }>('/ai/admin/reindex', { method: 'POST', json: { force } });
      setNote(r.attempted ? `Indexed ${r.indexed} of ${r.attempted} materials${r.failed.length ? `; ${r.failed.length} failed` : ''}${r.remaining ? `; ${r.remaining} still to go, run it again` : ''}.` : 'Everything is already up to date.');
      void st.reload();
    } catch (e) { setError((e as Error).message); } finally { setIndexing(false); }
  }

  if (st.loading && !st.data) return <Loading />;
  if (!st.data || !form) return <ErrorNote message={st.error?.message} />;
  const { service, index } = st.data;
  return (
    <div className="space-y-6">
      <ErrorNote message={error} />
      {note && <p role="status" className="text-sm text-success">{note}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>AI service</CardTitle><CardDescription>Set up by whoever runs the servers (LLM_API_KEY on the AI service).</CardDescription></CardHeader>
          <CardContent className="space-y-2">
            <Check ok={service.reachable}>{service.reachable ? 'The AI service is running' : 'The AI service cannot be reached'}</Check>
            <Check ok={service.llmConfigured}>{service.llmConfigured ? `Written answers by ${service.model}` : 'No language model key: the assistant shows matching passages, and summaries are off'}</Check>
            {service.embeddingModel && <Check ok>Search index: {service.embeddingModel}</Check>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Settings</CardTitle><CardDescription>Apply to everyone in the school.</CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.assistantEnabled} onChange={(e) => setForm({ ...form, assistantEnabled: e.target.checked })} />Study assistant for students and teachers</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.insightsEnabled} onChange={(e) => setForm({ ...form, insightsEnabled: e.target.checked })} />Class insights and school analytics</label>
            <Field label="Questions per person per 24 hours"><Input type="number" min={0} max={1000} value={form.assistantDailyLimit} onChange={(e) => setForm({ ...form, assistantDailyLimit: Number(e.target.value) })} className="w-32" /></Field>
            <Button onClick={save} disabled={saving}>{saving && <Loader2 className="size-4 animate-spin" />}Save settings</Button>
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <StatTile label="Study materials" value={index.materials} />
        <StatTile label="Indexed" value={index.indexed} tone={index.indexed === index.materials ? 'success' : undefined} />
        <StatTile label="Not indexed yet" value={index.notIndexed} hint="Indexed when someone asks, or now" />
        <StatTile label="Could not be read" value={index.failed} tone={index.failed ? 'danger' : undefined} />
      </div>
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div><CardTitle>Materials index</CardTitle><CardDescription>New and edited materials are indexed automatically. PDF, Word, PowerPoint and text files are read; images are skipped.</CardDescription></div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => reindex(false)} disabled={indexing}>{indexing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}Index new materials</Button>
            <Button size="sm" variant="outline" onClick={() => reindex(true)} disabled={indexing}>Rebuild all</Button>
          </div>
        </CardHeader>
        <CardContent>
          {st.data.failed.length ? (
            <ul className="space-y-1 text-sm">{st.data.failed.map((f) => <li key={f.materialId}><span className="font-medium">{f.material.chapter}: {f.material.title}</span> <span className="text-muted-foreground">· {f.error ?? 'could not be read'} · {formatDateTime(f.updatedAt)}</span></li>)}</ul>
          ) : <p className="text-sm text-muted-foreground">No problems.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
