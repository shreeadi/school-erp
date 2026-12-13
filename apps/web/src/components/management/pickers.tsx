'use client';

import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { api, type Paged } from '@/lib/api';
import { fullName } from '@/lib/utils';

export interface Picked { kind: 'STUDENT' | 'STAFF'; id: string; label: string; hint: string }

interface StudentRow { id: string; firstName: string; lastName: string | null; admissionNumber: string; enrollments: { section: { name: string; grade: { name: string } } }[] }
interface StaffRow { id: string; employeeCode: string; designation: string; user: { fullName: string } }

/**
 * Finds a student (by name or admission number) or a staff member (by name or
 * employee code) as you type. The API decides who the caller may see.
 */
export function PersonPicker({ kinds = ['STUDENT'], value, onChange, placeholder }: {
  kinds?: ('STUDENT' | 'STAFF')[]; value: Picked | null; onChange: (p: Picked | null) => void; placeholder?: string;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Picked[]>([]);
  const kindKey = kinds.join(',');
  useEffect(() => {
    const want = kindKey.split(',');
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      const out: Picked[] = [];
      const term = encodeURIComponent(q.trim());
      if (want.includes('STUDENT')) {
        const r = await api<Paged<StudentRow>>(`/students?search=${term}&status=ACTIVE&pageSize=8`).catch(() => null);
        for (const s of r?.items ?? []) {
          const sec = s.enrollments[0]?.section;
          out.push({ kind: 'STUDENT', id: s.id, label: fullName(s), hint: `${s.admissionNumber}${sec ? ` · ${sec.grade.name} ${sec.name}` : ''}` });
        }
      }
      if (want.includes('STAFF')) {
        const r = await api<Paged<StaffRow>>(`/staff?search=${term}&pageSize=6`).catch(() => null);
        for (const s of r?.items ?? []) out.push({ kind: 'STAFF', id: s.id, label: s.user.fullName, hint: `${s.employeeCode} · ${s.designation}` });
      }
      setResults(out);
    }, 250);
    return () => clearTimeout(t);
  }, [q, kindKey]);

  if (value) {
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-md border border-border bg-card px-3 text-sm">
        <span className="truncate"><span className="font-medium">{value.label}</span> <span className="text-muted-foreground">{value.hint}</span></span>
        <button type="button" aria-label="Clear" onClick={() => onChange(null)}><X className="size-4 text-muted-foreground" /></button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
      <Input className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder ?? 'Type a name or number'} aria-label={placeholder ?? 'Find a person'} />
      {results.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-border bg-card shadow-lg">
          {results.map((r) => (
            <li key={`${r.kind}-${r.id}`}>
              <button type="button" className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => { onChange(r); setQ(''); setResults([]); }}>
                <span className="font-medium">{r.label}{kinds.length > 1 && <span className="ml-2 text-xs font-normal text-muted-foreground">{r.kind === 'STAFF' ? 'Staff' : 'Student'}</span>}</span>
                <span className="text-xs text-muted-foreground">{r.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
