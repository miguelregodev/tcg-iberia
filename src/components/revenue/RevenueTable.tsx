'use client';

import type { RevenueDailyRow, RevenueScope, RevenueTotal } from '@/types';
import { formatRevenue, formatRevenueDate, revenueKey, revenueLabel } from '@/lib/revenue/presentation';
import { btnSecondary } from '@/components/b2b-orders/B2bOrderUi';

interface RevenueTableProps {
  days: RevenueDailyRow[];
  channel: RevenueScope;
  totals: Omit<RevenueDailyRow, 'date'>;
  onOpenDay: (date: string, channel: RevenueScope) => void;
}

const cell = 'px-4 py-3 text-right whitespace-nowrap';

function TotalCells({ total }: { total: RevenueTotal }) {
  return <><td className={cell}>{total.orderCount}</td><td className={cell}>{formatRevenue(total.revenueCents)}</td></>;
}

export function RevenueTable({ days, channel, totals, onOpenDay }: RevenueTableProps) {
  const combined = channel === 'COMBINED';
  const key = revenueKey(channel);
  const label = revenueLabel(channel);
  // Tables list only days with paid orders; charts keep every calendar day.
  const rows = days.filter((day) => day[key].orderCount > 0).slice().reverse();
  return (
    <section aria-label={`Ingresos diarios ${label}`} className="overflow-hidden rounded-2xl border border-dark-border bg-dark-surface">
      <h2 className={`p-5 text-lg font-semibold ${channel === 'B2B' ? 'text-sky-300' : 'text-premium-gold'}`}>
        Ingresos diarios {label}
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-text-primary">
          <caption className="sr-only">Ingresos diarios {label}, del más reciente al más antiguo</caption>
          <thead className="bg-dark-bg text-xs text-text-secondary">
            <tr>
              <th scope="col" className="px-4 py-3 text-left">Fecha</th>
              {combined ? <>
                <th scope="col" className={cell}>Pedidos B2C</th>
                <th scope="col" className={cell}>Ingresos B2C</th>
                <th scope="col" className={cell}>Pedidos B2B</th>
                <th scope="col" className={cell}>Ingresos B2B</th>
              </> : null}
              <th scope="col" className={cell}>{combined ? 'Total pedidos' : 'Pedidos'}</th>
              <th scope="col" className={cell}>{combined ? 'Total ingresos' : 'Ingresos'}</th>
              <th scope="col" className={cell}>Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-border">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={combined ? 8 : 4} className="px-4 py-6 text-center text-text-secondary">
                  No hay pedidos pagados{combined ? '' : ` ${label}`} en este periodo.
                </td>
              </tr>
            ) : null}
            {rows.map((day) => (
              <tr key={day.date}>
                <th scope="row" className="px-4 py-3 text-left font-normal whitespace-nowrap">{formatRevenueDate(day.date)}</th>
                {combined ? <><TotalCells total={day.b2c} /><TotalCells total={day.b2b} /></> : null}
                <TotalCells total={day[key]} />
                <td className={cell}>
                  <button type="button" className={btnSecondary} onClick={() => onOpenDay(day.date, channel)}>
                    Ver pedidos<span className="sr-only">: {formatRevenueDate(day.date)}, {label}</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-dark-borderStrong font-bold">
            <tr>
              <th scope="row" className="px-4 py-3 text-left">TOTAL</th>
              {combined ? <><TotalCells total={totals.b2c} /><TotalCells total={totals.b2b} /></> : null}
              <TotalCells total={totals[key]} />
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
