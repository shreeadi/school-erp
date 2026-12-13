'use client';

import { AlertTriangle, Bus, MapPin, Phone, Plus, Trash2, UserMinus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { StatTile } from '@/components/portal/bits';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Empty, ErrorNote, Loading } from '@/components/ui/feedback';
import { Field, Input, Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, useApi } from '@/lib/api';
import { formatPaise } from '@/lib/money';
import { cn, formatDate } from '@/lib/utils';
import { PersonPicker, type Picked } from './pickers';

interface Vehicle { id: string; registrationNumber: string; capacity: number; driverName: string | null; driverPhone: string | null; attendantName: string | null; attendantPhone: string | null; insuranceValidTill: string | null; fitnessValidTill: string | null; isActive: boolean }
interface Stop { id: string; name: string; sequence: number; pickupTime: string | null; dropTime: string | null; termFeePaise?: number | null; riders?: number }
interface Route { id: string; code: string; name: string; isActive: boolean; termFeePaise?: number; vehicle: Vehicle | null; stops: Stop[]; riders: number; seats: number }
interface Rider { id: string; route: { id: string; code: string; name: string }; stop: Stop; student: { id: string; name: string; admissionNumber: string; section: string | null }; guardian: { fullName: string; phone: string } | null }
interface Alert { vehicleId: string; registrationNumber: string; document: 'INSURANCE' | 'FITNESS'; validTill: string; expired: boolean }

