'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AdminNav } from '@/components/AdminNav';
import { getProviderLabel, getTrackingUrl, type ShippingProvider } from '@/lib/shipping/tracking-urls';
import {
  isLocalDateInRange,
  isWithinSingleMonth,
  monthRangeOf,
  parseLocalDateRange,
  type LocalDateRange,
} from '@/lib/shipping/correos/date-range';

import type { DeliveryMilestoneType } from '@/lib/shipping/correos/delay-analysis';

interface ShipmentOrderReference {
  id: string;
  orderNumber: string;
}

interface ShipmentRow {
  orders: [ShipmentOrderReference, ...ShipmentOrderReference[]];
  createdAt: string;
  status: string;
  shippingProvider: ShippingProvider | null;
  trackingNumber: string;
  shippedAt: string | null;
}

interface ShipmentsResponse {
  shipments: ShipmentRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface CandidatesResponse {
  candidates: ShipmentRow[];
}

interface TimelineEvent {
  local: string | null;
  phase: string | null;
  summary: string | null;
  detail: string | null;
  isAdmission: boolean;
  isPreRegister: boolean;
  milestone: DeliveryMilestoneType | null;
}

type ClaimEligibility =
  | 'YES'
  | 'NO'
  | 'PENDING - NO DELIVERY EVENT'
  | 'PENDING - IN TRANSIT'
  | 'ERROR - MISSING ADMISSION'
  | 'ERROR - TRACKING API';

type ShipmentTracking =
  | {
      ok: true;
      associatedTrackingNumber: string | null;
      preRegisterLocal: string | null;
      admissionLocal: string | null;
      deliveredLocal: string | null;
      postalMailboxLocal: string | null;
      availableForPickupLocal: string | null;
      milestoneLocal: string | null;
      eligibility: ClaimEligibility;
      businessDaysElapsed: number | null;
      events: TimelineEvent[];
      checkedAt: string;
    }
  | { ok: false; error: string; checkedAt: string };

const CLAIM_BADGES: Record<ClaimEligibility, { label: string; className: string }> = {
  YES: { label: 'Reclamable', className: 'bg-danger-bg text-danger border-danger/30' },
  NO: { label: 'No reclamable', className: 'bg-success-bg text-success border-success/30' },
  'PENDING - NO DELIVERY EVENT': {
    label: 'Revisión manual',
    className: 'bg-warning-bg text-warning border-warning/30',
  },
  'PENDING - IN TRANSIT': {
    label: 'En plazo',
    className: 'bg-blue-950/40 text-blue-300 border-blue-800/40',
  },
  'ERROR - MISSING ADMISSION': {
    label: 'Sin admisión',
    className: 'bg-dark-surfaceHover text-text-secondary border-dark-borderStrong',
  },
  'ERROR - TRACKING API': {
    label: 'Error Correos',
    className: 'bg-danger-bg text-danger border-danger/30',
  },
};

const CLAIM_DESCRIPTIONS: Record<ClaimEligibility, string> = {
  YES: 'Entrega o intento de entrega tras más de 2 días hábiles desde la admisión',
  NO: 'Entrega o intento de entrega dentro de 2 días hábiles desde la admisión',
  'PENDING - NO DELIVERY EVENT': 'Más de 2 días hábiles desde la admisión sin entrega ni intento: revisar manualmente',
  'PENDING - IN TRANSIT': 'En tránsito, todavía dentro de 2 días hábiles desde la admisión',
  'ERROR - MISSING ADMISSION': 'Correos no muestra el evento de admisión',
  'ERROR - TRACKING API': 'No se pudo consultar el seguimiento en Correos',
};

const PAGE_SIZE_OPTIONS = [25, 50, 100];
/** Shipments re-queried per request during a full refresh (fits the route's time budget). */
const REFRESH_BATCH_SIZE = 25;

async function fetchTrackingBatch(
  trackingNumbers: string[],
  refresh: boolean,
  signal: AbortSignal
): Promise<Record<string, ShipmentTracking>> {
  const params = new URLSearchParams();
  for (const tn of trackingNumbers) params.append('tracking', tn);
  if (refresh) params.set('refresh', '1');
  const res = await fetch(`/api/admin/shipments/tracking?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { tracking: Record<string, ShipmentTracking> }).tracking;
}

function trackingErrorEntries(trackingNumbers: string[]): Record<string, ShipmentTracking> {
  const checkedAt = new Date().toISOString();
  return Object.fromEntries(
    trackingNumbers.map((tn) => [
      tn,
      { ok: false, error: 'No se pudo contactar con el servidor de seguimiento.', checkedAt } as ShipmentTracking,
    ])
  );
}

const orderDateFmt = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Europe/Madrid',
});

const BUTTON_CLASS =
  'px-3 py-2 text-sm border border-dark-border rounded-lg bg-dark-surface text-text-secondary hover:bg-dark-surfaceHover disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold';
const INPUT_CLASS =
  'border border-dark-border rounded-lg px-3 py-2 bg-dark-surface text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-premium-gold';

function currentMonthRange(): LocalDateRange {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
  return monthRangeOf(today);
}

/** Correos pre-registration date (`preRegisterLocal`) must fall within `range`. */
function matchesPreRegisterRange(tracking: ShipmentTracking | undefined, range: LocalDateRange): boolean {
  return !!tracking?.ok && isLocalDateInRange(tracking.preRegisterLocal, range);
}

function normalizeTracking(value: string): string {
  return value.trim().toUpperCase();
}

/**
 * Newest Correos pre-registration first. Rows without a known pre-registration
 * date (not Correos, still loading or failed) go last, keeping their relative order.
 */
function sortByPreRegisterDesc(rows: ShipmentRow[], tracking: Record<string, ShipmentTracking>): ShipmentRow[] {
  const keyOf = (row: ShipmentRow) => {
    const t = tracking[normalizeTracking(row.trackingNumber)];
    return t?.ok ? t.preRegisterLocal : null;
  };
  return [...rows].sort((a, b) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka === kb) return 0;
    if (!ka) return 1;
    if (!kb) return -1;
    // Local wall-clock strings (YYYY-MM-DDTHH:mm:ss) sort chronologically.
    return ka < kb ? 1 : -1;
  });
}

function isCorreos(row: ShipmentRow): boolean {
  return row.shippingProvider === 'CORREOS';
}

/** `YYYY-MM-DDTHH:mm:ss` (Spanish wall clock) to `DD/MM/YYYY HH:mm:ss`. */
function formatLocal(value: string | null): string | null {
  const m = value?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : null;
}

/** `YYYY-MM-DD` to `DD/MM/YYYY`. */
function formatDay(value: string): string {
  const [y, m, d] = value.split('-');
  return `${d}/${m}/${y}`;
}

const PHASE_BADGE_COLORS = new Map([
  ['PRE-ADMISIÓN', { background: 'bg-orange-300', badge: 'border-orange-300 text-slate-950', ring: 'ring-orange-300/30' }],
  ['EN CAMINO', { background: 'bg-yellow-300', badge: 'border-yellow-300 text-slate-950', ring: 'ring-yellow-300/30' }],
  ['EN ENTREGA', { background: 'bg-green-300', badge: 'border-green-300 text-slate-950', ring: 'ring-green-300/30' }],
  ['ENTREGADO', { background: 'bg-green-800', badge: 'border-green-700 text-white', ring: 'ring-green-800/30' }],
]);

function eventTone(event: TimelineEvent): { dot: string; label: string | null } {
  if (event.milestone === 'DELIVERED') return { dot: 'bg-success ring-success/30', label: 'Entregado' };
  if (event.milestone === 'DELIVERY_ATTEMPT') return { dot: 'bg-warning ring-warning/30', label: 'Intento de entrega' };
  if (event.milestone === 'POSTAL_MAILBOX') return { dot: 'bg-warning ring-warning/30', label: 'Apartado postal' };
  if (event.milestone === 'AVAILABLE_FOR_PICKUP') {
    return { dot: 'bg-warning ring-warning/30', label: 'A disposición del destinatario' };
  }
  if (event.isAdmission) return { dot: 'bg-blue-400 ring-blue-400/30', label: 'Admisión' };
  if (event.isPreRegister) return { dot: 'bg-dark-borderStrong ring-dark-border', label: 'Prerregistro' };
  return { dot: 'bg-dark-borderStrong ring-dark-border', label: null };
}

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      className={`h-5 w-5 ${spinning ? 'animate-spin' : ''}`}
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M15.312 11.424a5.5 5.5 0 01-9.201 2.466l-.312-.311h2.433a.75.75 0 000-1.5H3.989a.75.75 0 00-.75.75v4.242a.75.75 0 001.5 0v-2.43l.31.31a7 7 0 0011.712-3.138.75.75 0 00-1.449-.39zm1.23-3.723a.75.75 0 00.219-.53V2.929a.75.75 0 00-1.5 0V5.36l-.31-.31A7 7 0 003.239 8.188a.75.75 0 101.448.389A5.5 5.5 0 0113.89 6.11l.311.31h-2.432a.75.75 0 000 1.5h4.243a.75.75 0 00.53-.219z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function DateCell({
  row,
  tracking,
  loading,
  field,
}: {
  row: ShipmentRow;
  tracking: ShipmentTracking | undefined;
  loading: boolean;
  field: 'admissionLocal' | 'deliveredLocal';
}) {
  if (!isCorreos(row)) return <span className="text-text-muted">—</span>;
  if (!tracking) {
    return loading ? (
      <span className="inline-block h-4 w-32 animate-pulse rounded bg-dark-surfaceHover" aria-label="Cargando" />
    ) : (
      <span className="text-text-muted">—</span>
    );
  }
  if (!tracking.ok) return <span className="text-danger text-xs font-semibold">Error Correos</span>;
  const formatted = formatLocal(tracking[field]);
  return formatted ? (
    <span className="whitespace-nowrap font-mono text-text-primary">{formatted}</span>
  ) : field === 'deliveredLocal' && tracking.postalMailboxLocal ? (
    <span className="whitespace-nowrap font-mono text-text-primary">
      Apartado postal · {formatLocal(tracking.postalMailboxLocal)}
    </span>
  ) : field === 'deliveredLocal' && tracking.availableForPickupLocal ? (
    <span className="text-text-primary">
      A disposición del destinatario · <span className="whitespace-nowrap font-mono">{formatLocal(tracking.availableForPickupLocal)}</span>
    </span>
  ) : (
    <span className="text-text-muted">{field === 'deliveredLocal' ? 'Sin entregar' : '—'}</span>
  );
}

function ClaimCell({
  row,
  tracking,
  loading,
}: {
  row: ShipmentRow;
  tracking: ShipmentTracking | undefined;
  loading: boolean;
}) {
  if (!isCorreos(row)) return <span className="text-text-muted">—</span>;
  if (!tracking) {
    return loading ? (
      <span className="inline-block h-5 w-24 animate-pulse rounded-full bg-dark-surfaceHover" aria-label="Cargando" />
    ) : (
      <span className="text-text-muted">—</span>
    );
  }
  const eligibility: ClaimEligibility = tracking.ok ? tracking.eligibility : 'ERROR - TRACKING API';
  const badge = CLAIM_BADGES[eligibility];
  const days =
    tracking.ok && tracking.businessDaysElapsed !== null ? ` (${tracking.businessDaysElapsed} días hábiles)` : '';
  const description = `${CLAIM_DESCRIPTIONS[eligibility]}${days}`;
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold ${badge.className}`}
      title={description}
    >
      {badge.label}
      <span className="sr-only">: {description}</span>
    </span>
  );
}

