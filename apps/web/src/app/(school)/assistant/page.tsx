'use client';

import { BookOpen, Loader2, MessageSquarePlus, Send, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AnswerText } from '@/components/ai/answer';
import { useSession } from '@/components/shell/session';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/ui/feedback';
import { api, ApiError, useApi } from '@/lib/api';
import { cn, formatDateTime } from '@/lib/utils';

interface Source { n: number; materialId: string; title: string; source: string; excerpt: string }
interface Message { id: string; role: 'USER' | 'ASSISTANT'; content: string; sources: Source[] | null; mode: string | null; createdAt: string }
interface Conversation { id: string; title: string; updatedAt: string }
interface Status { enabled: boolean; reachable: boolean; llmConfigured: boolean; dailyLimit: number; remainingToday: number; materials: number; indexed: number }

const STUDENT_PROMPTS = ['Explain the main idea of my latest science notes', 'Give me three practice questions on fractions', 'What is the difference between speed and velocity?'];
const STAFF_PROMPTS = ['Summarise the key points of the notes I shared', 'Suggest three quiz questions from my class materials'];

function Sources({ sources, highlight }: { sources: Source[]; highlight: number | null }) {
  if (!sources.length) return null;
  return (
    <div className="mt-3 space-y-1.5 border-t border-border/60 pt-3">
      <div className="text-xs font-medium text-muted-foreground">From your study materials</div>
      {sources.map((s) => (
        <details key={s.n} id={`src-${s.n}`} open={highlight === s.n} className={cn('rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs', highlight === s.n && 'border-indigo-300 bg-indigo-50')}>
          <summary className="cursor-pointer select-none">
            <span className="mr-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded bg-indigo-100 px-1 text-[10px] font-semibold text-indigo-700">{s.n}</span>
            <span className="font-medium">{s.title}</span> <span className="text-muted-foreground">· {s.source}</span>
          </summary>
          <p className="mt-1.5 text-muted-foreground">{s.excerpt}</p>
          <a href="/materials" className="mt-1 inline-flex items-center gap-1 text-indigo-700 hover:underline"><BookOpen className="size-3" />Open notes &amp; materials</a>
        </details>
      ))}
    </div>
  );
}

function Bubble({ m }: { m: Message }) {
  const [cite, setCite] = useState<number | null>(null);
  if (m.role === 'USER') {
    return <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2.5 text-sm text-white">{m.content}</div>;
  }
  return (
    <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-border/70 bg-card px-4 py-3 shadow-sm">
      {m.mode === 'EXTRACTIVE' && <Badge tone="muted" className="mb-2">Matching passages</Badge>}
      {m.mode === 'NO_MATCH' && <Badge tone="muted" className="mb-2">Not in your materials</Badge>}
      <AnswerText text={m.content} onCite={(n) => setCite(n)} />
      <Sources sources={m.sources ?? []} highlight={cite} />
    </div>
  );
}

