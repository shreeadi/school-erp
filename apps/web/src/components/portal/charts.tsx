'use client';

import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const SERIES = '#3b5bdb'; // same validated hue as the enrollment chart
const GRID = '#e7e9ee';
const TICK = { fontSize: 12, fill: '#6b7280' };

function Tip({ label, value, suffix = '%' }: { label: string; value: number | null; suffix?: string }) {
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-md">
      <div className="font-medium">{label}</div>
      <div className="text-muted-foreground">{value === null ? 'No data' : `${value}${suffix}`}</div>
    </div>
  );
}

/** One series of percentages by category (e.g. subjects). */
export function PercentBars({ data, label, reference }: { data: { name: string; value: number | null }[]; label: string; reference?: number }) {
  return (
    <div className="h-64 w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -20 }} barCategoryGap="30%">
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="name" tickLine={false} axisLine={false} tick={TICK} interval={0} tickFormatter={(v: string) => (v.length > 10 ? `${v.slice(0, 9)}…` : v)} />
          <YAxis domain={[0, 100]} tickLine={false} axisLine={false} tick={TICK} />
          {reference !== undefined && <ReferenceLine y={reference} stroke="#9ca3af" strokeDasharray="4 4" />}
          <Tooltip cursor={{ fill: 'rgba(59,91,219,0.08)' }} content={({ active, payload }) => (active && payload?.length ? <Tip label={payload[0].payload.name} value={payload[0].payload.value} /> : null)} />
          <Bar dataKey="value" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={32} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** One series of percentages over time (exams, days). */
export function PercentLine({ data, label, reference }: { data: { name: string; value: number | null }[]; label: string; reference?: number }) {
  return (
    <div className="h-56 w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -20 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="name" tickLine={false} axisLine={false} tick={TICK} minTickGap={16} />
          <YAxis domain={[0, 100]} tickLine={false} axisLine={false} tick={TICK} />
          {reference !== undefined && <ReferenceLine y={reference} stroke="#9ca3af" strokeDasharray="4 4" />}
          <Tooltip cursor={{ stroke: '#9ca3af', strokeWidth: 1 }} content={({ active, payload }) => (active && payload?.length ? <Tip label={payload[0].payload.name} value={payload[0].payload.value} /> : null)} />
          <Line type="monotone" dataKey="value" stroke={SERIES} strokeWidth={2} dot={{ r: 4, fill: SERIES, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