function TrackingTimeline({
  row,
  tracking,
  loading,
}: {
  row: ShipmentRow;
  tracking: ShipmentTracking | undefined;
  loading: boolean;
}) {
  if (!isCorreos(row)) {
    const provider = row.shippingProvider ? getProviderLabel(row.shippingProvider) : 'este transportista';
    return (
      <p className="text-sm text-text-muted">
        El seguimiento detallado solo está disponible para envíos de Correos. Consulta el envío en la web de {provider}.
      </p>
    );
  }
  if (!tracking) {
    return <p className="text-sm text-text-muted">{loading ? 'Cargando seguimiento de Correos…' : 'Sin datos de seguimiento.'}</p>;
  }
  if (!tracking.ok) {
    return (
      <div role="alert" className="rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
        <p className="font-semibold">No se pudo consultar el seguimiento en Correos.</p>
        <p className="mt-1 text-xs opacity-80">{tracking.error}</p>
      </div>
    );
  }
  if (tracking.events.length === 0) {
    return <p className="text-sm text-text-muted">Correos no ha registrado eventos para este envío.</p>;
  }
  return (
    <div>
      <ol className="relative ml-2 border-l border-dark-border" aria-label={`Eventos de seguimiento de ${row.trackingNumber}`}>
        {tracking.events.map((event, index) => {
          const tone = eventTone(event);
          const phaseColors = event.phase ? PHASE_BADGE_COLORS.get(event.phase.normalize('NFC')) : undefined;
          return (
            <li key={`${event.local ?? 'nodate'}-${index}`} className="mb-5 ml-6 last:mb-0">
              <span
                className={`absolute -left-[7px] mt-1.5 h-3.5 w-3.5 rounded-full ring-4 ${
                  phaseColors ? `${phaseColors.background} ${phaseColors.ring}` : tone.dot
                }`}
                aria-hidden="true"
              />
              <div className="flex flex-wrap items-center gap-2">
                <time className="font-mono text-xs text-text-muted">{formatLocal(event.local) ?? 'Fecha desconocida'}</time>
                {event.phase && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      phaseColors ? `${phaseColors.background} ${phaseColors.badge}` : 'border-dark-borderStrong text-text-secondary'
                    }`}
                  >
                    {event.phase}
                  </span>
                )}
                {tone.label && (
                  <span className="rounded-full bg-dark-surfaceHover px-2 py-0.5 text-[10px] font-semibold uppercase text-premium-gold">
                    {tone.label}
                  </span>
                )}
              </div>
              {event.summary && <p className="mt-1 text-sm font-semibold text-text-primary">{event.summary}</p>}
              {event.detail && event.detail !== event.summary && (
                <p className="text-sm text-text-secondary">{event.detail}</p>
              )}
            </li>
          );
        })}
      </ol>
      <p className="mt-4 text-xs text-text-muted">
        Consultado en Correos: {orderDateFmt.format(new Date(tracking.checkedAt))}
      </p>
    </div>
  );
}

export default function AdminShipmentsPage() {
  const [data, setData] = useState<ShipmentsResponse | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0]);
  const [orderInput, setOrderInput] = useState('');
  const [trackingInput, setTrackingInput] = useState('');
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [filters, setFilters] = useState({ orderNumber: '', tracking: '', from: '', to: '' });
  const filtersRef = useRef(filters);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<CandidatesResponse | null>(null);
  const [resolveProgress, setResolveProgress] = useState<{ done: number; total: number } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [tracking, setTracking] = useState<Record<string, ShipmentTracking>>({});
  const trackingRef = useRef(tracking);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [refreshProgress, setRefreshProgress] = useState<{ done: number; total: number } | null>(null);
  const [exportScope, setExportScope] = useState<'all' | 'claimable'>('all');
  const [exportFrom, setExportFrom] = useState(() => currentMonthRange().from);
  const [exportTo, setExportTo] = useState(() => currentMonthRange().to);
  const [exportProgress, setExportProgress] = useState<{ done: number; total: number } | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  const [claimSending, setClaimSending] = useState<string | null>(null);
  const [claimNotice, setClaimNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => () => exportAbort.current?.abort(), []);
  const refreshAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    trackingRef.current = tracking;
  }, [tracking]);

  useEffect(() => () => refreshAbort.current?.abort(), []);

  // Dates only apply once both are set and ordered; until then the date filter is ignored.
  const dateInputRange = parseLocalDateRange(fromInput, toInput);
  const dateFilterError =
    (fromInput || toInput) && !dateInputRange
      ? fromInput && toInput
        ? 'La fecha "desde" debe ser anterior o igual a "hasta".'
        : 'Indica ambas fechas para filtrar por prerregistro.'
      : null;

  // Debounce filters so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      const range = parseLocalDateRange(fromInput, toInput);
      const next = {
        orderNumber: orderInput.trim(),
        tracking: trackingInput.trim(),
        from: range?.from ?? '',
        to: range?.to ?? '',
      };
      const prev = filtersRef.current;
      if (
        prev.orderNumber === next.orderNumber &&
        prev.tracking === next.tracking &&
        prev.from === next.from &&
        prev.to === next.to
      ) {
        return;
      }
      filtersRef.current = next;
      setFilters(next);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [orderInput, trackingInput, fromInput, toInput]);

  const dateRange = useMemo(
    () => (filters.from && filters.to ? { from: filters.from, to: filters.to } : null),
    [filters.from, filters.to]
  );

  // Without dates the server paginates. With dates it returns every candidate and the
  // pre-registration match (Correos data) plus pagination happen client-side.
  const serverPage = dateRange ? null : page;
  const serverPageSize = dateRange ? null : pageSize;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (filters.orderNumber) params.set('orderNumber', filters.orderNumber);
        if (filters.tracking) params.set('tracking', filters.tracking);
        if (dateRange) {
          params.set('from', dateRange.from);
          params.set('to', dateRange.to);
        } else {
          params.set('page', String(serverPage));
          params.set('pageSize', String(serverPageSize));
        }
        const res = await fetch(`/api/admin/shipments?${params.toString()}`, { signal: controller.signal });
        if (!res.ok) throw new Error('No se pudieron cargar los envíos.');
        if (dateRange) {
          setCandidates((await res.json()) as CandidatesResponse);
          setData(null);
        } else {
          setData((await res.json()) as ShipmentsResponse);
          setCandidates(null);
        }
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Error desconocido');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [serverPage, serverPageSize, filters, dateRange, refreshNonce]);

  const candidatesKey = useMemo(
    () => (candidates ? [...new Set(candidates.candidates.map((r) => normalizeTracking(r.trackingNumber)))].join(',') : ''),
    [candidates]
  );

  // Date mode: look up every candidate in Correos (batched, cached server-side) to
  // learn its pre-registration date. Already-loaded tracking is reused.
  useEffect(() => {
    const missing = candidatesKey ? candidatesKey.split(',').filter((tn) => !trackingRef.current[tn]) : [];
    if (missing.length === 0) {
      setResolveProgress(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      setResolveProgress({ done: 0, total: missing.length });
      for (let i = 0; i < missing.length; i += REFRESH_BATCH_SIZE) {
        const batch = missing.slice(i, i + REFRESH_BATCH_SIZE);
        let result: Record<string, ShipmentTracking>;
        try {
          result = await fetchTrackingBatch(batch, false, signal);
        } catch {
          if (signal.aborted) return;
          result = trackingErrorEntries(batch);
        }
        setTracking((prev) => ({ ...prev, ...result }));
        setResolveProgress({ done: Math.min(i + REFRESH_BATCH_SIZE, missing.length), total: missing.length });
      }
      if (!signal.aborted) setResolveProgress(null);
    })();
    return () => controller.abort();
  }, [candidatesKey]);

  const dateMatches = useMemo(() => {
    if (!candidates || !dateRange) return null;
    return candidates.candidates.filter((row) =>
      matchesPreRegisterRange(tracking[normalizeTracking(row.trackingNumber)], dateRange)
    );
  }, [candidates, dateRange, tracking]);

  const unresolvedCandidates = useMemo(() => {
    if (!candidates || resolveProgress) return 0;
    return candidates.candidates.filter((row) => tracking[normalizeTracking(row.trackingNumber)]?.ok === false).length;
  }, [candidates, resolveProgress, tracking]);

  const candidatesWithoutPreRegister = useMemo(() => {
    if (!candidates || resolveProgress) return 0;
    return candidates.candidates.filter((row) => {
      const t = tracking[normalizeTracking(row.trackingNumber)];
      return t?.ok === true && !t.preRegisterLocal;
    }).length;
  }, [candidates, resolveProgress, tracking]);

  const total = dateMatches ? dateMatches.length : (data?.total ?? 0);
  const totalPages = dateMatches ? Math.max(1, Math.ceil(dateMatches.length / pageSize)) : (data?.totalPages ?? 1);
  const currentPage = Math.min(page, totalPages);
  // Date mode sorts every match before paging. Otherwise the server pages by order date,
  // so only the loaded page can be re-ordered by pre-registration date.
  const sortedDateMatches = useMemo(
    () => (dateMatches ? sortByPreRegisterDesc(dateMatches, tracking) : null),
    [dateMatches, tracking]
  );
  const shipments = useMemo(
    () =>
      sortedDateMatches
        ? sortedDateMatches.slice((currentPage - 1) * pageSize, currentPage * pageSize)
        : sortByPreRegisterDesc(data?.shipments ?? [], tracking),
    [sortedDateMatches, data, currentPage, pageSize, tracking]
  );

  const correosTrackingKey = useMemo(() => {
    const unique = new Set<string>();
    for (const row of shipments) {
      if (isCorreos(row)) unique.add(normalizeTracking(row.trackingNumber));
    }
    return [...unique].join(',');
  }, [shipments]);

  // Tracking is loaded after the list so Correos latency never blocks the table.
  // Only shipments without data yet are requested; the refresh button re-queries everything.
  useEffect(() => {
    const missing = correosTrackingKey
      ? correosTrackingKey.split(',').filter((tn) => !trackingRef.current[tn])
      : [];
    if (missing.length === 0) {
      setTrackingLoading(false);
      return;
    }
    const controller = new AbortController();
    setTrackingLoading(true);
    fetchTrackingBatch(missing, false, controller.signal)
      .then((result) => setTracking((prev) => ({ ...prev, ...result })))
      .catch(() => {
        if (!controller.signal.aborted) {
          setTracking((prev) => ({ ...prev, ...trackingErrorEntries(missing) }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setTrackingLoading(false);
      });
    return () => controller.abort();
  }, [correosTrackingKey]);

  const exportInputRange = parseLocalDateRange(exportFrom, exportTo);
  const exportRange = exportInputRange && isWithinSingleMonth(exportInputRange) ? exportInputRange : null;
  const exportRangeError = exportRange
    ? null
    : !exportInputRange
      ? 'Indica un rango de fechas válido para exportar.'
      : 'El rango de exportación debe estar dentro de un mismo mes (del día 1 al último).';

  /**
   * Exports the Correos shipments pre-registered within the export range (max one
   * calendar month), ignoring list filters and pagination. Tracking already loaded is
   * reused; the rest is fetched in batches, then the server builds the .xlsx in memory.
   */
  const handleExport = async () => {
    if (exportAbort.current || !exportRange) return;
    const range = exportRange;
    const controller = new AbortController();
    exportAbort.current = controller;
    const { signal } = controller;
    setExportMessage(null);
    setError(null);
    setExportProgress({ done: 0, total: 0 });
    try {
      // The pre-registration date only exists in Correos: every Correos shipment is
      // checked and matched exactly against the range below.
      const listRes = await fetch('/api/admin/shipments/tracking-numbers', { signal });
      if (!listRes.ok) throw new Error('No se pudo obtener la lista de envíos.');
      const all = ((await listRes.json()) as { trackingNumbers: string[] }).trackingNumbers;

      const collected: Record<string, ShipmentTracking> = {};
      const missing: string[] = [];
      for (const tn of all) {
        const known = trackingRef.current[tn];
        if (known?.ok) collected[tn] = known;
        else missing.push(tn);
      }

      setExportProgress({ done: all.length - missing.length, total: all.length });
      for (let i = 0; i < missing.length; i += REFRESH_BATCH_SIZE) {
        const batch = missing.slice(i, i + REFRESH_BATCH_SIZE);
        let result: Record<string, ShipmentTracking>;
        try {
          result = await fetchTrackingBatch(batch, false, signal);
        } catch {
          if (signal.aborted) return;
          result = trackingErrorEntries(batch);
        }
        Object.assign(collected, result);
        setTracking((prev) => ({ ...prev, ...result }));
        setExportProgress({
          done: all.length - missing.length + Math.min(i + REFRESH_BATCH_SIZE, missing.length),
          total: all.length,
        });
      }

      const rows = all.map((tn) => {
        const t = collected[tn];
        return t?.ok
          ? {
              trackingNumber: tn,
              preRegisterLocal: t.preRegisterLocal,
              admissionLocal: t.admissionLocal,
              milestoneLocal: t.milestoneLocal,
              eligibility: t.eligibility,
            }
          : {
              trackingNumber: tn,
              preRegisterLocal: null,
              admissionLocal: null,
              milestoneLocal: null,
              eligibility: 'ERROR - TRACKING API' as const,
            };
      });

      const res = await fetch('/api/admin/shipments/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: exportScope, from: range.from, to: range.to, rows }),
        signal,
      });
      if (!res.ok) throw new Error('No se pudo generar el Excel.');

      const blob = await res.blob();
      const fileName =
        res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'envios-correos.xlsx';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      const failed = rows.filter((r) => r.eligibility === 'ERROR - TRACKING API').length;
      const withoutPreRegister = rows.filter(
        (r) => r.eligibility !== 'ERROR - TRACKING API' && !r.preRegisterLocal
      ).length;
      const inRange = rows.filter((r) => isLocalDateInRange(r.preRegisterLocal, range));
      const exported = exportScope === 'claimable' ? inRange.filter((r) => r.eligibility === 'YES').length : inRange.length;
      setExportMessage(
        `Exportados ${exported} envíos${exportScope === 'claimable' ? ' reclamables' : ''} prerregistrados entre ${formatDay(range.from)} y ${formatDay(range.to)}.` +
          (failed > 0 ? ` ${failed} no se pudieron consultar en Correos y no se han incluido.` : '') +
          (withoutPreRegister > 0
            ? ` ${withoutPreRegister} no tienen evento "Prerregistrado" y no se han incluido.`
            : '')
      );
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : 'Error al exportar.');
    } finally {
      exportAbort.current = null;
      if (!signal.aborted) setExportProgress(null);
    }
  };

  /**
   * Reloads the list and re-queries Correos for EVERY shipment (all orders, not
   * only this page), in sequential batches so Correos is not flooded. The current
   * page (and, with a date filter, its candidates) goes first; rows update as each
   * batch completes.
   */
  const handleRefresh = async () => {
    if (refreshAbort.current) return;
    const controller = new AbortController();
    refreshAbort.current = controller;
    const { signal } = controller;
    const pageFirst = [correosTrackingKey, candidatesKey].filter(Boolean).join(',').split(',').filter(Boolean);

    setRefreshNonce((n) => n + 1);
    setRefreshProgress({ done: 0, total: pageFirst.length });
    try {
      let all: string[] = [];
      try {
        const res = await fetch('/api/admin/shipments/tracking-numbers', { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        all = ((await res.json()) as { trackingNumbers: string[] }).trackingNumbers;
      } catch {
        if (signal.aborted) return;
        setError('No se pudo obtener la lista completa de envíos; solo se ha actualizado esta página.');
      }

      const queue = [...new Set([...pageFirst, ...all])];
      setRefreshProgress({ done: 0, total: queue.length });
      for (let i = 0; i < queue.length; i += REFRESH_BATCH_SIZE) {
        const batch = queue.slice(i, i + REFRESH_BATCH_SIZE);
        try {
          const result = await fetchTrackingBatch(batch, true, signal);
          setTracking((prev) => ({ ...prev, ...result }));
        } catch {
          if (signal.aborted) return;
          setTracking((prev) => ({ ...prev, ...trackingErrorEntries(batch) }));
        }
        setRefreshProgress({ done: Math.min(i + REFRESH_BATCH_SIZE, queue.length), total: queue.length });
      }
    } finally {
      refreshAbort.current = null;
      if (!signal.aborted) setRefreshProgress(null);
    }
  };

  /** Sends the delay claim email to Correos for one shipment and reports the result. */
  const handleClaim = async (trackingNumber: string) => {
    if (claimSending) return;
    const tn = normalizeTracking(trackingNumber);
    setClaimSending(tn);
    setClaimNotice(null);
    try {
      const res = await fetch('/api/admin/shipments/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackingNumber: tn }),
      });
      const body = (await res.json().catch(() => null)) as { sent?: boolean; error?: string } | null;
      if (!res.ok || !body?.sent) throw new Error(body?.error ?? `HTTP ${res.status}`);
      setClaimNotice({ type: 'success', message: `Reclamación enviada a Correos para el envío ${tn}.` });
    } catch (err) {
      setClaimNotice({
        type: 'error',
        message: `No se pudo enviar la reclamación del envío ${tn}. ${err instanceof Error ? err.message : ''}`.trim(),
      });
    } finally {
      setClaimSending(null);
    }
  };

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const rangeStart = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const rangeEnd = Math.min(currentPage * pageSize, total);
  const busy = loading || trackingLoading || refreshProgress !== null || resolveProgress !== null;
  const exporting = exportProgress !== null;

  return (
    <>
      <AdminNav />
      <main className="min-h-screen bg-dark-bg">
        <div className="container-custom section">
          <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-h2">Envíos</h1>
              <p className="mt-1 text-sm text-text-muted" aria-live="polite">
                {total === 0
                  ? resolveProgress
                    ? 'Buscando envíos'
                    : 'Sin envíos'
                  : `Mostrando ${rangeStart}-${rangeEnd} de ${total}`}
                {dateRange && ` prerregistrados entre ${formatDay(dateRange.from)} y ${formatDay(dateRange.to)}`}
                {refreshProgress
                  ? ` · Actualizando seguimiento de Correos: ${refreshProgress.done}/${refreshProgress.total}`
                  : resolveProgress
                    ? ` · Consultando fechas de prerregistro en Correos: ${resolveProgress.done}/${resolveProgress.total}`
                    : trackingLoading && ' · Consultando Correos…'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label htmlFor="shipmentOrderFilter" className="sr-only">
                Filtrar por pedido
              </label>
              <input
                id="shipmentOrderFilter"
                type="search"
                value={orderInput}
                onChange={(e) => setOrderInput(e.target.value)}
                placeholder="Nº de pedido…"
                className={`${INPUT_CLASS} w-48`}
              />
              <label htmlFor="shipmentTrackingFilter" className="sr-only">
                Filtrar por número de seguimiento
              </label>
              <input
                id="shipmentTrackingFilter"
                type="search"
                value={trackingInput}
                onChange={(e) => setTrackingInput(e.target.value)}
                placeholder="Nº de seguimiento…"
                className={`${INPUT_CLASS} w-56`}
              />
              <fieldset className="flex items-center gap-2">
                <legend className="sr-only">Filtrar por fecha de prerregistro en Correos</legend>
                <span className="font-medium text-text-secondary" aria-hidden="true">
                  Prerregistro:
                </span>
                <label htmlFor="shipmentFromFilter" className="sr-only">
                  Prerregistrado desde
                </label>
                <input
                  id="shipmentFromFilter"
                  type="date"
                  value={fromInput}
                  max={toInput || undefined}
                  onChange={(e) => setFromInput(e.target.value)}
                  className={INPUT_CLASS}
                  aria-invalid={!!dateFilterError}
                  aria-describedby={dateFilterError ? 'shipmentDateFilterError' : undefined}
                />
                <span className="text-text-muted" aria-hidden="true">
                  –
                </span>
                <label htmlFor="shipmentToFilter" className="sr-only">
                  Prerregistrado hasta
                </label>
                <input
                  id="shipmentToFilter"
                  type="date"
                  value={toInput}
                  min={fromInput || undefined}
                  onChange={(e) => setToInput(e.target.value)}
                  className={INPUT_CLASS}
                  aria-invalid={!!dateFilterError}
                  aria-describedby={dateFilterError ? 'shipmentDateFilterError' : undefined}
                />
                {(fromInput || toInput) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFromInput('');
                      setToInput('');
                    }}
                    className={BUTTON_CLASS}
                    aria-label="Quitar filtro de fechas"
                    title="Quitar filtro de fechas"
                  >
                    ✕
                  </button>
                )}
              </fieldset>
              <label htmlFor="shipmentPageSize" className="font-medium text-text-secondary">
                Por página:
              </label>
              <select
                id="shipmentPageSize"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className={INPUT_CLASS}
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={busy || exporting}
                className={`${BUTTON_CLASS} inline-flex items-center`}
                aria-label="Recargar envíos y seguimiento de Correos"
                title="Recargar envíos y seguimiento de Correos"
              >
                <RefreshIcon spinning={busy} />
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="mb-6 rounded-lg border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
              {error}
            </div>
          )}

          {claimNotice && (
            <div
              role={claimNotice.type === 'error' ? 'alert' : 'status'}
              className={`mb-6 flex items-start justify-between gap-4 rounded-lg border px-4 py-3 text-sm ${
                claimNotice.type === 'success'
                  ? 'border-success/30 bg-success-bg text-success'
                  : 'border-danger/30 bg-danger-bg text-danger'
              }`}
            >
              <p>{claimNotice.message}</p>
              <button
                type="button"
                onClick={() => setClaimNotice(null)}
                className="rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
                aria-label="Cerrar notificación"
              >
                ✕
              </button>
            </div>
          )}

          {dateFilterError && (
            <p id="shipmentDateFilterError" role="alert" className="mb-4 text-sm text-warning">
              {dateFilterError}
            </p>
          )}
          {dateRange && (unresolvedCandidates > 0 || candidatesWithoutPreRegister > 0) && (
            <div role="status" className="mb-4 rounded-lg border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
              {unresolvedCandidates > 0 &&
                `${unresolvedCandidates} envíos no se pudieron consultar en Correos y no se muestran porque se desconoce su fecha de prerregistro. Pulsa recargar para reintentar. `}
              {candidatesWithoutPreRegister > 0 &&
                `${candidatesWithoutPreRegister} envíos no tienen evento "Prerregistrado" en Correos y no se incluyen en el filtro por fechas.`}
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center justify-end gap-3 text-sm">
            <p className="mr-auto text-text-muted" aria-live="polite">
              {exportProgress
                ? `Preparando exportación: ${exportProgress.done}/${exportProgress.total} envíos consultados…`
                : exportMessage}
              <span id="shipmentExportRangeHint" className={`block text-xs ${exportRangeError ? 'text-warning' : ''}`}>
                {exportRangeError ?? 'Se exportan los envíos prerregistrados en Correos dentro del rango (máximo un mes natural).'}
              </span>
            </p>
            <label htmlFor="shipmentExportScope" className="font-medium text-text-secondary">
              Exportar:
            </label>
            <select
              id="shipmentExportScope"
              value={exportScope}
              onChange={(e) => setExportScope(e.target.value as 'all' | 'claimable')}
              disabled={exporting}
              className={INPUT_CLASS}
            >
              <option value="all">Todos</option>
              <option value="claimable">Solo reclamables</option>
            </select>
            <fieldset className="flex items-center gap-2">
              <legend className="sr-only">Rango de prerregistro a exportar (máximo un mes natural)</legend>
              <label htmlFor="shipmentExportFrom" className="sr-only">
                Exportar prerregistrados desde
              </label>
              <input
                id="shipmentExportFrom"
                type="date"
                required
                value={exportFrom}
                onChange={(e) => {
                  const value = e.target.value;
                  setExportFrom(value);
                  // Keep "to" inside the same month as "from".
                  if (parseLocalDateRange(value, value)) {
                    const month = monthRangeOf(value);
                    if (!exportTo || exportTo < value || exportTo > month.to) setExportTo(month.to);
                  }
                }}
                disabled={exporting}
                className={INPUT_CLASS}
                aria-invalid={!!exportRangeError}
                aria-describedby="shipmentExportRangeHint"
              />
              <span className="text-text-muted" aria-hidden="true">
                –
              </span>
              <label htmlFor="shipmentExportTo" className="sr-only">
                Exportar prerregistrados hasta
              </label>
              <input
                id="shipmentExportTo"
                type="date"
                required
                value={exportTo}
                min={exportFrom || undefined}
                max={parseLocalDateRange(exportFrom, exportFrom) ? monthRangeOf(exportFrom).to : undefined}
                onChange={(e) => setExportTo(e.target.value)}
                disabled={exporting}
                className={INPUT_CLASS}
                aria-invalid={!!exportRangeError}
                aria-describedby="shipmentExportRangeHint"
              />
            </fieldset>
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting || refreshProgress !== null || !exportRange}
              className={`${BUTTON_CLASS} inline-flex items-center gap-2 font-semibold text-text-primary`}
              title="Exporta a Excel los envíos de Correos prerregistrados en el rango (ignora filtros y paginación de la tabla)"
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden="true">
                <path d="M10.75 2.75a.75.75 0 00-1.5 0v8.614L6.295 8.235a.75.75 0 10-1.09 1.03l4.25 4.5a.75.75 0 001.09 0l4.25-4.5a.75.75 0 00-1.09-1.03l-2.955 3.129V2.75z" />
                <path d="M3.5 12.75a.75.75 0 00-1.5 0v2.5A2.75 2.75 0 004.75 18h10.5A2.75 2.75 0 0018 15.25v-2.5a.75.75 0 00-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5z" />
              </svg>
              {exporting ? 'Exportando…' : 'Exportar a Excel'}
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-dark-border bg-dark-surface">
            <table className="min-w-full text-sm">
              <thead className="bg-dark-bgSecondary text-xs uppercase tracking-wide text-text-muted">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold">Nº de seguimiento</th>
                  <th className="px-4 py-3 text-left font-semibold">Pedido</th>
                  <th className="px-4 py-3 text-left font-semibold">Fecha de admisión</th>
                  <th className="px-4 py-3 text-left font-semibold">Fecha de entrega</th>
                  <th className="px-4 py-3 text-left font-semibold">Reclamación</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dark-border">
                {(loading || resolveProgress) && shipments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-text-muted">
                      {resolveProgress ? 'Consultando fechas de prerregistro en Correos…' : 'Cargando...'}
                    </td>
                  </tr>
                ) : shipments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-text-muted">
                      {dateRange ? 'No hay envíos prerregistrados en esas fechas.' : 'No hay envíos.'}
                    </td>
                  </tr>
                ) : (
                  shipments.map((row) => {
                    const { trackingNumber, orders } = row;
                    const isOpen = expanded.has(trackingNumber);
                    const rowTracking = tracking[trackingNumber];
                    const associatedTrackingNumber = rowTracking?.ok ? rowTracking.associatedTrackingNumber : null;
                    const trackingUrl = row.shippingProvider
                      ? getTrackingUrl(row.shippingProvider, trackingNumber)
                      : null;
                    const detailsId = `shipment-details-${encodeURIComponent(trackingNumber)}`;
                    const [primaryOrder] = orders;
                    const extraOrderCount = orders.length - 1;
                    return (
                      <Fragment key={trackingNumber}>
                        <tr className="cursor-pointer hover:bg-dark-surfaceHover" onClick={() => toggleExpanded(trackingNumber)}>
                          <td className="px-4 py-3">
                            <div className="flex items-start gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleExpanded(trackingNumber);
                                }}
                                aria-expanded={isOpen}
                                aria-controls={detailsId}
                                aria-label={`${isOpen ? 'Ocultar' : 'Mostrar'} seguimiento del envío ${trackingNumber}`}
                                className="rounded text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
                              >
                                <span className={`inline-block transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden="true">
                                  ▶
                                </span>
                              </button>
                              <div>
                                {trackingUrl ? (
                                  <a
                                    href={trackingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="rounded font-mono text-premium-gold hover:text-premium-gold_dark focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
                                    aria-label={`Seguimiento ${trackingNumber} en la web del transportista (se abre en una pestaña nueva)`}
                                  >
                                    {trackingNumber}
                                  </a>
                                ) : (
                                  <span className="font-mono text-text-primary">{trackingNumber}</span>
                                )}
                                {associatedTrackingNumber && (
                                  <span
                                    role="img"
                                    aria-label={`Seguimiento del envío asociado: ${associatedTrackingNumber}`}
                                    title={`Seguimiento del envío asociado: ${associatedTrackingNumber}`}
                                    className="ml-1.5 inline-flex cursor-help align-middle text-text-secondary"
                                  >
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4" aria-hidden="true">
                                      <path strokeLinecap="round" d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m0 14-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0" />
                                    </svg>
                                  </span>
                                )}
                                {row.shippingProvider && (
                                  <div className="mt-0.5 text-xs text-text-muted">{getProviderLabel(row.shippingProvider)}</div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-start gap-1.5">
                              <Link
                                href={`/admin/orders/${primaryOrder.id}`}
                                onClick={(e) => e.stopPropagation()}
                                className="rounded font-mono font-semibold text-premium-gold underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
                                aria-label={`Ver detalle del pedido ${primaryOrder.orderNumber}`}
                              >
                                {primaryOrder.orderNumber}
                              </Link>
                              {extraOrderCount > 0 && (
                                <details onClick={(e) => e.stopPropagation()}>
                                  <summary
                                    title={orders.map(({ orderNumber }) => orderNumber).join('\n')}
                                    className="cursor-pointer list-none rounded-full border border-dark-borderStrong px-2 py-0.5 text-xs font-semibold text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
                                  >
                                    +{extraOrderCount} más
                                  </summary>
                                  <ul aria-label="Pedidos del envío" className="mt-1 space-y-0.5 font-mono text-xs text-text-primary">
                                    {orders.map(({ id, orderNumber }) => (
                                      <li key={id}>{orderNumber}</li>
                                    ))}
                                  </ul>
                                </details>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs text-text-muted">
                              {orderDateFmt.format(new Date(row.createdAt))}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <DateCell row={row} tracking={rowTracking} loading={trackingLoading} field="admissionLocal" />
                          </td>
                          <td className="px-4 py-3">
                            <DateCell row={row} tracking={rowTracking} loading={trackingLoading} field="deliveredLocal" />
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <ClaimCell row={row} tracking={rowTracking} loading={trackingLoading} />
                              {isCorreos(row) && rowTracking?.ok && rowTracking.eligibility === 'YES' && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleClaim(row.trackingNumber);
                                  }}
                                  disabled={
                                    claimSending !== null ||
                                    rowTracking.deliveredLocal !== null ||
                                    rowTracking.postalMailboxLocal != null ||
                                    rowTracking.availableForPickupLocal != null
                                  }
                                  title={
                                    rowTracking.deliveredLocal !== null
                                      ? 'El envío ya ha sido entregado'
                                      : rowTracking.postalMailboxLocal != null
                                        ? 'El envío está disponible en apartado postal'
                                        : rowTracking.availableForPickupLocal != null
                                          ? 'El envío está a disposición del destinatario'
                                          : undefined
                                  }
                                  className={`${BUTTON_CLASS} whitespace-nowrap py-1 text-xs font-semibold`}
                                  aria-label={`Reclamar envío ${row.trackingNumber} a Correos`}
                                >
                                  {claimSending === normalizeTracking(row.trackingNumber) ? 'Enviando…' : 'Reclamar'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr id={detailsId} className="bg-dark-bgSecondary">
                            <td colSpan={5} className="px-6 py-5">
                              <TrackingTimeline row={row} tracking={rowTracking} loading={trackingLoading} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <nav className="mt-6 flex flex-wrap items-center justify-between gap-4" aria-label="Paginación de envíos">
            <p className="text-sm text-text-secondary">
              Página {dateMatches ? currentPage : (data?.page ?? 1)} de {totalPages}
            </p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setPage(1)} disabled={currentPage <= 1 || loading} className={BUTTON_CLASS} aria-label="Primera página">
                «
              </button>
              <button type="button" onClick={() => setPage(Math.max(1, currentPage - 1))} disabled={currentPage <= 1 || loading} className={BUTTON_CLASS}>
                ‹ Anterior
              </button>
              <button
                type="button"
                onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage >= totalPages || loading}
                className={BUTTON_CLASS}
              >
                Siguiente ›
              </button>
              <button
                type="button"
                onClick={() => setPage(totalPages)}
                disabled={currentPage >= totalPages || loading}
                className={BUTTON_CLASS}
                aria-label="Última página"
              >
                »
              </button>
            </div>
          </nav>
        </div>
      </main>
    </>
  );
}
