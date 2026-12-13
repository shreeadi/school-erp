'use client';

import { BookPlus, RotateCcw, Search, Send } from 'lucide-react';
import { useState } from 'react';
import { Pager } from '@/components/fees/shared';
import { StatTile, StatusBadge } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, type Paged, useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { cn, formatDate } from '@/lib/utils';
import { PersonPicker, type Picked } from './pickers';

interface Book { id: string; title: string; author: string | null; isbn: string | null; category: string | null; shelf: string | null; totalCopies: number; availableCopies: number }
export interface Loan {
  id: string; issuedOn: string; dueOn: string; returnedOn: string | null; renewals: number; finePaise: number; fineWaived: boolean; lost: boolean;
  copy: { accessionNumber: string; book: { id: string; title: string; author: string | null } };
  borrower: { kind: 'STUDENT' | 'STAFF'; id: string; name: string; number: string };
  overdueDays: number; fineSoFarPaise: number;
  /** Phase 7: where a fine went. A student's is billed at the fee desk; a staff member's is deducted from pay. */
  feeInvoice?: { id: string; status: string; netPaise: number; paidPaise: number } | null; payslipId?: string | null;
}
interface ReturnResult { fineDuePaise: number; waivedPaise: number; lostChargePaise: number; feeInvoice: { id: string; netPaise: number } | null; payrollDeduction: boolean; borrower: { name: string } }
interface Summary { titles: number; copies: { available: number; issued: number; lost: number; withdrawn: number }; booksOut: number; overdue: number; finesThisMonthPaise: number; popular: { bookId: string; title: string; loans: number }[] }

export function LibrarySummary() {
  const { data, loading, error } = useApi<Summary>('/library/summary');
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error.message} />;
  if (!data) return null;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Titles" value={data.titles} hint={`${data.copies.available + data.copies.issued} copies in circulation`} />
        <StatTile label="Books out" value={data.booksOut} hint={`${data.copies.available} on the shelf`} />
        <StatTile label="Overdue" value={data.overdue} tone={data.overdue ? 'danger' : 'success'} hint="Past their due date" />
        <StatTile label="Fines this month" value={formatPaise(data.finesThisMonthPaise)} hint={`${data.copies.lost} copies lost`} />
      </div>
      <Card>
        <CardHeader><CardTitle>Most borrowed (last six months)</CardTitle></CardHeader>
        <CardContent>{data.popular.length ? (
          <ol className="space-y-2">{data.popular.map((p, i) => <li key={p.bookId} className="flex justify-between text-sm"><span>{i + 1}. {p.title}</span><span className="tabular-nums text-muted-foreground">{p.loans} loans</span></li>)}</ol>
        ) : <Empty>No loans yet.</Empty>}</CardContent>
      </Card>
    </div>
  );
}

export function Catalogue({ desk }: { desk: boolean }) {
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, loading, error, reload } = useApi<Paged<Book> & { categories: string[] }>(`/library/books?page=${page}&pageSize=20${term ? `&search=${encodeURIComponent(term)}` : ''}${category ? `&category=${encodeURIComponent(category)}` : ''}`);
  return (
    <div className="space-y-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setPage(1); setTerm(search); }}>
        <Field label="Search"><div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" /><Input className="w-72 pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title, author, ISBN or accession no." /></div></Field>
        <Field label="Category"><Select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className="w-44"><option value="">All</option>{data?.categories.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Button type="submit" variant="outline">Search</Button>
        {desk && <Button type="button" className="ml-auto" onClick={() => setAdding(!adding)}><BookPlus className="size-4" />Add a book</Button>}
      </form>
      {adding && <AddBook onDone={() => { setAdding(false); reload(); }} />}
      {loading && <Loading />}
      <ErrorNote message={error?.message} />
      {data && !data.items.length && <Empty>No books match.</Empty>}
      {data && data.items.length > 0 && (
        <Card><CardContent className="overflow-x-auto pt-6">
          <Table>
            <THead><Tr><Th>Title</Th><Th>Category</Th><Th>Shelf</Th><Th className="text-right">On the shelf</Th></Tr></THead>
            <TBody>{data.items.map((b) => (
              <Tr key={b.id}>
                <Td><div className="font-medium">{b.title}</div><div className="text-xs text-muted-foreground">{b.author}{b.isbn ? ` · ISBN ${b.isbn}` : ''}</div></Td>
                <Td>{b.category ?? '—'}</Td><Td>{b.shelf ?? '—'}</Td>
                <Td className="text-right">{b.availableCopies ? <Badge tone="success">{b.availableCopies} of {b.totalCopies}</Badge> : <Badge tone="muted">All out</Badge>}</Td>
              </Tr>
            ))}</TBody>
          </Table>
          <div className="mt-4"><Pager page={data.page} totalPages={data.totalPages} onPage={setPage} /></div>
        </CardContent></Card>
      )}
    </div>
  );
}

