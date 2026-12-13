import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DICTIONARIES, intlLocale, LOCALES, toLocale, translate } from '../src/lib/i18n.ts';

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

describe('interface translations', () => {
  it('every language has every English key, non-empty, with the same placeholders', () => {
    const keys = Object.keys(DICTIONARIES.en);
    for (const l of LOCALES) {
      const d = DICTIONARIES[l] as Record<string, string>;
      assert.deepEqual(Object.keys(d).sort(), [...keys].sort(), `${l} has exactly the English keys`);
      for (const k of keys) {
        assert.ok(d[k].trim().length > 0, `${l} ${k} is not empty`);
        assert.equal(holes(d[k]), holes((DICTIONARIES.en as Record<string, string>)[k]), `${l} ${k} keeps the placeholders`);
      }
    }
  });

  it('translations are really translated (not English copied over), apart from names that stay the same', () => {
    const same = new Set(['notif.channel.SMS', 'notif.channel.WHATSAPP']);
    for (const l of LOCALES.filter((x) => x !== 'en')) {
      const copied = Object.entries(DICTIONARIES[l]).filter(([k, v]) => !same.has(k) && v === (DICTIONARIES.en as Record<string, string>)[k]).map(([k]) => k);
      assert.deepEqual(copied, [], `${l} copies English for ${copied.join(', ')}`);
    }
  });

  it('fills placeholders and falls back to English for unknown languages', () => {
    assert.equal(translate('en', 'dash.welcome', { name: 'Asha' }), 'Welcome, Asha');
    assert.equal(translate('hi', 'dash.welcome', { name: 'Asha' }), 'स्वागत है, Asha');
    assert.equal(translate('ta', 'shell.unread', { count: 3 }), '3 படிக்காதவை');
    assert.equal(translate('en', 'dash.feesDue', {}), 'Fees due: ', 'a missing value is left empty');
    assert.equal(toLocale('kn-IN'), 'kn');
    assert.equal(toLocale('de'), 'en');
    assert.equal(toLocale(undefined), 'en');
  });

  it('dates use Latin digits in every language', () => {
    const d = new Date('2026-12-15T00:00:00Z');
    for (const l of LOCALES) {
      const s = d.toLocaleDateString(intlLocale(l), { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
      assert.match(s, /15/, `${l}: ${s}`);
      assert.match(s, /2026/, `${l}: ${s}`);
    }
  });
});
