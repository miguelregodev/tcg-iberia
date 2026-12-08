'use client';

import { useEffect, useState, type FormEvent } from 'react';
import dynamicImport from 'next/dynamic';
import { AdminNav } from '@/components/AdminNav';
import { Modal, btnPrimary, btnSecondary, inputClass } from '@/components/b2b-orders/B2bOrderUi';
import { RevenueTable } from '@/components/revenue/RevenueTable';
import { RevenueDayOrders } from '@/components/revenue/RevenueDayOrders';
import { lastSevenRevenueDays, parseRevenueRange } from '@/lib/revenue/calendar';
import { formatRevenueDate, revenueKey, revenueLabel } from '@/lib/revenue/presentation';
import type { RevenueDateRange, RevenueDayDetail, RevenueReport, RevenueScope } from '@/types';

const RevenueChart = dynamicImport(
  () => import('@/components/revenue/RevenueChart').then((module) => module.RevenueChart),
  { ssr: false, loading: () => <p role="status" className="p-6 text-text-secondary">Cargando gráfico...</p> },
);

async function fetchReport<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) {
    const body: { error?: string } = await response.json();
    throw new Error(body.error ?? 'No se pudieron cargar los datos.');
  }
  return response.json() as Promise<T>;
}

interface RevenueManagerProps {
  initialRange: RevenueDateRange;
}

