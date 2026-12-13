'use client';

import { useEffect, useState } from 'react';
import { useSession } from '@/components/shell/session';
import { Select } from '@/components/ui/input';
import { useApi } from '@/lib/api';
import { fullName } from '@/lib/utils';

export interface Child { id: string; firstName: string; lastName: string | null; admissionNumber: string; section: { id: string; label: string; rollNumber: number | null } | null; attendancePercent: number | null; pendingHomework: number }

const KEY = 'erp.selectedChild';

/**
 * The student a family page is about: the signed-in student, or the child a
 * parent picked (remembered between pages). Staff get null.
 */
export function useStudentFocus() {
  const me = useSession();
  const isParent = me.user.userType === 'GUARDIAN';
  const { data: children } = useApi<Child[]>(isParent ? '/portal/children' : null);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (!children?.length) return;
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(KEY) : null;
    setPicked(children.some((c) => c.id === saved) ? saved : children[0].id);
  }, [children]);
  const choose = (id: string) => { setPicked(id); window.localStorage.setItem(KEY, id); };
  const studentId = me.user.userType === 'STUDENT' ? me.studentId : isParent ? picked : null;
  const picker = isParent && children && children.length > 1 ? (
    <Select aria-label="Child" value={picked ?? ''} onChange={(e) => choose(e.target.value)} className="w-auto min-w-52">
      {children.map((c) => <option key={c.id} value={c.id}>{fullName(c)}{c.section ? ` · ${c.section.label}` : ''}</option>)}
    </Select>
  ) : null;
  return { studentId, children: children ?? [], picker, isParent, isStudent: me.user.userType === 'STUDENT', ready: !isParent || Boolean(picked) || children?.length === 0 };
}