function DocAlerts({ alerts }: { alerts: Alert[] }) {
  if (!alerts.length) return null;
  return (
    <Card className="border-amber-300 bg-amber-50/60">
      <CardContent className="space-y-1 p-4 text-sm">
        {alerts.map((a) => (
          <div key={`${a.vehicleId}-${a.document}`} className="flex items-center gap-2">
            <AlertTriangle className={cn('size-4', a.expired ? 'text-destructive' : 'text-amber-600')} />
            <span className="font-medium">{a.registrationNumber}</span>
            <span>{a.document === 'INSURANCE' ? 'insurance' : 'fitness certificate'} {a.expired ? 'expired on' : 'expires on'} {formatDate(a.validTill)}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function TransportOverview() {
  const { data, loading, error } = useApi<{ routes: number; vehicles: number; riders: number; seats: number; freeSeats: number; alerts: Alert[] }>('/transport/summary');
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error.message} />;
  if (!data) return null;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Students on buses" value={data.riders} />
        <StatTile label="Free seats" value={data.freeSeats} hint={`${data.seats} seats on ${data.routes} routes`} />
        <StatTile label="Vehicles in service" value={data.vehicles} />
        <StatTile label="Document alerts" value={data.alerts.length} tone={data.alerts.length ? 'danger' : 'success'} hint="Insurance or fitness within 30 days" />
      </div>
      <DocAlerts alerts={data.alerts} />
      <RouteList />
    </div>
  );
}

export function RouteList() {
  const routes = useApi<Route[]>('/transport/routes');
  const [open, setOpen] = useState<string | null>(null);
  if (routes.loading) return <Loading />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {routes.data?.map((r) => {
        const full = r.seats > 0 && r.riders >= r.seats;
        return (
          <Card key={r.id} className={cn(!r.isActive && 'opacity-60')}>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div><CardTitle className="text-base">{r.code} · {r.name}</CardTitle>
                  <CardDescription>{r.vehicle ? <>{r.vehicle.registrationNumber}{r.vehicle.driverName && <> · {r.vehicle.driverName}</>}</> : 'No vehicle'}{r.termFeePaise ? <> · {formatPaise(r.termFeePaise)} a term</> : null}</CardDescription></div>
                <Badge tone={full ? 'danger' : 'success'}>{r.riders} / {r.seats} seats</Badge>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className={cn('h-full rounded-full', full ? 'bg-destructive' : 'bg-primary')} style={{ width: `${r.seats ? Math.min(100, (r.riders / r.seats) * 100) : 0}%` }} /></div>
            </CardHeader>
            <CardContent>
              <ol className="relative space-y-2 border-l-2 border-indigo-200 pl-4">
                {r.stops.map((s) => (
                  <li key={s.id} className="text-sm">
                    <span className="absolute -left-[7px] mt-1.5 size-3 rounded-full border-2 border-white bg-indigo-400" />
                    <span className="font-medium">{s.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{s.pickupTime ?? '—'} / {s.dropTime ?? '—'}{s.riders ? ` · ${s.riders} student${s.riders === 1 ? '' : 's'}` : ''}{s.termFeePaise !== null && s.termFeePaise !== undefined ? ` · ${formatPaise(s.termFeePaise)} a term` : ''}</span>
                  </li>
                ))}
              </ol>
              <Button size="sm" variant="ghost" className="mt-3" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide students' : 'Show students'}</Button>
              {open === r.id && <Riders routeId={r.id} manage={false} />}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function Riders({ routeId, sectionId, manage, onChange }: { routeId?: string; sectionId?: string; manage: boolean; onChange?: () => void }) {
  const q = new URLSearchParams({ ...(routeId ? { routeId } : {}), ...(sectionId ? { sectionId } : {}) }).toString();
  const { data, loading, error, reload } = useApi<Rider[]>(`/transport/riders${q ? `?${q}` : ''}`);
  const remove = async (studentId: string) => { await api(`/transport/assignments/${studentId}`, { method: 'DELETE' }); reload(); onChange?.(); };
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error.message} />;
  if (!data?.length) return <Empty>No students on school transport here.</Empty>;
  return (
    <Table>
      <THead><Tr><Th>Student</Th><Th>Route and stop</Th><Th>Pickup / drop</Th><Th>Parent</Th>{manage && <Th />}</Tr></THead>
      <TBody>{data.map((r) => (
        <Tr key={r.id}>
          <Td><div className="font-medium">{r.student.name}</div><div className="text-xs text-muted-foreground">{r.student.admissionNumber}{r.student.section ? ` · ${r.student.section}` : ''}</div></Td>
          <Td>{r.route.code} · {r.stop.name}</Td>
          <Td className="tabular-nums">{r.stop.pickupTime ?? '—'} / {r.stop.dropTime ?? '—'}</Td>
          <Td>{r.guardian ? <><div>{r.guardian.fullName}</div><div className="text-xs text-muted-foreground">{r.guardian.phone}</div></> : '—'}</Td>
          {manage && <Td className="text-right"><Button size="sm" variant="ghost" onClick={() => remove(r.student.id)}><UserMinus className="size-4" />Remove</Button></Td>}
        </Tr>
      ))}</TBody>
    </Table>
  );
}

export function Seats() {
  const routes = useApi<Route[]>('/transport/routes');
  const [student, setStudent] = useState<Picked | null>(null);
  const [routeId, setRouteId] = useState('');
  const [stopId, setStopId] = useState('');
  const [msg, setMsg] = useState<string>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const active = routes.data?.filter((r) => r.isActive) ?? [];
  const route = active.find((r) => r.id === routeId);
  useEffect(() => { if (!routeId && active[0]) setRouteId(active[0].id); }, [active, routeId]);
  useEffect(() => { setStopId(route?.stops[0]?.id ?? ''); }, [route]);
  const assign = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined); setMsg(undefined);
    if (!student) { setError('Choose a student'); return; }
    try {
      const r = await api<Rider>('/transport/assignments', { method: 'POST', json: { studentId: student.id, routeId, stopId } });
      setMsg(`${r.student.name} rides ${r.route.code} from ${r.stop.name} (pickup ${r.stop.pickupTime ?? '—'})`); setStudent(null); routes.reload(); setVersion(version + 1);
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Give a student a seat</CardTitle><CardDescription>Choosing a new route or stop moves a student who already has a seat. A full bus refuses new students.</CardDescription></CardHeader>
        <CardContent>
          <form onSubmit={assign} className="grid gap-3 md:grid-cols-[1fr_14rem_14rem_auto] md:items-end">
            <Field label="Student"><PersonPicker value={student} onChange={setStudent} placeholder="Name or admission number" /></Field>
            <Field label="Route"><Select value={routeId} onChange={(e) => setRouteId(e.target.value)}>{active.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.riders}/{r.seats} seats</option>)}</Select></Field>
            <Field label="Stop"><Select value={stopId} onChange={(e) => setStopId(e.target.value)}>{route?.stops.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.pickupTime ?? '—'})</option>)}</Select></Field>
            <Button type="submit"><Bus className="size-4" />Give seat</Button>
          </form>
          {msg && <div className="mt-3 rounded-md bg-success/10 px-3 py-2 text-sm text-success">{msg}</div>}
          <div className="mt-3"><ErrorNote message={error} /></div>
        </CardContent>
      </Card>
      {route && <Card><CardHeader><CardTitle>Students on {route.code}</CardTitle></CardHeader><CardContent className="overflow-x-auto"><Riders key={`${route.id}-${version}`} routeId={route.id} manage onChange={routes.reload} /></CardContent></Card>}
    </div>
  );
}

export function Vehicles() {
  const { data, loading, error, reload } = useApi<(Vehicle & { routes: { code: string }[]; alerts: Alert[] })[]>('/transport/vehicles');
  const [f, setF] = useState({ registrationNumber: '', capacity: '40', driverName: '', driverPhone: '', insuranceValidTill: '', fitnessValidTill: '' });
  const [err, setErr] = useState<string>();
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(undefined);
    try {
      await api('/transport/vehicles', { method: 'POST', json: Object.fromEntries(Object.entries({ ...f, capacity: Number(f.capacity) }).filter(([, v]) => v !== '')) });
      setF({ registrationNumber: '', capacity: '40', driverName: '', driverPhone: '', insuranceValidTill: '', fitnessValidTill: '' }); reload();
    } catch (x) { setErr((x as Error).message); }
  };
  return (
    <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
      <Card><CardContent className="overflow-x-auto pt-6">
        {loading && <Loading />}<ErrorNote message={error?.message} />
        <Table>
          <THead><Tr><Th>Vehicle</Th><Th>Driver</Th><Th>Seats</Th><Th>Insurance</Th><Th>Fitness</Th></Tr></THead>
          <TBody>{data?.map((v) => {
            const bad = (doc: string) => v.alerts.find((a) => a.document === doc);
            return (
              <Tr key={v.id} className={cn(!v.isActive && 'opacity-50')}>
                <Td><div className="font-medium">{v.registrationNumber}</div><div className="text-xs text-muted-foreground">{v.routes.map((r) => r.code).join(', ') || 'No route'}</div></Td>
                <Td>{v.driverName ?? '—'}{v.driverPhone && <div className="flex items-center gap-1 text-xs text-muted-foreground"><Phone className="size-3" />{v.driverPhone}</div>}</Td>
                <Td className="tabular-nums">{v.capacity}</Td>
                {(['INSURANCE', 'FITNESS'] as const).map((doc) => {
                  const d = doc === 'INSURANCE' ? v.insuranceValidTill : v.fitnessValidTill;
                  const a = bad(doc);
                  return <Td key={doc} className={cn('whitespace-nowrap', a && (a.expired ? 'font-medium text-destructive' : 'text-amber-700'))}>{formatDate(d)}{a && <div className="text-xs">{a.expired ? 'Expired' : 'Renew soon'}</div>}</Td>;
                })}
              </Tr>
            );
          })}</TBody>
        </Table>
      </CardContent></Card>
      <Card>
        <CardHeader><CardTitle>Add a vehicle</CardTitle></CardHeader>
        <CardContent>
          <form onSubmit={add} className="space-y-3">
            <Field label="Registration number"><Input required value={f.registrationNumber} onChange={(e) => setF({ ...f, registrationNumber: e.target.value })} placeholder="KA01AB1234" /></Field>
            <Field label="Seats"><Input type="number" min={1} max={200} required value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
            <Field label="Driver"><Input value={f.driverName} onChange={(e) => setF({ ...f, driverName: e.target.value })} /></Field>
            <Field label="Driver's phone"><Input value={f.driverPhone} onChange={(e) => setF({ ...f, driverPhone: e.target.value })} placeholder="+91…" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Insurance till"><Input type="date" value={f.insuranceValidTill} onChange={(e) => setF({ ...f, insuranceValidTill: e.target.value })} /></Field>
              <Field label="Fitness till"><Input type="date" value={f.fitnessValidTill} onChange={(e) => setF({ ...f, fitnessValidTill: e.target.value })} /></Field>
            </div>
            <ErrorNote message={err} />
            <Button type="submit"><Plus className="size-4" />Add vehicle</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export function AddRoute({ onDone }: { onDone: () => void }) {
  const vehicles = useApi<Vehicle[]>('/transport/vehicles');
  const [f, setF] = useState({ code: '', name: '', vehicleId: '', fee: '' });
  const [stops, setStops] = useState<{ name: string; pickupTime: string; dropTime: string; fee: string }[]>([{ name: '', pickupTime: '07:15', dropTime: '15:30', fee: '' }]);
  const paise = (rupees: string) => (rupees.trim() === '' ? undefined : Math.round(Number(rupees) * 100));
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(undefined);
    try {
      await api('/transport/routes', { method: 'POST', json: { code: f.code, name: f.name, vehicleId: f.vehicleId || undefined, termFeePaise: paise(f.fee), stops: stops.filter((s) => s.name.trim()).map((s) => ({ name: s.name, pickupTime: s.pickupTime || undefined, dropTime: s.dropTime || undefined, termFeePaise: paise(s.fee) })) } });
      onDone();
    } catch (err) { setError((err as Error).message); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>New route</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="Code"><Input required maxLength={10} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="R5" /></Field>
            <Field label="Name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Route 5: Ring Road" /></Field>
            <Field label="Vehicle"><Select value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}><option value="">Choose later</option>{vehicles.data?.filter((v) => v.isActive).map((v) => <option key={v.id} value={v.id}>{v.registrationNumber} ({v.capacity} seats)</option>)}</Select></Field>
            <Field label="Fee per term (₹)" hint="Billed from Fees → Transport"><Input type="number" min={0} step="1" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} placeholder="6000" /></Field>
          </div>
          <div className="space-y-2">
            <div className="text-sm font-medium">Stops, in order <span className="font-normal text-muted-foreground">(a stop's own fee overrides the route fee)</span></div>
            {stops.map((s, i) => (
              <div key={i} className="grid grid-cols-[auto_1fr_7rem_7rem_7rem_auto] items-center gap-2">
                <MapPin className="size-4 text-indigo-400" />
                <Input aria-label={`Stop ${i + 1}`} value={s.name} onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder={`Stop ${i + 1}`} />
                <Input aria-label="Pickup" type="time" value={s.pickupTime} onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, pickupTime: e.target.value } : x)))} />
                <Input aria-label="Drop" type="time" value={s.dropTime} onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, dropTime: e.target.value } : x)))} />
                <Input aria-label="Stop fee" type="number" min={0} placeholder="Route fee" value={s.fee} onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, fee: e.target.value } : x)))} />
                <Button type="button" size="icon" variant="ghost" aria-label="Remove stop" onClick={() => setStops(stops.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => setStops([...stops, { name: '', pickupTime: '', dropTime: '', fee: '' }])}><Plus className="size-4" />Add stop</Button>
          </div>
          <ErrorNote message={error} />
          <div className="flex gap-2"><Button type="submit">Create route</Button><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

interface MyBus { studentId: string; name: string; transport: null | { stop: Stop; route: { code: string; name: string; vehicle: { registrationNumber: string; driverName: string | null; driverPhone: string | null; attendantName: string | null; attendantPhone: string | null } | null; stops: Stop[] } } }
export function MyBusCards() {
  const { data, loading, error } = useApi<MyBus[]>('/transport/my');
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error.message} />;
  if (!data?.length) return <Empty>No transport details.</Empty>;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {data.map((c) => (
        <Card key={c.studentId}>
          <CardHeader><CardTitle>{c.name}</CardTitle><CardDescription>{c.transport ? `${c.transport.route.code} · ${c.transport.route.name}` : 'Not using school transport this year'}</CardDescription></CardHeader>
          {c.transport && (
            <CardContent className="space-y-4">
              <div className="grid grid-cols-3 gap-3 rounded-lg bg-indigo-50 p-3 text-sm">
                <div><div className="text-xs text-muted-foreground">Stop</div><div className="font-medium">{c.transport.stop.name}</div></div>
                <div><div className="text-xs text-muted-foreground">Morning pickup</div><div className="text-lg font-semibold tabular-nums">{c.transport.stop.pickupTime ?? '—'}</div></div>
                <div><div className="text-xs text-muted-foreground">Afternoon drop</div><div className="text-lg font-semibold tabular-nums">{c.transport.stop.dropTime ?? '—'}</div></div>
              </div>
              {c.transport.route.vehicle && (
                <div className="space-y-1 text-sm">
                  <div className="flex items-center gap-2"><Bus className="size-4 text-indigo-500" />{c.transport.route.vehicle.registrationNumber}</div>
                  {c.transport.route.vehicle.driverName && <div className="flex items-center gap-2"><Phone className="size-4 text-indigo-500" />Driver {c.transport.route.vehicle.driverName}{c.transport.route.vehicle.driverPhone && <a className="text-primary underline" href={`tel:${c.transport.route.vehicle.driverPhone}`}>{c.transport.route.vehicle.driverPhone}</a>}</div>}
                  {c.transport.route.vehicle.attendantName && <div className="flex items-center gap-2"><Phone className="size-4 text-indigo-500" />Attendant {c.transport.route.vehicle.attendantName}{c.transport.route.vehicle.attendantPhone && <a className="text-primary underline" href={`tel:${c.transport.route.vehicle.attendantPhone}`}>{c.transport.route.vehicle.attendantPhone}</a>}</div>}
                </div>
              )}
              <ol className="flex flex-wrap gap-1 text-xs">{c.transport.route.stops.map((s) => (
                <li key={s.id} className={cn('rounded-full px-2 py-0.5', s.id === c.transport!.stop.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>{s.name}</li>
              ))}</ol>
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}
