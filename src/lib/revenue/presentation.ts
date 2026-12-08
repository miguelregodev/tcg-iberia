import type { RevenueScope } from '@/types';
import { REVENUE_TIME_ZONE } from '@/lib/revenue/calendar';

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const date = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: REVENUE_TIME_ZONE,
});
const dateTime = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZone: REVENUE_TIME_ZONE,
});

export function formatRevenue(cents: number): string {
  return eur.format(cents / 100);
}

export function formatRevenueDate(value: string): string {
  return date.format(new Date(`${value}T12:00:00Z`));
}

export function formatRevenueDateTime(value: string): string {
  return dateTime.format(new Date(value));
}

export function revenueKey(scope: RevenueScope): 'b2c' | 'b2b' | 'combined' {
  return scope === 'B2C' ? 'b2c' : scope === 'B2B' ? 'b2b' : 'combined';
}

export function revenueLabel(scope: RevenueScope): string {
  return scope === 'COMBINED' ? 'Combinado' : scope;
}
