'use client';

import { useEffect, useState } from 'react';
import { Tabs } from '@/components/fees/shared';
import { MyPayslips, PayrollRuns, Salaries } from '@/components/payroll/payroll';
import { can, useSession } from '@/components/shell/session';
import { Empty, PageHeader } from '@/components/ui/feedback';

type Tab = 'runs' | 'salaries' | 'mine';

/** Phase 7: monthly payroll for the office, and every staff member's own payslips. */
export default function PayrollPage() {
  const me = useSession();
  const office = can(me, 'payroll:read', 'ALL');
  const manage = can(me, 'payroll:manage', 'ALL');
  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: 'runs', label: 'Monthly payroll', show: office },
    { id: 'salaries', label: 'Salaries', show: office },
    { id: 'mine', label: 'My payslips', show: Boolean(me.staffId) && can(me, 'payroll:read') },
  ];
  const visible = tabs.filter((t) => t.show);
  const [tab, setTab] = useState<Tab | undefined>(visible[0]?.id);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (t && visible.some((x) => x.id === t)) setTab(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = (t: Tab) => { setTab(t); window.history.replaceState(null, '', `/payroll?tab=${t}`); };
  if (!visible.length) return <div className="space-y-6"><PageHeader title="Payroll" /><Empty>Payroll is for school staff.</Empty></div>;
  return (
    <div className="space-y-6">
      <PageHeader
        title={office ? 'Payroll' : 'My payslips'}
        description={office ? 'Salaries, monthly payroll from staff attendance and leave, payslips and the bank transfer file' : 'Your monthly payslips: pay, loss of pay and deductions'}
      />
      {visible.length > 1 && <Tabs value={tab!} tabs={visible} onChange={choose} />}
      {tab === 'runs' && <PayrollRuns manage={manage} />}
      {tab === 'salaries' && <Salaries myStaffId={me.staffId} />}
      {tab === 'mine' && <MyPayslips />}
    </div>
  );
}