export default function AssistantPage() {
  const me = useSession();
  const status = useApi<Status>('/ai/assistant/status');
  const list = useApi<Conversation[]>('/ai/assistant/conversations');
  const [active, setActive] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, busy]);

  async function open(id: string) {
    setError(undefined);
    setActive(id);
    try {
      setMessages((await api<{ messages: Message[] }>(`/ai/assistant/conversations/${id}`)).messages);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function startNew() {
    setActive(null);
    setMessages([]);
    setError(undefined);
  }

  async function ask(text = question) {
    const q = text.trim();
    if (q.length < 2 || busy) return;
    setBusy(true);
    setError(undefined);
    setQuestion('');
    setMessages((ms) => [...ms, { id: `pending-${Date.now()}`, role: 'USER', content: q, sources: null, mode: null, createdAt: new Date().toISOString() }]);
    try {
      const r = await api<{ conversationId: string; message: Message; remainingToday: number }>('/ai/assistant/ask', { method: 'POST', json: { question: q, conversationId: active ?? undefined } });
      setActive(r.conversationId);
      setMessages((ms) => [...ms, r.message]);
      void list.reload();
      void status.reload();
    } catch (e) {
      setMessages((ms) => ms.slice(0, -1));
      setQuestion(q);
      setError(e instanceof ApiError && e.status === 503 ? 'The assistant is not reachable right now. Try again in a few minutes.' : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    await api(`/ai/assistant/conversations/${id}`, { method: 'DELETE' }).catch(() => undefined);
    if (active === id) startNew();
    void list.reload();
  }

  const st = status.data;
  const prompts = me.user.userType === 'STUDENT' ? STUDENT_PROMPTS : STAFF_PROMPTS;
  const disabled = !st?.enabled || st.remainingToday <= 0;

  return (
    <div className="space-y-6">
      <PageHeader title="Study assistant" description={me.user.userType === 'STUDENT'
        ? 'Ask about anything in the notes and materials your teachers shared. Answers show where they come from.'
        : 'Ask about the notes and materials shared with your classes.'} />
      {status.error && <ErrorNote message={status.error.message} />}
      {st && !st.enabled && <ErrorNote message="The study assistant is switched off for this school." />}
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Card className="h-fit">
          <CardContent className="space-y-2 p-3">
            <Button variant="outline" className="w-full justify-start" onClick={startNew}><MessageSquarePlus className="size-4" />New conversation</Button>
            {list.loading && !list.data && <Loading />}
            {list.data?.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">Your conversations will appear here. Only you can see them.</p>}
            <ul className="space-y-0.5">
              {list.data?.map((c) => (
                <li key={c.id} className={cn('group flex items-center rounded-md', active === c.id ? 'bg-indigo-50' : 'hover:bg-muted')}>
                  <button type="button" onClick={() => open(c.id)} className="min-w-0 flex-1 px-2 py-1.5 text-left">
                    <div className={cn('truncate text-sm', active === c.id && 'font-medium text-indigo-700')}>{c.title}</div>
                    <div className="text-[11px] text-muted-foreground">{formatDateTime(c.updatedAt)}</div>
                  </button>
                  <button type="button" aria-label={`Delete "${c.title}"`} onClick={() => remove(c.id)} className="mr-1 rounded p-1 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100 focus:opacity-100">
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card className="flex min-h-[32rem] flex-col">
          <CardContent className="flex flex-1 flex-col gap-4 p-4 md:p-5">
            <div className="flex-1 space-y-4" aria-live="polite">
              {!messages.length && !busy && (
                <div className="flex flex-col items-center gap-4 py-10 text-center">
                  <div className="rounded-full bg-indigo-100 p-3 text-indigo-700"><Sparkles className="size-6" /></div>
                  <div>
                    <div className="font-medium">What would you like to learn today?</div>
                    {st && <div className="mt-1 text-sm text-muted-foreground">{st.materials ? `Answers draw on ${st.materials} shared material${st.materials === 1 ? '' : 's'}.` : 'No study materials have been shared with you yet.'}</div>}
                  </div>
                  <div className="flex max-w-xl flex-wrap justify-center gap-2">
                    {prompts.map((p) => <Button key={p} size="sm" variant="outline" disabled={disabled} onClick={() => ask(p)}>{p}</Button>)}
                  </div>
                </div>
              )}
              {messages.map((m) => <Bubble key={m.id} m={m} />)}
              {busy && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Looking through your materials…</div>}
              <div ref={end} />
            </div>
            {!messages.length && !busy && list.data?.length === 0 && st?.materials === 0 && <Empty>Ask your teachers to share notes on the Notes &amp; materials page.</Empty>}
            <ErrorNote message={error} />
            <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
              <label className="sr-only" htmlFor="question">Your question</label>
              <textarea id="question" value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} maxLength={2000} disabled={disabled}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(); } }}
                placeholder={disabled && st?.enabled ? 'You have reached today\'s limit. Try again tomorrow.' : 'Ask a question about your subjects…'}
                className="min-h-11 flex-1 resize-none rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30" />
              <Button type="submit" disabled={busy || disabled || question.trim().length < 2} aria-label="Ask"><Send className="size-4" /></Button>
            </form>
            {st && (
              <p className="text-[11px] text-muted-foreground">
                {st.remainingToday} of {st.dailyLimit} questions left for the next 24 hours.
                {!st.llmConfigured && ' AI answers are not switched on yet, so the assistant shows the matching parts of your materials.'}
                {' '}The assistant can make mistakes: check important facts with your teacher.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
