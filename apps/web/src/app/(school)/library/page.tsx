'use client';

import { useState } from 'react';
import { Tabs } from '@/components/fees/shared';
import { Catalogue, Desk, LibrarySummary, MyBooks } from '@/components/management/library';
import { useStudentFocus } from '@/components/portal/child-picker';
import { can, useSession } from '@/components/shell/session';
import { PageHeader } from '@/components/ui/feedback';

type DeskTab = 'desk' | 'overview' | 'catalogue';

export default function LibraryPage() {
  const me = useSession();
  const focus = useStudentFocus();
  const desk = can(me, 'library:manage', 'ALL');
  const [tab, setTab] = useState<DeskTab>('desk');
  if (desk) {
    return (
      <div className="space-y-6">
        <PageHeader title="Library" description="Issue and return books, renewals, fines and the catalogue" />
        <Tabs value={tab} tabs={[{ id: 'desk', label: 'Issue & return' }, { id: 'overview', label: 'Overview' }, { id: 'catalogue', label: 'Catalogue' }]} onChange={setTab} />
        {tab === 'desk' && <Desk />}
        {tab === 'overview' && <LibrarySummary />}
        {tab === 'catalogue' && <Catalogue desk />}
      </div>
    );
  }
  const family = me.user.userType !== 'STAFF';
  return (
    <div className="space-y-6">
      <PageHeader title="Library" description={family ? 'Books borrowed, due dates and the school catalogue' : 'Your books and the school catalogue'} actions={focus.picker} />
      {(!family || focus.studentId) && <MyBooks studentId={family ? focus.studentId : undefined} />}
      <Catalogue desk={false} />
    </div>
  );
}
