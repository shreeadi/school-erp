'use client';

import { useEffect, useState } from 'react';
import { FeeInvoices } from '@/components/fees/fee-invoices';
import { FeeOverview } from '@/components/fees/fee-overview';
import { FeePayments } from '@/components/fees/fee-payments';
import { FeeSetup } from '@/components/fees/fee-setup';
import { FamilyFees } from '@/components/fees/family-fees';
import { Tabs } from '@/components/fees/shared';
import { TransportFees } from '@/components/fees/transport-fees';
import { can, useSession } from '@/components/shell/session';
import { Empty, PageHeader } from '@/components/ui/feedback';

type Tab = 'overview' | 'invoices' | 'payments' | 'structures' | 'transport' | 'concessions';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'invoices', label: 'Invoices & collection' }, { id: 'payments', label: 'Payments register' },
  { id: 'structures', label: 'Fee structures' }, { id: 'transport', label: 'Transport fees' }, { id: 'concessions', label: 'Concessions' },
];

/** The school office's fee desk. */
function OfficeFees() {
  const me = useSession();
  const [tab, setTab] = useState<Tab>('overview');
  const [search, setSearch] = useState<string>();
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get('tab') as Tab | null;
    if (t && TABS.some((x) => x.id === t)) setTab(t);
    if (q.get('overdue')) setOverdue(true);
  }, []);
  const choose = (t: Tab) => { setTab(t); window.history.replaceState(null, '', `/fees?tab=${t}`); };
  return (
    <div className="space-y-6">
      <PageHeader title="Fees" description="Billing, collection and receipts for the current academic year" />
      <Tabs value={tab} tabs={TABS} onChange={choose} />
      {tab === 'overview' && <FeeOverview onOpenStudent={(s) => { setSearch(s); choose('invoices'); }} />}
      {tab === 'invoices' && <FeeInvoices key={`${search}-${overdue}`} initialSearch={search} initialOverdue={overdue} />}
      {tab === 'payments' && <FeePayments />}
      {tab === 'structures' && <FeeSetup section="structures" />}
      {tab === 'transport' && <TransportFees canManage={can(me, 'fees:manage', 'ALL')} routes={can(me, 'transport:manage', 'ALL') ? 'edit' : can(me, 'transport:read', 'ALL') ? 'view' : 'none'} />}
      {tab === 'concessions' && <FeeSetup section="concessions" />}
    </div>
  );
}

export default function FeesPage() {
  const me = useSession();
  if (me.user.userType !== 'STAFF') return <FamilyFees />;
  if (can(me, 'fees:read', 'ALL')) return <OfficeFees />;
  return <div className="space-y-6"><PageHeader title="Fees" /><Empty>Fees are handled by the school office.</Empty></div>;
}
