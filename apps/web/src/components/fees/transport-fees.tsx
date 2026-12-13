'use client';

import { Plus, Receipt, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { StatTile } from '@/components/portal/bits';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { formatDate, todayIso } from '@/lib/utils';

interface Term {
  id: string; name: string; dueDate: string; lateFeePaise: number; lateFeeGraceDays: number; academicYear: { name: string };
  invoices: number; billedPaise: number; collectedPaise: number;
}
interface Stop { id: string; name: string; sequence: number; pickupTime: string | null; dropTime: string | null; termFeePaise: number | null; riders?: number }
interface Route { id: string; code: string; name: string; isActive: boolean; termFeePaise: number; stops: Stop[]; riders: number }

const rupees = (paise: number | null | undefined) => (paise === null || paise === undefined ? '' : String(paise / 100));
const toPaise = (v: string) => (v.trim() === '' ? null : Math.round(Number(v) * 100));

/**
 * Phase 7: transport fees at the fee desk. Fees are set per route (a stop can
 * override it); a billing term raises one invoice per student with a seat.
 */
export function TransportFees({ canManage, routes }: { canManage: boolean; routes: 'edit' | 'view' | 'none' }) {
  const terms = useApi<{ seats: number; terms: Term[] }>('/fees/transport-terms');
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  const generate = async (t: Term) => {
    setError(undefined); setMsg(undefined);
    try {
      const r = await api<{ created: number; seats: number; skippedNoFee: number }>(`/fees/transport-terms/${t.id}/generate`, { method: 'POST' });
      setMsg(`${t.name}: ${r.created} new invoice${r.created === 1 ? '' : 's'} raised for ${r.seats} seat${r.seats === 1 ? '' : 's'}${r.skippedNoFee ? `; ${r.skippedNoFee} seat${r.skippedNoFee === 1 ? ' has' : 's have'} no fee set` : ''}. Families have been told.`);
      terms.reload();
    } catch (e) { setError((e as Error).message); }
  };
  const remove = async (t: Term) => {
    setError(undefined);
    try { await api(`/fees/transport-terms/${t.id}`, { method: 'DELETE' }); terms.reload(); } catch (e) { setError((e as Error).message); }
  };
  const billed = terms.data?.terms.reduce((n, t) => n + t.billedPaise, 0) ?? 0;
  const collected = terms.data?.terms.reduce((n, t) => n + t.collectedPaise, 0) ?? 0;
  return (
    <div className="space-y-6">
      {terms.loading && <Loading />}
      <ErrorNote message={terms.error?.message ?? error} />
      {msg && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{msg}</p>}
      {terms.data && (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatTile label="Students with a seat" value={terms.data.seats} />
          <StatTile label="Transport billed" value={formatPaise(billed)} hint={`${terms.data.terms.length} term${terms.data.terms.length === 1 ? '' : 's'}`} />
          <StatTile label="Transport collected" value={formatPaise(collected)} hint={billed ? `${Math.round((collected / billed) * 100)}% of billed` : undefined} />
        </div>
      )}
      <Card>
        <CardHeader><CardTitle>Billing terms</CardTitle><CardDescription>Raising a term bills every student with a seat at their stop&apos;s fee (or the route&apos;s). It is safe to raise again after new seats are given.</CardDescription></CardHeader>
        <CardContent className="space-y-4 overflow-x-auto">
          {terms.data && !terms.data.terms.length && <Empty>No transport terms yet.</Empty>}
          {terms.data && terms.data.terms.length > 0 && (
            <Table>
              <THead><Tr><Th>Term</Th><Th>Due</Th><Th>Late fee</Th><Th className="text-right">Invoices</Th><Th className="text-right">Billed</Th><Th className="text-right">Collected</Th>{canManage && <Th />}</Tr></THead>
              <TBody>{terms.data.terms.map((t) => (
                <Tr key={t.id}>
                  <Td className="font-medium">{t.name}<div className="text-xs text-muted-foreground">{t.academicYear.name}</div></Td>
                  <Td className="whitespace-nowrap">{formatDate(t.dueDate)}</Td>
                  <Td>{t.lateFeePaise ? `${formatPaise(t.lateFeePaise)} after ${t.lateFeeGraceDays} day${t.lateFeeGraceDays === 1 ? '' : 's'}` : '—'}</Td>
                  <Td className="text-right tabular-nums">{t.invoices}</Td>
                  <Td className="text-right tabular-nums">{formatPaise(t.billedPaise)}</Td>
                  <Td className="text-right tabular-nums">{formatPaise(t.collectedPaise)}</Td>
                  {canManage && (
                    <Td className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" onClick={() => generate(t)}><Receipt className="size-4" />{t.invoices ? 'Bill new seats' : 'Raise invoices'}</Button>
                        {!t.invoices && <Button size="icon" variant="ghost" aria-label={`Remove ${t.name}`} onClick={() => remove(t)}><Trash2 className="size-4" /></Button>}
                      </div>
                    </Td>
                  )}
                </Tr>
              ))}</TBody>
            </Table>
          )}
          {canManage && <AddTerm onDone={terms.reload} />}
        </CardContent>
      </Card>
      {routes === 'none' ? <p className="text-sm text-muted-foreground">Fees per route and stop are set by the transport office (Transport → Fees).</p> : <RouteFees canManage={routes === 'edit'} />}
    </div>
  );
}

function AddTerm({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: '', dueDate: todayIso(), lateFee: '', grace: '7' });
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      await api('/fees/transport-terms', { method: 'POST', json: { name: f.name, dueDate: f.dueDate, lateFeePaise: toPaise(f.lateFee) ?? 0, lateFeeGraceDays: Number(f.grace) || 0 } });
      setF({ ...f, name: '' }); onDone();
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <form onSubmit={submit} className="grid items-end gap-3 border-t border-border pt-4 md:grid-cols-5">
      <Field label="New term"><Input required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Term 1 (Apr–Sep)" /></Field>
      <Field label="Due date"><Input type="date" required value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
      <Field label="Late fee (₹)"><Input type="number" min={0} value={f.lateFee} onChange={(e) => setF({ ...f, lateFee: e.target.value })} placeholder="0" /></Field>
      <Field label="Grace days"><Input type="number" min={0} max={365} value={f.grace} onChange={(e) => setF({ ...f, grace: e.target.value })} /></Field>
      <Button type="submit"><Plus className="size-4" />Add term</Button>
      {error && <div className="md:col-span-5"><ErrorNote message={error} /></div>}
    </form>
  );
}

