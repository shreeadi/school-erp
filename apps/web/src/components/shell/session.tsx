'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect } from 'react';
import { Loading } from '@/components/ui/feedback';
import { type Me, useApi } from '@/lib/api';
import { toLocale } from '@/lib/i18n';
import { storedLocale, useT } from './i18n';

const SessionContext = createContext<Me | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { data, error } = useApi<Me>('/auth/me');
  const { setLocale, t } = useT();
  useEffect(() => { if (error?.status === 401) router.replace('/login'); }, [error, router]);
  // The account's language wins; otherwise this device's choice, otherwise the school's.
  useEffect(() => { if (data) setLocale(data.user.locale ? toLocale(data.user.locale) : storedLocale() ?? toLocale(data.school.locale)); }, [data, setLocale]);
  if (!data) return <Loading label={t('common.loadingWorkspace')} />;
  return <SessionContext.Provider value={data}>{children}</SessionContext.Provider>;
}

export function useSession(): Me {
  const me = useContext(SessionContext);
  if (!me) throw new Error('useSession must be used inside SessionProvider');
  return me;
}

/** UI hint only. The API enforces every permission and record scope. */
export function can(me: Me, permission: string, scope?: string) {
  const s = me.permissions[permission];
  return Boolean(s && (scope ? s.includes(scope) : s.length));
}
