'use client';

import {
  CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import type { RevenueDailyRow, RevenueScope, RevenueTotal } from '@/types';
import { formatRevenue, formatRevenueDate, revenueKey, revenueLabel } from '@/lib/revenue/presentation';

interface RevenueChartProps {
  days: RevenueDailyRow[];
  channel: RevenueScope;
  total: RevenueTotal;
}

export function RevenueChart({ days, channel, total }: RevenueChartProps) {
  const key = revenueKey(channel);
  const points = days.map((day) => ({ date: day.date, cents: day[key].revenueCents }));
  const label = revenueLabel(channel);
  return (
    <section aria-label={`Gráfico de ingresos ${label}`} className="rounded-2xl border border-dark-border bg-dark-surface p-4 sm:p-6">
      <h2 className={`text-lg font-semibold ${channel === 'B2B' ? 'text-sky-300' : 'text-premium-gold'}`}>
        Ingresos {label}
      </h2>
      <p className="mt-2 text-2xl font-bold text-text-primary">{formatRevenue(total.revenueCents)}</p>
      <p className="mb-4 text-sm text-text-secondary">{total.orderCount} pedidos pagados</p>
      <div className="h-72 w-full min-w-0 text-xs">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 10, right: 12, bottom: 10, left: 16 }} accessibilityLayer>
            <CartesianGrid stroke="#374151" strokeDasharray="3 3" />
            <XAxis dataKey="date" tickFormatter={formatRevenueDate} minTickGap={45} stroke="#b4bbc8" />
            <YAxis
              tickFormatter={(value: number) => formatRevenue(value)}
              width={100}
              domain={[0, 'auto']}
              stroke="#b4bbc8"
            />
            <Tooltip
              content={({ active, payload, label: pointDate }) => active && payload?.length ? (
                <div className="rounded-lg border border-dark-borderStrong bg-dark-bg p-3 text-text-primary shadow-xl">
                  <p>{formatRevenueDate(String(pointDate))}</p>
                  <p>{formatRevenue(Number(payload[0].value))}</p>
                </div>
              ) : null}
            />
            <Line
              type="linear"
              dataKey="cents"
              name={`Ingresos ${label}`}
              stroke={channel === 'B2B' ? '#7dd3fc' : '#d4af37'}
              strokeWidth={2}
              dot={points.length <= 31}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs text-text-muted">Días naturales · EUR · Europe/Madrid</p>
    </section>
  );
}
