'use client';

import { Bell, CheckCheck, Send } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Tabs } from '@/components/fees/shared';
import { LanguageSelect, useT } from '@/components/shell/i18n';
import { can, useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { type Key, LOCALE_NAMES, toLocale } from '@/lib/i18n';
import { cn, formatDateTime } from '@/lib/utils';

const CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
const CATEGORIES = ['ANNOUNCEMENT', 'ATTENDANCE', 'HOMEWORK', 'RESULTS', 'LEAVE', 'FEES', 'LIBRARY', 'PAYROLL'] as const;
type Channel = (typeof CHANNELS)[number];

interface Item { id: string; category: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }
interface Prefs { locale: string | null; schoolLocale: string; contact: { email: string; phone: string | null }; categories: { category: string; channels: { channel: Channel; enabled: boolean }[] }[] }
interface Settings {
  channels: Record<Channel, boolean>; routing: Record<string, Channel[]>;
  reminders: { enabled: boolean; feeDaysBefore: number; libraryDaysBefore: number };
  providers: { channel: Channel; driver: string; available: boolean }[];
  last7Days: { channel: Channel; status: string; count: number }[];
}
interface Delivery { id: string; channel: Channel; recipient: string; status: string; provider: string | null; error: string | null; attempts: number; createdAt: string; notification: { category: string; title: string; user: { fullName: string } } }

const changed = () => window.dispatchEvent(new Event('notifications:changed'));

function Inbox() {
  const { t } = useT();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data, error, loading, reload } = useApi<{ items: Item[]; unread: number }>(`/notifications?limit=100${unreadOnly ? '&unread=true' : ''}`);
  const markRead = async (id: string) => { await api(`/notifications/${id}/read`, { method: 'POST' }); await reload(); changed(); };
  const markAll = async () => { await api('/notifications/read-all', { method: 'POST' }); await reload(); changed(); };
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />{t('notif.unreadOnly')}</label>
        <Button variant="outline" size="sm" onClick={markAll} disabled={!data?.unread}><CheckCheck className="mr-1.5 h-4 w-4" />{t('notif.markAllRead')}</Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {loading && !data ? <Loading label={t('common.loading')} /> : error ? <ErrorNote message={error.message} /> : !data?.items.length ? <Empty>{t('notif.empty')}</Empty> : data.items.map((n) => (
          <div key={n.id} className={cn('flex gap-3 rounded-lg border p-3', n.readAt ? 'border-border bg-card' : 'border-indigo-200 bg-indigo-50/60')}>
            <Bell className={cn('mt-0.5 h-4 w-4 shrink-0', n.readAt ? 'text-muted-foreground' : 'text-indigo-600')} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('text-sm', !n.readAt && 'font-semibold')}>{n.title}</span>
                <Badge tone="muted">{t(`notif.cat.${n.category}` as Key)}</Badge>
              </div>
              <p className="mt-0.5 whitespace-pre-line text-sm text-muted-foreground">{n.body}</p>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>{formatDateTime(n.createdAt)}</span>
                {n.link && <Link href={n.link} onClick={() => { if (!n.readAt) void markRead(n.id); }} className="font-medium text-primary hover:underline">{t('notif.open')}</Link>}
                {!n.readAt && <button type="button" onClick={() => markRead(n.id)} className="hover:text-foreground hover:underline">{t('notif.markRead')}</button>}
              </div>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function MySettings() {
  const { t } = useT();
  const { data, error, loading, reload } = useApi<Prefs>('/notifications/preferences');
  const [busy, setBusy] = useState(false);
  if (loading && !data) return <Loading label={t('common.loading')} />;
  if (error || !data) return <ErrorNote message={error?.message} />;
  const optOut = data.categories.flatMap((c) => c.channels.filter((ch) => !ch.enabled).map((ch) => `${c.category}:${ch.channel}`));
  const toggle = async (category: string, channel: Channel, enabled: boolean) => {
    setBusy(true);
    const key = `${category}:${channel}`;
    const next = enabled ? optOut.filter((k) => k !== key) : [...optOut, key];
    try { await api('/notifications/preferences', { method: 'PUT', json: { optOut: next } }); await reload(); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card>
        <CardHeader><CardTitle>{t('notif.languageTitle')}</CardTitle><CardDescription>{t('notif.languageHint')}</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <LanguageSelect onPick={(l) => { void api('/notifications/preferences', { method: 'PUT', json: { locale: l } }); }} />
          <p className="text-xs text-muted-foreground">{t('notif.followSchool', { language: LOCALE_NAMES[toLocale(data.schoolLocale)] })}</p>
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle>{t('notif.channelsTitle')}</CardTitle><CardDescription>{t('notif.channelsHint')}</CardDescription></CardHeader>
        <CardContent className="px-2">
          <Table>
            <TBody>{data.categories.map((c) => (
              <Tr key={c.category}>
                <Td className="font-medium">{t(`notif.cat.${c.category}` as Key)}</Td>
                <Td>
                  {!c.channels.length ? <span className="text-sm text-muted-foreground">{t('notif.noOutbound')}</span> : (
                    <div className="flex flex-wrap gap-4">{c.channels.map((ch) => (
                      <label key={ch.channel} className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" disabled={busy} checked={ch.enabled} onChange={(e) => toggle(c.category, ch.channel, e.target.checked)} />{t(`notif.channel.${ch.channel}`)}
                      </label>
                    ))}</div>
                  )}
                </Td>
              </Tr>
            ))}</TBody>
          </Table>
          <p className="px-3 pt-3 text-xs text-muted-foreground">{t('notif.contact', { email: data.contact.email, phone: data.contact.phone ?? t('notif.noPhone') })}</p>
        </CardContent>
      </Card>
    </div>
  );
}

function SchoolChannels() {
  const { t } = useT();
  const { data, error, loading, reload } = useApi<Settings>('/notifications/settings');
  const [draft, setDraft] = useState<Settings | null>(null);
  const [note, setNote] = useState<string>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setDraft(data); }, [data]);
  if (loading && !data) return <Loading label={t('common.loading')} />;
  if (error || !data || !draft) return <ErrorNote message={error?.message} />;
  const save = async () => {
    setBusy(true); setErr(undefined); setNote(undefined);
    try { await api('/notifications/settings', { method: 'PUT', json: { channels: draft.channels, routing: draft.routing, reminders: draft.reminders } }); await reload(); setNote(t('common.saved')); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const run = async (path: string, format: (r: any) => string) => {
    setBusy(true); setErr(undefined); setNote(undefined);
    try { setNote(format(await api(path, { method: 'POST', json: {} }))); changed(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const result = (r: any) => t('notifAdmin.result', r);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={save} disabled={busy}>{busy ? t('common.saving') : t('common.save')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run('/notifications/test', result)}><Send className="mr-1.5 h-4 w-4" />{t('notifAdmin.sendTest')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run('/notifications/reminders/run', (r) => t('notifAdmin.remindersResult', r))}>{t('notifAdmin.runReminders')}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => run('/notifications/dispatch', result)}>{t('notifAdmin.sendQueued')}</Button>
      </div>
      {note && <div role="status" className="rounded-md border border-border bg-card p-3 text-sm">{note}</div>}
      <ErrorNote message={err} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>{t('notifAdmin.channels')}</CardTitle><CardDescription>{t('notifAdmin.channelsHint')}</CardDescription></CardHeader>
          <CardContent className="space-y-3">{CHANNELS.map((ch) => {
            const p = data.providers.find((x) => x.channel === ch);
            const sent = data.last7Days.filter((x) => x.channel === ch && x.status === 'SENT').reduce((n, x) => n + x.count, 0);
            const failed = data.last7Days.filter((x) => x.channel === ch && x.status === 'FAILED').reduce((n, x) => n + x.count, 0);
            return (
              <label key={ch} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={draft.channels[ch]} onChange={(e) => setDraft({ ...draft, channels: { ...draft.channels, [ch]: e.target.checked } })} />
                <span>
                  <span className="font-medium">{t(`notif.channel.${ch}`)}</span>
                  <span className="block text-xs text-muted-foreground">{p?.available ? t('notifAdmin.provider', { driver: p.driver }) : t('notifAdmin.notConfigured')} · {t('notifAdmin.last7')}: {sent} {t('notifAdmin.status.SENT')}{failed ? `, ${failed} ${t('notifAdmin.status.FAILED')}` : ''}</span>
                </span>
              </label>
            );
          })}</CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{t('notifAdmin.routing')}</CardTitle><CardDescription>{t('notifAdmin.routingHint')}</CardDescription></CardHeader>
          <CardContent className="px-2">
            <Table>
              <THead><Tr><Th>{t('notifAdmin.colMessage')}</Th>{CHANNELS.map((ch) => <Th key={ch} className="text-center">{t(`notif.channel.${ch}`)}</Th>)}</Tr></THead>
              <TBody>{CATEGORIES.map((c) => (
                <Tr key={c}>
                  <Td>{t(`notif.cat.${c}`)}</Td>
                  {CHANNELS.map((ch) => (
                    <Td key={ch} className="text-center">
                      <input type="checkbox" aria-label={`${t(`notif.cat.${c}`)}: ${t(`notif.channel.${ch}`)}`} disabled={!draft.channels[ch]} checked={draft.routing[c]?.includes(ch) ?? false}
                        onChange={(e) => setDraft({ ...draft, routing: { ...draft.routing, [c]: e.target.checked ? [...(draft.routing[c] ?? []), ch] : (draft.routing[c] ?? []).filter((x) => x !== ch) } })} />
                    </Td>
                  ))}
                </Tr>
              ))}</TBody>
            </Table>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>{t('notifAdmin.reminders')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.reminders.enabled} onChange={(e) => setDraft({ ...draft, reminders: { ...draft.reminders, enabled: e.target.checked } })} />{t('notifAdmin.remindersOn')}</label>
          <Field label={t('notifAdmin.feeDays')}><Input type="number" min={0} max={30} value={draft.reminders.feeDaysBefore} onChange={(e) => setDraft({ ...draft, reminders: { ...draft.reminders, feeDaysBefore: Number(e.target.value) } })} /></Field>
          <Field label={t('notifAdmin.libraryDays')}><Input type="number" min={0} max={30} value={draft.reminders.libraryDaysBefore} onChange={(e) => setDraft({ ...draft, reminders: { ...draft.reminders, libraryDaysBefore: Number(e.target.value) } })} /></Field>
        </CardContent>
      </Card>
    </div>
  );
}

function DeliveryLog() {
  const { t } = useT();
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useApi<Delivery[]>(`/notifications/deliveries?limit=200${status ? `&status=${status}` : ''}`);
  const retry = async (id: string) => { await api(`/notifications/deliveries/${id}/retry`, { method: 'POST' }); await reload(); };
  const tone = (s: string) => (s === 'SENT' ? 'success' : s === 'FAILED' ? 'danger' : 'muted') as 'success' | 'danger' | 'muted';
  return (
    <Card>
      <CardHeader className="flex-row items-center gap-3">
        <select aria-label={t('notifAdmin.colStatus')} value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md border border-border bg-background px-2 py-1 text-sm">
          <option value="">{t('common.all')}</option>
          {['QUEUED', 'SENT', 'FAILED'].map((s) => <option key={s} value={s}>{t(`notifAdmin.status.${s}` as Key)}</option>)}
        </select>
      </CardHeader>
      <CardContent className="px-2">
        {loading && !data ? <Loading label={t('common.loading')} /> : error ? <ErrorNote message={error.message} /> : !data?.length ? <Empty>{t('notifAdmin.logEmpty')}</Empty> : (
          <Table>
            <THead><Tr><Th>{t('notifAdmin.colWhen')}</Th><Th>{t('notifAdmin.colTo')}</Th><Th>{t('notifAdmin.colMessage')}</Th><Th>{t('notifAdmin.colChannel')}</Th><Th>{t('notifAdmin.colStatus')}</Th></Tr></THead>
            <TBody>{data.map((d) => (
              <Tr key={d.id}>
                <Td className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(d.createdAt)}</Td>
                <Td><div className="text-sm">{d.notification.user.fullName}</div><div className="text-xs text-muted-foreground">{d.recipient}</div></Td>
                <Td><div className="text-sm">{d.notification.title}</div>{d.error && <div className="text-xs text-destructive">{d.error}</div>}</Td>
                <Td className="text-sm">{t(`notif.channel.${d.channel}`)}{d.provider ? <span className="text-xs text-muted-foreground"> · {d.provider}</span> : null}</Td>
                <Td><Badge tone={tone(d.status)}>{t(`notifAdmin.status.${d.status}` as Key)}</Badge>{d.status === 'FAILED' && <button type="button" onClick={() => retry(d.id)} className="ml-2 text-xs text-primary hover:underline">{t('common.retry')}</button>}</Td>
              </Tr>
            ))}</TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

type Tab = 'inbox' | 'prefs' | 'school' | 'log';

export default function NotificationsPage() {
  const me = useSession();
  const { t } = useT();
  const manage = can(me, 'notifications:manage', 'ALL');
  const [tab, setTab] = useState<Tab>('inbox');
  const tabs: { id: Tab; label: string }[] = [
    { id: 'inbox', label: t('notif.tabInbox') }, { id: 'prefs', label: t('notif.tabPreferences') },
    ...(manage ? [{ id: 'school' as Tab, label: t('notif.tabSchool') }, { id: 'log' as Tab, label: t('notif.tabLog') }] : []),
  ];
  return (
    <div className="space-y-6">
      <PageHeader title={t('notif.title')} description={t('notif.subtitle')} />
      <Tabs value={tab} tabs={tabs} onChange={setTab} />
      {tab === 'inbox' && <Inbox />}
      {tab === 'prefs' && <MySettings />}
      {tab === 'school' && manage && <SchoolChannels />}
      {tab === 'log' && manage && <DeliveryLog />}
    </div>
  );
}