function AddBook({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ title: '', author: '', isbn: '', category: '', shelf: '', copies: '1' });
  const [error, setError] = useState<string>();
  const [added, setAdded] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      const b = await api<{ title: string; copies: { accessionNumber: string }[] }>('/library/books', { method: 'POST', json: {
        title: f.title, author: f.author || undefined, isbn: f.isbn || undefined, category: f.category || undefined, shelf: f.shelf || undefined, copies: Number(f.copies) || 1,
      } });
      setAdded(`${b.title}: copies ${b.copies.map((c) => c.accessionNumber).join(', ')}. Write these numbers in the books.`);
      setF({ title: '', author: '', isbn: '', category: f.category, shelf: f.shelf, copies: '1' });
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>Add a book</CardTitle><CardDescription>Copies get accession numbers automatically.</CardDescription></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-3 md:grid-cols-3">
          <div className="md:col-span-2"><Field label="Title"><Input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
          <Field label="Author"><Input value={f.author} onChange={(e) => setF({ ...f, author: e.target.value })} /></Field>
          <Field label="ISBN"><Input value={f.isbn} onChange={(e) => setF({ ...f, isbn: e.target.value })} placeholder="978-…" /></Field>
          <Field label="Category"><Input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Shelf"><Input value={f.shelf} onChange={(e) => setF({ ...f, shelf: e.target.value })} /></Field><Field label="Copies"><Input type="number" min={1} max={200} value={f.copies} onChange={(e) => setF({ ...f, copies: e.target.value })} /></Field></div>
          {added && <div className="rounded-md bg-success/10 px-3 py-2 text-sm text-success md:col-span-3">{added}</div>}
          {error && <div className="md:col-span-3"><ErrorNote message={error} /></div>}
          <div className="flex gap-2 md:col-span-3"><Button type="submit">Add book</Button><Button type="button" variant="ghost" onClick={onDone}>Done</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

