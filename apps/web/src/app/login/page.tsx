'use client';

import { GraduationCap } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorNote } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { LanguageSelect, useT } from '@/components/shell/i18n';
import { api } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { t } = useT();

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      await api('/auth/login', { method: 'POST', json: { schoolCode: f.get('schoolCode'), email: f.get('email'), password: f.get('password') } });
      router.replace('/dashboard');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="hero-banner flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm shadow-2xl">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-md"><GraduationCap className="h-6 w-6" /></div>
          <CardTitle className="text-xl">{t('login.title')}</CardTitle>
          <CardDescription>{t('login.subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <Field label={t('login.schoolCode')}><Input name="schoolCode" required autoComplete="organization" placeholder={t('login.schoolCodeExample')} className="uppercase" /></Field>
            <Field label={t('login.email')}><Input name="email" type="email" required autoComplete="username" /></Field>
            <Field label={t('login.password')}><Input name="password" type="password" required autoComplete="current-password" /></Field>
            <ErrorNote message={error} />
            <Button type="submit" className="w-full" disabled={busy}>{busy ? t('login.signingIn') : t('login.signIn')}</Button>
          </form>
          <LanguageSelect className="mt-5" />
          <p className="mt-4 text-center text-xs text-muted-foreground">
            {t('login.platform')} <Link href="/platform/login" className="text-primary underline-offset-4 hover:underline">{t('login.platformLink')}</Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