export function RevenueManager({ initialRange }: RevenueManagerProps) {
  const [range, setRange] = useState(initialRange);
  const [draft, setDraft] = useState(range);
  const [separate, setSeparate] = useState(true);
  const [report, setReport] = useState<RevenueReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<{ date: string; channel: RevenueScope; page: number } | null>(null);
  const [detail, setDetail] = useState<RevenueDayDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailReload, setDetailReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setReport(null);
    const params = new URLSearchParams({ start: range.start, end: range.end });
    fetchReport<RevenueReport>(`/api/admin/revenue?${params}`, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setReport(data); })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Error al cargar los ingresos.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [range.start, range.end, reload]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    setDetail(null);
    const params = new URLSearchParams({
      date: selected.date, channel: selected.channel, page: String(selected.page),
    });
    fetchReport<RevenueDayDetail>(`/api/admin/revenue/day?${params}`, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setDetail(data); })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setDetailError(cause instanceof Error ? cause.message : 'Error al cargar los pedidos.');
      })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [selected, detailReload]);

  const applyRange = (event: FormEvent) => {
    event.preventDefault();
    try {
      const next = parseRevenueRange(draft.start, draft.end);
      setRange(next);
      setFilterError(null);
      setSelected(null);
      setReload((value) => value + 1);
    } catch (cause) {
      setFilterError(cause instanceof Error ? cause.message : 'El rango de fechas no es válido.');
    }
  };

  const channels: RevenueScope[] = separate ? ['B2C', 'B2B'] : ['COMBINED'];
  return (
    <div className="min-h-screen bg-dark-bg">
      <AdminNav />
      <main className="container-custom px-4 py-8">
        <h1 className="text-2xl font-bold text-text-primary">Revenue &amp; Invoicing</h1>
        <p className="mt-1 text-sm text-text-secondary">Ingresos y facturación · Pedidos con estado de pago PAID · Europe/Madrid</p>
        <div className="my-6 rounded-2xl border border-dark-border bg-dark-surface p-5">
          <label className="mb-5 flex items-center gap-3 text-sm font-medium text-text-primary">
            <input
              type="checkbox" checked={separate}
              onChange={(event) => { setSeparate(event.target.checked); setSelected(null); }}
              className="h-4 w-4 accent-yellow-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-premium-gold"
            />
            Show B2C and B2B separately
          </label>
          <form onSubmit={applyRange} className="flex flex-wrap items-end gap-4">
            <div>
              <label htmlFor="revenue-start" className="mb-1 block text-sm text-text-secondary">Fecha inicial</label>
              <input id="revenue-start" type="date" required value={draft.start} className={inputClass}
                onChange={(event) => setDraft((value) => ({ ...value, start: event.target.value }))} />
            </div>
            <div>
              <label htmlFor="revenue-end" className="mb-1 block text-sm text-text-secondary">Fecha final</label>
              <input id="revenue-end" type="date" required value={draft.end} className={inputClass}
                onChange={(event) => setDraft((value) => ({ ...value, end: event.target.value }))} />
            </div>
            <button type="submit" className={btnPrimary}>Aplicar rango</button>
            <button type="button" className={btnSecondary} onClick={() => {
              const next = lastSevenRevenueDays();
              setDraft(next);
              setRange(next);
              setSelected(null);
              setFilterError(null);
              setReload((value) => value + 1);
            }}>Últimos 7 días</button>
          </form>
          {filterError ? <p role="alert" className="mt-3 text-sm text-danger">{filterError}</p> : null}
          <p className="mt-4 text-sm text-text-secondary">
            Periodo aplicado: {formatRevenueDate(range.start)} – {formatRevenueDate(range.end)} (ambos incluidos).
          </p>
        </div>
        <p className="mb-6 text-sm text-text-secondary">
          Ingresos brutos del pedido, incluidos impuestos y portes facturados, sin descontar costes.
          Los pedidos devueltos se excluyen siempre, aunque su pago siga como PAID.
          Los pedidos cancelados que sigan con pago PAID se incluyen hasta que cambie su estado de pago.
          No se deducen reembolsos parciales ni facturas rectificativas.
        </p>
        <div aria-busy={loading}>
          {loading ? <p role="status" className="py-8 text-text-secondary">Cargando ingresos...</p> : null}
          {error ? <div role="alert" className="mb-6 text-danger">
            <p>{error}</p>
            <button type="button" className={`${btnSecondary} mt-3`} onClick={() => setReload((value) => value + 1)}>Reintentar</button>
          </div> : null}
          {report ? <>
            {report.totals.combined.estimatedDateOrderCount > 0 ? (
              <p role="status" className="mb-6 rounded-lg border border-warning p-4 text-sm text-warning">
                {report.totals.combined.estimatedDateOrderCount} pedidos sin fecha de confirmación de pago.
                Se atribuyen a su fecha de creación; consulta el detalle para identificarlos.
              </p>
            ) : null}
            {report.totals.combined.orderCount === 0 ? (
              <p role="status" className="mb-6 text-text-secondary">No hay pedidos pagados en este periodo. Los gráficos muestran todos los días con ingresos de cero.</p>
            ) : null}
            <div className={`grid gap-6 ${separate ? 'xl:grid-cols-2' : ''}`}>
              {channels.map((channel) => (
                <RevenueChart key={channel} days={report.days} channel={channel} total={report.totals[revenueKey(channel)]} />
              ))}
            </div>
            <div className="mt-6 space-y-6">
              {channels.map((channel) => (
                <RevenueTable key={channel} days={report.days} channel={channel} totals={report.totals}
                  onOpenDay={(date, scope) => setSelected({ date, channel: scope, page: 1 })} />
              ))}
            </div>
          </> : null}
        </div>
        {selected ? (
          <Modal title={`Ingresos del ${formatRevenueDate(selected.date)} · ${revenueLabel(selected.channel)}`}
            onClose={() => setSelected(null)} wide>
            <div aria-busy={detailLoading}>
              {detailLoading ? <p role="status" className="text-text-secondary">Cargando pedidos...</p> : null}
              {detailError ? <div role="alert" className="text-danger">
                <p>{detailError}</p>
                <button type="button" className={`${btnSecondary} mt-3`} onClick={() => setDetailReload((value) => value + 1)}>Reintentar</button>
              </div> : null}
              {detail ? <RevenueDayOrders detail={detail} onPage={(page) => setSelected({ ...selected, page })} /> : null}
            </div>
          </Modal>
        ) : null}
      </main>
    </div>
  );
}
