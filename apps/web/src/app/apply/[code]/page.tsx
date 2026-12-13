'use client';

import { CheckCircle2, GraduationCap } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { blankEnquiry, cleanEnquiry, EnquiryFields } from '@/components/management/admissions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNote, Loading } from '@/components/ui/feedback';
import { api, useApi } from '@/lib/api';

interface Form { school: { name: string; city: string | null }; years: { id: string; name: string; isCurrent: boolean }[]; grades: { id: string; name: string }[] }

/** The public admission enquiry form. No sign-in; the school is in the link. */
export default function ApplyPage() {
  const { code } = useParams<{ code: string }>();
  const { data, loading, error } = useApi<Form>(`/admissions/public/${encodeURIComponent(code)}`);
  const [v, setV] = useState<Record<string, string> | null>(null);
  const [sent, setSent] = useState<{ applicationNumber: string; alreadyReceived: boolean }>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const value = v ?? blankEnquiry(data?.years.find((y) => !y.isCurrent)?.id ?? data?.years[0]?.id ?? '');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(undefined); setBusy(true);
    try { setSent(await api(`/admissions/public/${encodeURIComponent(code)}/enquiries`, { method: 'POST', json: cleanEnquiry(value) })); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <main className="hero-banner flex min-h-screen items-start justify-center p-4 md:p-10">
      <Card className="w-full max-w-2xl shadow-2xl">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-md"><GraduationCap className="h-6 w-6" /></div>
          <CardTitle className="text-xl">{data ? `Admission enquiry: ${data.school.name}` : 'Admission enquiry'}</CardTitle>
          <CardDescription>{data?.school.city ? `${data.school.city} · ` : ''}The school office will call you back.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading && <Loading />}
          {error && <ErrorNote message={error.status === 404 ? 'This school is not taking enquiries online. Please contact the school office.' : error.message} />}
          {sent && (
            <div className="space-y-2 py-6 text-center">
              <CheckCircle2 className="mx-auto size-10 text-success" />
              <div className="text-lg font-semibold">{sent.alreadyReceived ? 'We already have this enquiry' : 'Thank you, we have your enquiry'}</div>
              <p className="text-sm text-muted-foreground">Your reference number is <span className="font-mono font-medium text-foreground">{sent.applicationNumber}</span>. Please keep it for when the school calls.</p>
            </div>
          )}
          {data && !sent && (
            <form onSubmit={submit} className="space-y-4">
              <EnquiryFields years={data.years} grades={data.grades} value={value} onChange={setV} />
              <ErrorNote message={err} />
              <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Sending…' : 'Send enquiry'}</Button>
              <p className="text-center text-xs text-muted-foreground">Your details are shared only with this school, to process the admission.</p>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