export function LoanTable({ loans, desk, onChange }: { loans: Loan[]; desk: boolean; onChange?: () => void }) {
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const act = async (path: string, json: unknown = {}) => {
    setError(undefined); setNote(undefined);
    try {
      const r = await api<ReturnResult>(path, { method: 'POST', json });
      if (path.endsWith('/return')) {
        if (r.feeInvoice) setNote(`${formatPaise(r.feeInvoice.netPaise)} was added to ${r.borrower.name}'s fees. The family can pay it at the fee desk or online.`);
        else if (r.payrollDeduction) setNote(`The fine of ${formatPaise(r.fineDuePaise)} will be deducted in ${r.borrower.name}'s next payroll.`);
      }
      onChange?.();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <ErrorNote message={error} />
      {note && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{note}</p>}
      <Table>
        <THead><Tr><Th>Book</Th>{desk && <Th>Borrower</Th>}<Th>Issued</Th><Th>Due</Th><Th>Fine</Th>{desk && <Th />}</Tr></THead>
        <TBody>{loans.map((l) => (
          <Tr key={l.id}>
            <Td><div className="font-medium">{l.copy.book.title}</div><div className="text-xs text-muted-foreground">{l.copy.accessionNumber}{l.copy.book.author ? ` · ${l.copy.book.author}` : ''}</div></Td>
            {desk && <Td><div>{l.borrower.name}</div><div className="text-xs text-muted-foreground">{l.borrower.kind === 'STAFF' ? 'Staff' : 'Student'} · {l.borrower.number}</div></Td>}
            <Td className="whitespace-nowrap">{formatDate(l.issuedOn)}</Td>
            <Td className="whitespace-nowrap">
              {l.returnedOn ? <><div>Returned {formatDate(l.returnedOn)}</div>{l.lost && <StatusBadge status="REJECTED" label="Lost" />}</>
                : <><div className={cn(l.overdueDays > 0 && 'font-medium text-destructive')}>{formatDate(l.dueOn)}</div>{l.overdueDays > 0 ? <div className="text-xs text-destructive">{l.overdueDays} day{l.overdueDays === 1 ? '' : 's'} late</div> : l.renewals > 0 && <div className="text-xs text-muted-foreground">Renewed {l.renewals}×</div>}</>}
            </Td>
            <Td className="tabular-nums">
              {l.fineWaived ? <span className="text-muted-foreground">Waived</span> : l.fineSoFarPaise ? formatPaise(l.fineSoFarPaise) : '—'}
              {l.feeInvoice && <div className="text-xs text-muted-foreground">{l.feeInvoice.status === 'PAID' ? 'Paid at fee desk' : l.feeInvoice.status === 'CANCELLED' ? 'Bill cancelled' : 'Billed to fees'}</div>}
              {l.payslipId && <div className="text-xs text-muted-foreground">Deducted from pay</div>}
              {!l.feeInvoice && !l.payslipId && l.returnedOn && l.borrower.kind === 'STAFF' && l.finePaise > 0 && !l.fineWaived && <div className="text-xs text-muted-foreground">To be deducted from pay</div>}
            </Td>
            {desk && (
              <Td className="text-right">{!l.returnedOn && (
                <div className="flex flex-wrap justify-end gap-1">
                  <Button size="sm" onClick={() => act(`/library/loans/${l.id}/return`)}>Return{l.fineSoFarPaise ? ` (${formatPaise(l.fineSoFarPaise)})` : ''}</Button>
                  {l.fineSoFarPaise > 0 && <Button size="sm" variant="outline" onClick={() => act(`/library/loans/${l.id}/return`, { waiveFine: true })}>Return, waive fine</Button>}
                  {l.overdueDays === 0 && <Button size="sm" variant="outline" onClick={() => act(`/library/loans/${l.id}/renew`)}><RotateCcw className="size-3.5" />Renew</Button>}
                  <Button size="sm" variant="ghost" onClick={() => act(`/library/loans/${l.id}/return`, { lost: true })}>Lost</Button>
                </div>
              )}</Td>
            )}
          </Tr>
        ))}</TBody>
      </Table>
    </>
  );
}

export function Desk() {
  const [borrower, setBorrower] = useState<Picked | null>(null);
  const [accession, setAccession] = useState('');
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  const [state, setState] = useState<'open' | 'overdue' | 'returned'>('overdue');
  const [page, setPage] = useState(1);
  const loans = useApi<Paged<Loan>>(`/library/loans?state=${state}&page=${page}&pageSize=25`);
  const issue = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined); setMsg(undefined);
    if (!borrower) { setError('Choose who is borrowing'); return; }
    try {
      const l = await api<Loan>('/library/loans', { method: 'POST', json: { accessionNumber: accession, ...(borrower.kind === 'STUDENT' ? { studentId: borrower.id } : { staffId: borrower.id }) } });
      setMsg(`${l.copy.book.title} issued to ${l.borrower.name}, due ${formatDate(l.dueOn)}`); setAccession(''); loans.reload();
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Issue a book</CardTitle><CardDescription>Scan or type the accession number, then find the borrower.</CardDescription></CardHeader>
        <CardContent>
          <form onSubmit={issue} className="grid gap-3 md:grid-cols-[12rem_1fr_auto] md:items-end">
            <Field label="Accession no."><Input required value={accession} onChange={(e) => setAccession(e.target.value)} placeholder="A00012" /></Field>
            <Field label="Borrower"><PersonPicker kinds={['STUDENT', 'STAFF']} value={borrower} onChange={setBorrower} placeholder="Student or staff name or number" /></Field>
            <Button type="submit"><Send className="size-4" />Issue</Button>
          </form>
          {msg && <div className="mt-3 rounded-md bg-success/10 px-3 py-2 text-sm text-success">{msg}</div>}
          <div className="mt-3"><ErrorNote message={error} /></div>
        </CardContent>
      </Card>
      <div className="flex items-end gap-3">
        <Field label="Show"><Select value={state} onChange={(e) => { setState(e.target.value as typeof state); setPage(1); }} className="w-48">
          <option value="overdue">Overdue</option><option value="open">All books out</option><option value="returned">Returned</option>
        </Select></Field>
        {loans.data && <div className="pb-2 text-sm text-muted-foreground">{loans.data.total} loan{loans.data.total === 1 ? '' : 's'}</div>}
      </div>
      {loans.loading && <Loading />}
      {loans.data && !loans.data.items.length && <Empty>{state === 'overdue' ? 'Nothing overdue.' : 'No loans.'}</Empty>}
      {loans.data && loans.data.items.length > 0 && (
        <Card><CardContent className="overflow-x-auto pt-6">
          <LoanTable loans={loans.data.items} desk onChange={loans.reload} />
          <div className="mt-4"><Pager page={loans.data.page} totalPages={loans.data.totalPages} onPage={setPage} /></div>
        </CardContent></Card>
      )}
    </div>
  );
}

/** A student's or parent's (or a teacher's own) books. */
export function MyBooks({ studentId }: { studentId?: string | null }) {
  const [state, setState] = useState<'open' | 'returned'>('open');
  const { data, loading, error } = useApi<Paged<Loan>>(`/library/loans?state=${state}&pageSize=50${studentId ? `&studentId=${studentId}` : ''}`);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle>{state === 'open' ? 'Books borrowed' : 'Returned books'}</CardTitle>
        <Select aria-label="Show" value={state} onChange={(e) => setState(e.target.value as typeof state)} className="w-40"><option value="open">Borrowed now</option><option value="returned">Returned</option></Select>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {loading && <Loading />}
        <ErrorNote message={error?.message} />
        {data && !data.items.length && <Empty>{state === 'open' ? 'No books borrowed right now.' : 'Nothing returned yet.'}</Empty>}
        {data && data.items.length > 0 && <LoanTable loans={data.items} desk={false} />}
      </CardContent>
    </Card>
  );
}