export function RouteFees({ canManage }: { canManage: boolean }) {
  const routes = useApi<Route[]>('/transport/routes');
  if (routes.loading) return <Loading />;
  if (routes.error) return <ErrorNote message={routes.error.message} />;
  const active = routes.data?.filter((r) => r.isActive) ?? [];
  return (
    <Card>
      <CardHeader><CardTitle>Fees by route and stop</CardTitle><CardDescription>Fee per term. Leave a stop empty to use the route fee; set it for distance-based fees.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        {!active.length && <Empty>No routes yet. Add them under Transport.</Empty>}
        {active.map((r) => <RouteFeeRow key={r.id} route={r} canManage={canManage} onSaved={routes.reload} />)}
      </CardContent>
    </Card>
  );
}

function RouteFeeRow({ route, canManage, onSaved }: { route: Route; canManage: boolean; onSaved: () => void }) {
  const [fee, setFee] = useState(rupees(route.termFeePaise));
  const [stops, setStops] = useState(route.stops.map((s) => ({ ...s, fee: rupees(s.termFeePaise) })));
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const save = async () => {
    setError(undefined); setSaved(false);
    try {
      await api(`/transport/routes/${route.id}`, { method: 'PATCH', json: { termFeePaise: toPaise(fee) ?? 0 } });
      await api(`/transport/routes/${route.id}/stops`, {
        method: 'PUT',
        json: { stops: stops.map((s) => ({ id: s.id, name: s.name, pickupTime: s.pickupTime ?? undefined, dropTime: s.dropTime ?? undefined, termFeePaise: toPaise(s.fee) })) },
      });
      setSaved(true); onSaved();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><div className="font-medium">{route.code} · {route.name}</div><div className="text-xs text-muted-foreground">{route.riders} student{route.riders === 1 ? '' : 's'}</div></div>
        <div className="flex items-end gap-2">
          <Field label="Route fee (₹)"><Input className="w-32" type="number" min={0} disabled={!canManage} value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
          {canManage && <Button variant="outline" onClick={save}><Save className="size-4" />Save</Button>}
        </div>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {stops.map((s, i) => (
          <label key={s.id} className="flex items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm">
            <span>{s.name}{s.riders ? <span className="text-xs text-muted-foreground"> · {s.riders}</span> : null}</span>
            <Input aria-label={`Fee for ${s.name}`} className="h-8 w-24" type="number" min={0} disabled={!canManage} placeholder={fee || '0'} value={s.fee}
              onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, fee: e.target.value } : x)))} />
          </label>
        ))}
      </div>
      {saved && <p className="mt-2 text-xs text-emerald-700">Saved. New invoices use these fees; invoices already raised keep theirs.</p>}
      <ErrorNote message={error} />
    </div>
  );
}
