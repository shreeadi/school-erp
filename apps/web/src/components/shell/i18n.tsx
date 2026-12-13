'use client';

import { Languages } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { intlLocale, type Key, LOCALE_NAMES, LOCALES, type Locale, type Params, toLocale, translate } from '@/lib/i18n';
import { cn, setDateLocale } from '@/lib/utils';

interface I18n {
  locale: Locale;
  /** Change the language on this device (the caller saves it to the account when signed in). */
  setLocale: (l: Locale) => void;
  t: (key: Key, params?: Params) => string;
}

const STORAGE_KEY = 'erp_locale';
const I18nContext = createContext<I18n | null>(null);

export function storedLocale(): Locale | null {
  if (typeof window === 'undefined') return null;
  const v = window.localStorage.getItem(STORAGE_KEY);
  return v ? toLocale(v) : null;
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');
  useEffect(() => { const s = storedLocale(); if (s) setLocaleState(s); }, []);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  setDateLocale(intlLocale(locale));
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    window.localStorage.setItem(STORAGE_KEY, l);
  }, []);
  const value = useMemo<I18n>(() => ({ locale, setLocale, t: (key, params) => translate(locale, key, params) }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useT(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useT must be used inside I18nProvider');
  return ctx;
}

/** A compact language picker. `onPick` runs after the language changes (e.g. to save it to the account). */
export function LanguageSelect({ onPick, className, tone = 'light' }: { onPick?: (l: Locale) => void; className?: string; tone?: 'light' | 'dark' }) {
  const { locale, setLocale, t } = useT();
  return (
    <label className={cn('flex items-center gap-2 text-sm', className)}>
      <Languages className={cn('h-4 w-4 shrink-0', tone === 'dark' ? 'text-indigo-300' : 'text-muted-foreground')} aria-hidden />
      <span className="sr-only">{t('shell.language')}</span>
      <select
        aria-label={t('shell.language')}
        value={locale}
        onChange={(e) => { const l = toLocale(e.target.value); setLocale(l); onPick?.(l); }}
        className={cn('min-w-0 flex-1 rounded-md border px-2 py-1 text-sm', tone === 'dark' ? 'border-white/20 bg-white/10 text-white [&>option]:text-black' : 'border-border bg-background')}
      >
        {LOCALES.map((l) => <option key={l} value={l}>{LOCALE_NAMES[l]}</option>)}
      </select>
    </label>
  );
}
