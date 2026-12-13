'use client';

import { AdmissionsDesk } from '@/components/management/admissions';
import { can, useSession } from '@/components/shell/session';
import { Empty, PageHeader } from '@/components/ui/feedback';

export default function AdmissionsPage() {
  const me = useSession();
  if (!can(me, 'admissions:read', 'ALL')) return <div className="space-y-6"><PageHeader title="Admissions" /><Empty>Admissions are handled by the school office.</Empty></div>;
  return (
    <div className="space-y-6">
      <PageHeader title="Admissions" description="Enquiries and applications, from first contact to an admitted student" />
      <AdmissionsDesk schoolCode={me.school.code} />
    </div>
  );
}
