'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Tabs } from '@/components/fees/shared';
import { RouteFees } from '@/components/fees/transport-fees';
import { AddRoute, MyBusCards, RouteList, Riders, Seats, TransportOverview, Vehicles } from '@/components/management/transport';
import { can, useSession } from '@/components/shell/session';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/feedback';

type Tab = 'overview' | 'routes' | 'seats' | 'vehicles' | 'fees';

export default function TransportPage() {
  const me = useSession();
  const office = can(me, 'transport:read', 'ALL');
  const manage = can(me, 'transport:manage', 'ALL');
  const [tab, setTab] = useState<Tab>('overview');
  const [adding, setAdding] = useState(false);
  const [version, setVersion] = useState(0);
  if (me.user.userType !== 'STAFF') {
    return <div className="space-y-6"><PageHeader title="School bus" description="Route, stop, timings and who to call" /><MyBusCards /></div>;
  }
  if (!office) {
    return (
      <div className="space-y-6">
        <PageHeader title="School transport" description="Students in your classes who take the school bus" />
        <Card><CardContent className="overflow-x-auto pt-6"><Riders manage={false} /></CardContent></Card>
      </div>
    );
  }
  const tabs: { id: Tab; label: string }[] = [{ id: 'overview', label: 'Overview' }, { id: 'routes', label: 'Routes' }, ...(manage ? [{ id: 'seats' as Tab, label: 'Seats' }] : []), { id: 'vehicles', label: 'Vehicles' }, { id: 'fees', label: 'Fees' }];
  return (
    <div className="space-y-6">
      <PageHeader title="Transport" description="Routes, stops, vehicles and students' seats for this year" />
      <Tabs value={tab} tabs={tabs} onChange={setTab} />
      {tab === 'overview' && <TransportOverview />}
      {tab === 'routes' && (
        <div className="space-y-4">
          {manage && !adding && <Button onClick={() => setAdding(true)}><Plus className="size-4" />New route</Button>}
          {adding && <AddRoute onDone={() => { setAdding(false); setVersion(version + 1); }} />}
          <RouteList key={version} />
        </div>
      )}
      {tab === 'seats' && <Seats />}
      {tab === 'vehicles' && <Vehicles />}
      {tab === 'fees' && <RouteFees canManage={manage} />}
    </div>
  );
}
