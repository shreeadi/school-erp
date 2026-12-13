'use client';

import { useEffect, useState } from 'react';
import { Tabs } from '@/components/fees/shared';
import { AttendanceReport, LeaveApprovals, LeaveTypes, MyAttendance, MyLeave, StaffRoll } from '@/components/management/hr';
import { can, useSession } from '@/components/shell/session';
import { Empty, PageHeader } from '@/components/ui/feedback';

type Tab = 'mine' | 'my-attendance' | 'approvals' | 'roll' | 'report' | 'types';

export default function HrPage() {
  const me = useSession();
  const office = can(me, 'hr.leave:approve', 'ALL');
  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: 'approvals', label: 'Leave approvals', show: office },
    { id: 'roll', label: 'Staff attendance', show: can(me, 'hr.attendance:read', 'ALL') },
    { id: 'report', label: 'Monthly report', show: can(me, 'hr.attendance:read', 'ALL') },
    { id: 'types', label: 'Leave types', show: office },
    { id: 'mine', label: 'My leave', show: can(me, 'hr.leave:apply') && Boolean(me.staffId) },
    { id: 'my-attendance', label: 'My attendance', show: can(me, 'hr.attendance:read') && Boolean(me.staffId) },
  ];
  const visible = tabs.filter((t) => t.show);
  const [tab, setTab] = useState<Tab | undefined>(visible[0]?.id);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (t && visible.some((x) => x.id === t)) setTab(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = (t: Tab) => { setTab(t); window.history.replaceState(null, '', `/hr?tab=${t}`); };
  if (!visible.length) return <div className="space-y-6"><PageHeader title="Staff leave" /><Empty>This page is for staff.</Empty></div>;
  return (
    <div className="space-y-6">
      <PageHeader title={office ? 'HR: leave and attendance' : 'My leave and attendance'} description={office ? 'Staff leave applications, allowances and daily staff attendance' : 'Apply for leave, see your allowance and your attendance'} />
      {visible.length > 1 && <Tabs value={tab!} tabs={visible} onChange={choose} />}
      {tab === 'mine' && <MyLeave />}
      {tab === 'my-attendance' && <MyAttendance />}
      {tab === 'approvals' && <LeaveApprovals />}
      {tab === 'roll' && <StaffRoll canMark={can(me, 'hr.attendance:mark', 'ALL')} />}
      {tab === 'report' && <AttendanceReport />}
      {tab === 'types' && <LeaveTypes />}
    </div>
  );
}
