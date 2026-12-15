'use client';

/**
 * Admin B2B order detail: full order data plus every management action.
 * Only actions that are valid for the current state are offered — the same
 * pure rules (`src/lib/b2b/order-status.ts`) are enforced again server-side.
 *
 * Final (fiscal) invoice actions are visually distinct (red, "Fiscal") from
 * preliminary documents (proforma / quotation).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  B2bAdminDocumentView,
  B2bAdminOrderDetail,
  B2bDocumentTypeValue,
  B2bFulfillmentStatusValue,
  B2bPaymentStatusValue,
  B2bProductVariant,
} from '@/types';
import { b2bLineKey, B2B_VARIANT_LABEL } from '@/lib/b2b/variants';
import { B2B_MAX_CUSTOM_NAME_LENGTH, B2B_MAX_CUSTOM_PRICE } from '@/lib/b2b/pricing';
import {
  B2B_DOCUMENT_TYPE_LABEL,
  FISCAL_DOCUMENT_TYPES,
  allowedFulfillmentTargets,
  allowedPaymentTargets,
  canCancel,
  canChangeFulfillment,
  canModifyOrder,
  getDocumentEligibility,
  isRectified,
  type B2bOrderState,
} from '@/lib/b2b/order-status';
import { getProviderLabel, type ShippingProvider } from '@/lib/shipping/tracking-urls';
import {
  Badge,
  DocumentStatusBadge,
  FulfillmentBadge,
  LifecycleBadge,
  Modal,
  PaymentBadge,
  Section,
  btnDanger,
  btnFiscal,
  btnPrimary,
  btnSecondary,
  carrierLabel,
  describeEvent,
  eurFmt,
  formatDate,
  formatDateTime,
  inputClass,
} from './B2bOrderUi';
import { B2bOrderLinesTable } from './B2bOrderLinesTable';
import { SearchableSelect, type SearchableOption } from './SearchableSelect';

type Notify = (type: 'success' | 'error', message: string) => void;

interface AdminB2bOrderDetailModalProps {
  orderId: string;
  notify: Notify;
  onClose: () => void;
  onChanged: () => void;
}

interface CatalogProduct {
  id: string;
  variant: B2bProductVariant;
  name: string;
  sku: string;
  language: string;
  unitPriceEur: number | null;
  stock: number;
}

interface EditLine {
  custom?: boolean;
  unitPriceEur?: string;
  productId: string;
  variant: B2bProductVariant;
  name: string;
  sku: string;
  quantity: string;
  discountPercent: string;
  preorder: boolean;
}

interface ResendResult {
  type: B2bDocumentTypeValue;
  number: string | null;
  issued: boolean;
  emailed: boolean;
  error?: string | null;
}

const CARRIERS: ShippingProvider[] = ['CORREOS', 'CORREOS_EXPRESS', 'MRW', 'SEUR', 'CTT_EXPRESS'];
const GENERATION_LOCK_MS = 3 * 60 * 1000;

const PAYMENT_ACTION_LABEL: Record<B2bPaymentStatusValue, string> = {
  PAID: 'Marcar como pagado',
  PENDING: 'Marcar pago como pendiente',
  REFUNDED: 'Registrar reembolso',
  CANCELLED: 'Anular pago',
};
const FULFILLMENT_ACTION_LABEL: Partial<Record<B2bFulfillmentStatusValue, string>> = {
  PROCESSING: 'Marcar en preparación',
  PENDING: 'Volver a "sin preparar"',
  SHIPPED: 'Marcar como enviado',
  DELIVERED: 'Marcar como entregado',
  RETURNED: 'Registrar devolución',
};

type Panel =
  | null
  | 'ship'
  | 'tracking'
  | 'paid'
  | 'cancel'
  | 'return'
  | 'reject'
  | 'accept-invoice'
  | 'edit'
  | 'invoice'
  | { rectify: string };

/** Mirrors normalizeManualDocumentNumber() in src/lib/b2b/order-numbers.ts (server re-validates). */
const INVOICE_NUMBER_RE = /^[A-Z0-9][A-Z0-9-]{2,49}$/;

function InvoiceNumberField({ id, value, onChange, label = 'Número de factura *' }: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const invalid = value !== '' && !INVOICE_NUMBER_RE.test(value.trim());
  return (
    <div className="max-w-sm">
      <label htmlFor={id} className="block text-xs text-text-secondary mb-1">{label}</label>
      <input
        id={id}
        type="text"
        autoComplete="off"
        maxLength={50}
        className={`${inputClass} font-mono uppercase`}
        placeholder="Ej. FAC-2026-000123"
        value={value}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        aria-invalid={invalid}
        aria-describedby={`${id}-help`}
      />
      <p id={`${id}-help`} className={`mt-1 text-xs ${invalid ? 'text-danger' : 'text-text-secondary'}`}>
        Número de tu contabilidad. Letras, números y guiones (3-50). Debe ser único.
      </p>
    </div>
  );
}

async function call(url: string, body?: unknown, method = 'POST') {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

const todayIso = () => new Date().toISOString().slice(0, 10);

export function AdminB2bOrderDetailModal({ orderId, notify, onClose, onChanged }: AdminB2bOrderDetailModalProps) {
  const [order, setOrder] = useState<B2bAdminOrderDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);

  const [carrier, setCarrier] = useState<ShippingProvider | ''>('');
  const [tracking, setTracking] = useState('');
  const [paidAt, setPaidAt] = useState(todayIso());
  const [paymentMethod, setPaymentMethod] = useState('Transferencia bancaria');
  const [paymentReference, setPaymentReference] = useState('');
  const [reason, setReason] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [customerNotes, setCustomerNotes] = useState('');
  const [emailOnGenerate, setEmailOnGenerate] = useState(false);
  const [notifyOnShip, setNotifyOnShip] = useState(true);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const invoiceNumberValid = INVOICE_NUMBER_RE.test(invoiceNumber.trim());
  const [editLines, setEditLines] = useState<EditLine[]>([]);
  const [editShipping, setEditShipping] = useState('');
  const [catalog, setCatalog] = useState<CatalogProduct[] | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const catalogOptions = useMemo<SearchableOption<CatalogProduct>[]>(
    () =>
      (catalog ?? [])
        .filter((p) => p.unitPriceEur !== null)
        .map((p) => ({ value: b2bLineKey(p.id, p.variant), label: `${p.name} - ${B2B_VARIANT_LABEL[p.variant]}`, keywords: `${p.sku} ${p.language}`, data: p })),
    [catalog]
  );
  const openPanel = (p: Panel) => {
    setInvoiceNumber('');
    setReason('');
    setPanel(p);
  };

  const applyOrder = useCallback((o: B2bAdminOrderDetail) => {
    setOrder(o);
    setInternalNotes(o.internalNotes ?? '');
    setCustomerNotes(o.notes ?? '');
  }, []);

  const load = useCallback(async () => {
    const r = await call(`/api/admin/b2b/orders/${orderId}`, undefined, 'GET');
    if (r.ok) {
      applyOrder(r.data.order);
      setLoadError(null);
    } else {
      setLoadError(r.data.error ?? 'No se pudo cargar el pedido.');
    }
  }, [orderId, applyOrder]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Run an action, report the outcome and refresh both the detail and the list. */
  const act = async (key: string, url: string, body: unknown, success: string, method = 'POST') => {
    setBusy(key);
    try {
      const r = await call(url, body, method);
      if (!r.ok && r.status !== 202) {
        notify('error', r.data.error ?? 'No se pudo completar la acción.');
        return false;
      }
      if (r.status === 202 || r.data.error) {
        notify('error', `${r.data.error ?? 'La generación del documento ha fallado.'} Puedes reintentarlo.`);
      } else {
        const extra = r.data.email && !r.data.email.sent ? ` Aviso: ${r.data.email.error}` : '';
        notify(r.data.email && !r.data.email.sent ? 'error' : 'success', `${success}${extra}`);
      }
      if (r.data.order && 'events' in r.data.order) applyOrder(r.data.order);
      else await load();
      onChanged();
      setPanel(null);
      setReason('');
      return true;
    } catch {
      notify('error', 'Error de red. Inténtalo de nuevo.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (!order) {
    return (
      <Modal title="Pedido B2B" onClose={onClose} wide>
        <p className="text-sm text-text-secondary" role={loadError ? 'alert' : undefined}>
          {loadError ?? 'Cargando…'}
        </p>
      </Modal>
    );
  }

  const base = `/api/admin/b2b/orders/${order.id}`;
  const state: B2bOrderState = {
    status: order.status,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
  };
  const docStates = order.documents.map((d) => ({
    id: d.id,
    type: d.type,
    status: d.status,
    correctsDocumentId: d.correctsDocumentId,
  }));
  const eligible = (t: B2bDocumentTypeValue) => getDocumentEligibility(state, docStates, t).ok;
  const activeInvoice = order.documents.find(
    (d) => d.type === 'INVOICE' && d.status === 'ISSUED' && !isRectified(d, docStates)
  );
  const paymentTargets = allowedPaymentTargets(state);
  const fulfillmentTargets = allowedFulfillmentTargets(state);
  const canEditTracking = order.fulfillmentStatus === 'SHIPPED' && canChangeFulfillment(state, 'SHIPPED').ok;
  const isBusy = busy !== null;
  const modifyCheck = canModifyOrder(state, docStates);
  const canResend = modifyCheck.ok && order.documents.some((d) => d.type === 'PROFORMA' || d.type === 'QUOTATION');
  const lastModifiedAt = order.events
    .filter((e) => e.type === 'ORDER_MODIFIED')
    .reduce<number | null>((max, e) => {
      const t = new Date(e.createdAt).getTime();
      return max === null || t > max ? t : max;
    }, null);
  const staleDocuments =
    lastModifiedAt === null
      ? []
      : order.documents.filter(
          (d) =>
            (d.type === 'PROFORMA' || d.type === 'QUOTATION') &&
            d.status === 'ISSUED' &&
            d.issuedAt !== null &&
            new Date(d.issuedAt).getTime() < lastModifiedAt
        );

  const alerts: string[] = [];
  if (staleDocuments.length > 0) {
    alerts.push(
      `El pedido se modificó después de emitir ${staleDocuments.map((d) => d.number).join(' y ')}. Reenvía la proforma y el presupuesto al cliente.`
    );
  }
  if ((order.status === 'CANCELLED' || order.status === 'REJECTED') && order.paymentStatus === 'PAID') {
    alerts.push('El pedido está cancelado pero el pago sigue cobrado: registra el reembolso cuando se realice.');
  }
  if (order.fulfillmentStatus === 'RETURNED' && order.paymentStatus === 'PAID') {
    alerts.push('Pedido devuelto con el pago cobrado: el reembolso no se registra automáticamente.');
  }
  if (
    activeInvoice &&
    (order.status === 'CANCELLED' || order.fulfillmentStatus === 'RETURNED' || order.paymentStatus === 'REFUNDED')
  ) {
    alerts.push(`La factura ${activeInvoice.number} sigue vigente: si procede, emite una factura rectificativa.`);
  }
  if (order.shippingEmailError) alerts.push(`Email de envío: ${order.shippingEmailError}`);
  order.documents
    .filter((d) => d.status === 'FAILED')
    .forEach((d) => alerts.push(`${B2B_DOCUMENT_TYPE_LABEL[d.type]} ${d.number}: ${d.lastError ?? 'error de generación'}`));

  const isRetryable = (d: B2bAdminDocumentView) =>
    d.status === 'FAILED' ||
    (d.status === 'GENERATING' &&
      (!d.lastAttemptAt || Date.now() - new Date(d.lastAttemptAt).getTime() > GENERATION_LOCK_MS));

  const openEdit = () => {
    setEditLines(
      order.items.map((i) => ({
        productId: i.custom ? crypto.randomUUID() : i.productId,
        custom: i.custom,
        unitPriceEur: String(i.unitPriceEur),
        variant: i.variant ?? 'SEALED',
        name: i.name,
        sku: i.sku ?? '',
        quantity: String(i.quantity),
        discountPercent: i.discountPercent ? String(i.discountPercent) : '',
        preorder: i.preorder === true,
      }))
    );
    setEditShipping(String(order.shippingCost));
    setPanel('edit');
    if (catalog === null && !catalogLoading) {
      setCatalogLoading(true);
      call(`/api/admin/b2b/products`, undefined, 'GET')
        .then((r) => {
          if (r.ok) setCatalog(r.data.products ?? []);
          else notify('error', 'No se pudo cargar el catálogo de productos.');
        })
        .finally(() => setCatalogLoading(false));
    }
  };

  const updateEditLine = (key: string, patch: Partial<EditLine>) =>
    setEditLines((prev) => prev.map((l) => (b2bLineKey(l.productId, l.variant) === key ? { ...l, ...patch } : l)));

  const addEditProduct = (p: CatalogProduct) =>
    setEditLines((prev) =>
      prev.some((l) => b2bLineKey(l.productId, l.variant) === b2bLineKey(p.id, p.variant))
        ? prev.map((l) =>
            b2bLineKey(l.productId, l.variant) === b2bLineKey(p.id, p.variant) ? { ...l, quantity: String(Math.min(999, (Number(l.quantity) || 0) + 1)) } : l
          )
        : [
            ...prev,
            { productId: p.id, variant: p.variant, name: p.name, sku: p.sku, quantity: '1', discountPercent: '', preorder: p.stock <= 0 },
          ]
    );

  const editQtyValid = (l: EditLine) => /^\d+$/.test(l.quantity) && Number(l.quantity) >= 1 && Number(l.quantity) <= 999;
  const addCustomEditItem = (name: string) => setEditLines((prev) => [...prev, {
    custom: true, productId: crypto.randomUUID(), variant: 'SEALED', name, sku: '',
    unitPriceEur: '', quantity: '1', discountPercent: '', preorder: false,
  }]);
  const editDiscountValid = (l: EditLine) =>
    l.discountPercent === '' || (Number.isFinite(Number(l.discountPercent)) && Number(l.discountPercent) >= 0 && Number(l.discountPercent) <= 100);
  const editShippingValue = editShipping.trim() === '' ? 0 : Number(editShipping);
  const editValid =
    editLines.length > 0 &&
    editLines.length <= 100 &&
    editLines.every((l) => editQtyValid(l) && editDiscountValid(l) &&
      (!l.custom || (l.name.trim().length > 0 && Number(l.unitPriceEur) > 0 && Number(l.unitPriceEur) <= B2B_MAX_CUSTOM_PRICE))) &&
    Number.isFinite(editShippingValue) &&
    editShippingValue >= 0;

  const saveEdit = () => {
    if (!editValid) return;
    if (
      !window.confirm(
        'Se guardarán los cambios y se recalculará el pedido. La proforma y el presupuesto actuales quedarán sustituidos hasta que los reenvíes. ¿Continuar?'
      )
    ) {
      return;
    }
    void act(
      'modify',
      `${base}/modify`,
      {
        items: editLines.map((l) => ({
          ...(l.custom
            ? { custom: true, name: l.name, unitPriceEur: Number(l.unitPriceEur) }
            : { productId: l.productId, variant: l.variant, preorder: l.preorder }),
          quantity: Number(l.quantity),
          discountPercent: l.discountPercent === '' ? 0 : Number(l.discountPercent),
        })),
        shippingCost: editShippingValue,
      },
      'Pedido modificado. Reenvía la proforma y el presupuesto al cliente.'
    );
  };

  const resendDocuments = async () => {
    if (
      !window.confirm(
        'Se generarán de nuevo la proforma y el presupuesto con los datos actuales y se enviarán por email al cliente. Los anteriores quedarán sustituidos. ¿Continuar?'
      )
    ) {
      return;
    }
    setBusy('resend');
    try {
      const r = await call(`${base}/resend-documents`, { notifyCustomer: true });
      if (r.data.order && 'events' in r.data.order) applyOrder(r.data.order);
      else await load();
      onChanged();
      setPanel(null);
      if (!r.ok) {
        notify('error', r.data.error ?? 'No se pudieron reenviar los documentos.');
        return;
      }
      const results: ResendResult[] = r.data.documents ?? [];
      const problems = results.flatMap((d) => {
        const label = B2B_DOCUMENT_TYPE_LABEL[d.type];
        if (!d.issued) return [`${label} no generada: ${d.error ?? 'error de generación'}. Puedes reintentarlo.`];
        if (!d.emailed) return [`${label} ${d.number} generada, pero no enviada: ${d.error ?? 'error de envío'}.`];
        return [];
      });
      if (problems.length > 0) notify('error', problems.join(' '));
      else notify('success', 'Proforma y presupuesto reenviados al cliente.');
    } catch {
      notify('error', 'Error de red. Inténtalo de nuevo.');
    } finally {
      setBusy(null);
    }
  };

  const generate = (type: B2bDocumentTypeValue, number?: string) => {
    if (
      type === 'INVOICE' &&
      !window.confirm(
        `Se emitirá la FACTURA DEFINITIVA ${number} de ${eurFmt.format(order.total)}. Una factura emitida no puede modificarse ni eliminarse, solo rectificarse. ¿Continuar?`
      )
    ) {
      return;
    }
    void act(
      `doc-${type}`,
      `${base}/documents`,
      { type, notifyCustomer: emailOnGenerate, ...(number && { number }) },
      `${B2B_DOCUMENT_TYPE_LABEL[type]} generada correctamente.`
    );
  };

  return (
    <Modal
      title={`Pedido ${order.orderNumber}`}
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <span>{formatDateTime(order.createdAt)}</span>
          <Badge className="bg-dark-bg text-text-muted">
            {order.source === 'ADMIN' ? 'Creado por administrador' : 'Creado por el cliente'}
          </Badge>
          <LifecycleBadge status={order.status} />
          <PaymentBadge status={order.paymentStatus} />
          <FulfillmentBadge status={order.fulfillmentStatus} />
        </span>
      }
      onClose={onClose}
      wide
    >
      <div className="space-y-4">
        {alerts.length > 0 && (
          <div role="status" className="rounded-xl border border-warning/40 bg-warning-bg p-3 text-sm text-warning space-y-1">
            {alerts.map((a) => (
              <p key={a}>⚠ {a}</p>
            ))}
          </div>
        )}

        {/* Lifecycle */}
        {(order.status === 'PENDING' || canCancel(state, 'admin').ok) && (
          <Section title="Pedido">
            <div className="flex flex-wrap gap-2">
              {order.status === 'PENDING' && (
                <>
                  <button
                    type="button"
                    className={btnFiscal}
                    disabled={isBusy}
                    onClick={() => openPanel('accept-invoice')}
                  >
                    Confirmar y emitir factura
                  </button>
                  <button
                    type="button"
                    className={btnPrimary}
                    disabled={isBusy}
                    onClick={() => void act('accept', `${base}/accept`, { generateInvoice: false }, 'Pedido confirmado.')}
                  >
                    Confirmar sin factura
                  </button>
                  <button type="button" className={btnSecondary} disabled={isBusy} onClick={() => setPanel('reject')}>
                    Rechazar
                  </button>
                </>
              )}
              {canCancel(state, 'admin').ok && (
                <button type="button" className={btnDanger} disabled={isBusy} onClick={() => setPanel('cancel')}>
                  Cancelar pedido
                </button>
              )}
            </div>
            {panel === 'accept-invoice' && (
              <form
                className="mt-3 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!invoiceNumberValid) return;
                  if (!window.confirm(`Se confirmará el pedido y se emitirá la FACTURA DEFINITIVA ${invoiceNumber.trim()} de ${eurFmt.format(order.total)}. ¿Continuar?`)) return;
                  void act(
                    'accept',
                    `${base}/accept`,
                    { generateInvoice: true, invoiceNumber: invoiceNumber.trim() },
                    `Pedido confirmado y factura ${invoiceNumber.trim()} emitida.`
                  );
                }}
              >
                <InvoiceNumberField id="b2b-accept-invoice-number" value={invoiceNumber} onChange={setInvoiceNumber} />
                <div className="flex gap-2">
                  <button type="submit" className={btnFiscal} disabled={isBusy || !invoiceNumberValid}>
                    Confirmar y emitir factura
                  </button>
                  <button type="button" className={btnSecondary} onClick={() => setPanel(null)}>Volver</button>
                </div>
              </form>
            )}
            {(panel === 'cancel' || panel === 'reject') && (
              <div className="mt-3 space-y-2">
                <label htmlFor="b2b-reason" className="block text-xs text-text-secondary">
                  Motivo {panel === 'cancel' ? 'de la cancelación' : 'del rechazo'} (opcional, visible para el cliente)
                </label>
                <textarea id="b2b-reason" rows={2} maxLength={1000} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
                {panel === 'cancel' && order.paymentStatus === 'PAID' && (
                  <p className="text-xs text-warning">El pago está cobrado: la cancelación NO registra el reembolso.</p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={btnDanger}
                    disabled={isBusy}
                    onClick={() =>
                      void act(
                        panel,
                        `${base}/${panel}`,
                        { reason },
                        panel === 'cancel' ? 'Pedido cancelado.' : 'Pedido rechazado.'
                      )
                    }
                  >
                    {panel === 'cancel' ? 'Confirmar cancelación' : 'Confirmar rechazo'}
                  </button>
                  <button type="button" className={btnSecondary} onClick={() => setPanel(null)}>
                    Volver
                  </button>
                </div>
              </div>
            )}
          </Section>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Payment */}
          <Section title="Pago">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-text-muted">Estado</dt>
              <dd><PaymentBadge status={order.paymentStatus} /></dd>
              <dt className="text-text-muted">Fecha de pago</dt>
              <dd className="text-text-primary">{formatDate(order.paidAt)}</dd>
              <dt className="text-text-muted">Método</dt>
              <dd className="text-text-primary">{order.paymentMethod ?? '—'}</dd>
              <dt className="text-text-muted">Referencia</dt>
              <dd className="text-text-primary break-all">{order.paymentReference ?? '—'}</dd>
              {order.refundedAt && (
                <>
                  <dt className="text-text-muted">Reembolsado</dt>
                  <dd className="text-text-primary">{formatDateTime(order.refundedAt)}</dd>
                </>
              )}
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              {paymentTargets.map((to) => (
                <button
                  key={to}
                  type="button"
                  className={to === 'PAID' ? btnPrimary : btnSecondary}
                  disabled={isBusy}
                  onClick={() => {
                    if (to === 'PAID') {
                      setPanel('paid');
                      return;
                    }
                    if (window.confirm(`${PAYMENT_ACTION_LABEL[to]}?`)) {
                      void act(`pay-${to}`, `${base}/payment`, { status: to }, 'Estado de pago actualizado.');
                    }
                  }}
                >
                  {PAYMENT_ACTION_LABEL[to]}
                </button>
              ))}
              {paymentTargets.length === 0 && <p className="text-xs text-text-muted">No hay acciones de pago disponibles.</p>}
            </div>
            {panel === 'paid' && (
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <div>
                  <label htmlFor="b2b-paid-at" className="block text-xs text-text-secondary mb-1">Fecha de pago</label>
                  <input id="b2b-paid-at" type="date" max={todayIso()} className={inputClass} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="b2b-paid-method" className="block text-xs text-text-secondary mb-1">Método</label>
                  <input id="b2b-paid-method" maxLength={60} className={inputClass} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="b2b-paid-ref" className="block text-xs text-text-secondary mb-1">Referencia (opcional)</label>
                  <input id="b2b-paid-ref" maxLength={120} className={inputClass} value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} />
                </div>
                <div className="sm:col-span-3 flex gap-2">
                  <button
                    type="button"
                    className={btnPrimary}
                    disabled={isBusy || !paidAt}
                    onClick={() =>
                      void act(
                        'pay-PAID',
                        `${base}/payment`,
                        { status: 'PAID', paidAt, method: paymentMethod, reference: paymentReference },
                        'Pedido marcado como pagado.'
                      )
                    }
                  >
                    Confirmar pago
                  </button>
                  <button type="button" className={btnSecondary} onClick={() => setPanel(null)}>Volver</button>
                </div>
              </div>
            )}
          </Section>

          {/* Shipping */}
          <Section title="Envío">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-text-muted">Estado</dt>
              <dd><FulfillmentBadge status={order.fulfillmentStatus} /></dd>
              <dt className="text-text-muted">Transportista</dt>
              <dd className="text-text-primary">{carrierLabel(order.shippingProvider)}</dd>
              <dt className="text-text-muted">Seguimiento</dt>
              <dd className="text-text-primary break-all">
                {order.trackingNumber ? (
                  order.trackingUrl ? (
                    <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer" className="text-premium-gold hover:underline">
                      {order.trackingNumber}
                    </a>
                  ) : (
                    order.trackingNumber
                  )
                ) : (
                  '—'
                )}
              </dd>
              {order.shippedAt && (<><dt className="text-text-muted">Enviado</dt><dd className="text-text-primary">{formatDateTime(order.shippedAt)}</dd></>)}
              {order.deliveredAt && (<><dt className="text-text-muted">Entregado</dt><dd className="text-text-primary">{formatDateTime(order.deliveredAt)}</dd></>)}
              {order.returnedAt && (<><dt className="text-text-muted">Devuelto</dt><dd className="text-text-primary">{formatDateTime(order.returnedAt)}{order.returnReason ? ` · ${order.returnReason}` : ''}</dd></>)}
              {(order.fulfillmentStatus === 'SHIPPED' || order.fulfillmentStatus === 'DELIVERED') && (
                <>
                  <dt className="text-text-muted">Email de envío</dt>
                  <dd className="text-text-primary">
                    {order.shippingEmailSentAt
                      ? `Enviado ${formatDateTime(order.shippingEmailSentAt)}`
                      : order.shippingEmailError
                        ? <span className="text-danger">Fallido</span>
                        : 'No enviado'}
                  </dd>
                </>
              )}
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              {fulfillmentTargets.map((to) => (
                <button
                  key={to}
                  type="button"
                  className={to === 'SHIPPED' ? btnPrimary : btnSecondary}
                  disabled={isBusy}
                  onClick={() => {
                    if (to === 'SHIPPED') {
                      setCarrier('');
                      setTracking('');
                      setNotifyOnShip(true);
                      setPanel('ship');
                    } else if (to === 'RETURNED') {
                      setPanel('return');
                    } else if (window.confirm(`${FULFILLMENT_ACTION_LABEL[to]}?`)) {
                      void act(`ful-${to}`, `${base}/fulfillment`, { status: to }, 'Estado de envío actualizado.');
                    }
                  }}
                >
                  {FULFILLMENT_ACTION_LABEL[to]}
                </button>
              ))}
              {canEditTracking && (
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={isBusy}
                  onClick={() => {
                    setCarrier((order.shippingProvider as ShippingProvider) ?? '');
                    setTracking(order.trackingNumber ?? '');
                    setPanel('tracking');
                  }}
                >
                  Editar seguimiento
                </button>
              )}
              {(order.fulfillmentStatus === 'SHIPPED' || order.fulfillmentStatus === 'DELIVERED') && order.trackingNumber && (
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={isBusy}
                  onClick={() => void act('ship-email', `${base}/shipping-email`, {}, 'Email de envío enviado.')}
                >
                  {order.shippingEmailSentAt ? 'Reenviar email de envío' : 'Reintentar email de envío'}
                </button>
              )}
            </div>
            {(panel === 'ship' || panel === 'tracking') && (
              <form
                className="mt-3 grid gap-2 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(
                    panel,
                    `${base}/fulfillment`,
                    { status: 'SHIPPED', shippingProvider: carrier, trackingNumber: tracking, notifyCustomer: notifyOnShip },
                    panel === 'ship' ? 'Pedido marcado como enviado.' : 'Datos de seguimiento actualizados.'
                  );
                }}
              >
                <div>
                  <label htmlFor="b2b-carrier" className="block text-xs text-text-secondary mb-1">Transportista *</label>
                  <select id="b2b-carrier" required className={inputClass} value={carrier} onChange={(e) => setCarrier(e.target.value as ShippingProvider)}>
                    <option value="">Selecciona…</option>
                    {CARRIERS.map((c) => (
                      <option key={c} value={c}>{getProviderLabel(c)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="b2b-tracking" className="block text-xs text-text-secondary mb-1">Nº de seguimiento *</label>
                  <input id="b2b-tracking" required minLength={3} maxLength={100} className={inputClass} value={tracking} onChange={(e) => setTracking(e.target.value)} />
                </div>
                <p className="sm:col-span-2 text-xs text-text-secondary">
                  {panel === 'ship'
                    ? 'Se guardará el envío y el cliente recibirá el email de envío solo si lo marcas abajo.'
                    : 'La modificación no reenvía el email automáticamente.'}
                </p>
                {panel === 'ship' && (
                  <label className="sm:col-span-2 flex items-center gap-2 text-xs text-text-secondary">
                    <input type="checkbox" className="accent-premium-gold" checked={notifyOnShip} onChange={(e) => setNotifyOnShip(e.target.checked)} />
                    Enviar email de envío al cliente
                  </label>
                )}
                <div className="sm:col-span-2 flex gap-2">
                  <button type="submit" className={btnPrimary} disabled={isBusy || !carrier || tracking.trim().length < 3}>
                    {panel === 'ship' ? 'Confirmar envío' : 'Guardar seguimiento'}
                  </button>
                  <button type="button" className={btnSecondary} onClick={() => setPanel(null)}>Volver</button>
                </div>
              </form>
            )}
            {panel === 'return' && (
              <div className="mt-3 space-y-2">
                <label htmlFor="b2b-return-reason" className="block text-xs text-text-secondary">Motivo de la devolución (opcional)</label>
                <textarea id="b2b-return-reason" rows={2} maxLength={1000} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
                <p className="text-xs text-text-secondary">El estado de pago no cambia: registra el reembolso por separado si se realiza.</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={btnDanger}
                    disabled={isBusy}
                    onClick={() => void act('return', `${base}/fulfillment`, { status: 'RETURNED', reason }, 'Devolución registrada.')}
                  >
                    Confirmar devolución
                  </button>
                  <button type="button" className={btnSecondary} onClick={() => setPanel(null)}>Volver</button>
                </div>
              </div>
            )}
          </Section>
        </div>

        {/* Documents */}
        <Section title="Documentos">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            {canResend && (
              <button type="button" className={btnPrimary} disabled={isBusy} onClick={() => void resendDocuments()}>
                {busy === 'resend' ? 'Reenviando…' : 'Reenviar proforma y presupuesto'}
              </button>
            )}
            {eligible('INVOICE') && (
              <button type="button" className={btnFiscal} disabled={isBusy} onClick={() => openPanel('invoice')}>
                Emitir factura definitiva
              </button>
            )}
            {eligible('PROFORMA') && (
              <button type="button" className={btnSecondary} disabled={isBusy} onClick={() => generate('PROFORMA')}>
                Generar proforma <span className="text-xs text-text-muted">(sin validez fiscal)</span>
              </button>
            )}
            {eligible('QUOTATION') && (
              <button type="button" className={btnSecondary} disabled={isBusy} onClick={() => generate('QUOTATION')}>
                Generar presupuesto <span className="text-xs text-text-muted">(sin validez fiscal)</span>
              </button>
            )}
            {(eligible('INVOICE') || eligible('PROFORMA') || eligible('QUOTATION')) && (
              <label className="flex items-center gap-2 text-xs text-text-secondary">
                <input type="checkbox" className="accent-premium-gold" checked={emailOnGenerate} onChange={(e) => setEmailOnGenerate(e.target.checked)} />
                Enviar al cliente por email al generar
              </label>
            )}
          </div>
          {panel === 'invoice' && eligible('INVOICE') && (
            <form
              className="mb-4 space-y-2 rounded-lg border border-red-500/40 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (invoiceNumberValid) generate('INVOICE', invoiceNumber.trim());
              }}
            >
              <InvoiceNumberField id="b2b-invoice-number" value={invoiceNumber} onChange={setInvoiceNumber} />
              <div className="flex gap-2">
                <button type="submit" className={btnFiscal} disabled={isBusy || !invoiceNumberValid}>
                  Emitir factura
                </button>
                <button type="button" className={btnSecondary} onClick={() => setPanel(null)}>Volver</button>
              </div>
            </form>
          )}

          {order.documents.length === 0 ? (
            <p className="text-sm text-text-muted">Este pedido no tiene documentos.</p>
          ) : (
            <ul className="divide-y divide-dark-border">
              {order.documents.map((d) => {
                const fiscal = FISCAL_DOCUMENT_TYPES.includes(d.type);
                const rectifiable = d.type === 'INVOICE' && d.status === 'ISSUED' && d.correctedByNumbers.length === 0;
                return (
                  <li key={d.id} className="py-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-text-primary">{B2B_DOCUMENT_TYPE_LABEL[d.type]}</span>
                          <span className="font-mono text-text-primary">{d.number}</span>
                          <Badge className={fiscal ? 'bg-red-500/15 text-red-300' : 'bg-dark-bg text-text-muted'}>
                            {fiscal ? 'Fiscal' : 'Preliminar'}
                          </Badge>
                          <DocumentStatusBadge status={d.status} />
                        </div>
                        <div className="text-xs text-text-secondary mt-1">
                          Emisión {formatDateTime(d.issuedAt)} · {eurFmt.format(d.total)} · {d.attempts} intento{d.attempts === 1 ? '' : 's'}
                          {d.correctsNumber && ` · Rectifica ${d.correctsNumber}`}
                          {d.correctedByNumbers.length > 0 && ` · Rectificada por ${d.correctedByNumbers.join(', ')}`}
                        </div>
                        {d.correctionReason && <div className="text-xs text-text-secondary">Motivo: {d.correctionReason}</div>}
                        {d.lastError && d.status !== 'ISSUED' && <div className="text-xs text-danger mt-1">{d.lastError}</div>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {d.status === 'ISSUED' && (
                          <>
                            <a className={btnSecondary} href={`${base}/documents/${d.id}`} target="_blank" rel="noopener noreferrer">
                              Ver<span className="sr-only"> {d.number}</span>
                            </a>
                            <a className={btnSecondary} href={`${base}/documents/${d.id}?download=1`}>
                              Descargar<span className="sr-only"> {d.number}</span>
                            </a>
                            <button
                              type="button"
                              className={btnSecondary}
                              disabled={isBusy}
                              onClick={() => void act(`send-${d.id}`, `${base}/documents/${d.id}/send`, {}, `${d.number} enviado al cliente.`)}
                            >
                              Enviar al cliente
                            </button>
                          </>
                        )}
                        {isRetryable(d) && (
                          <button
                            type="button"
                            className={btnPrimary}
                            disabled={isBusy}
                            onClick={() => void act(`retry-${d.id}`, `${base}/documents/${d.id}/retry`, {}, `${d.number} generado correctamente.`)}
                          >
                            {busy === `retry-${d.id}` ? 'Reintentando…' : 'Reintentar'}
                          </button>
                        )}
                        {rectifiable && (
                          <button type="button" className={btnFiscal} disabled={isBusy} onClick={() => openPanel({ rectify: d.id })}>
                            Rectificar
                          </button>
                        )}
                      </div>
                    </div>
                    {panel && typeof panel === 'object' && panel.rectify === d.id && (
                      <div className="mt-3 space-y-2">
                        <label htmlFor={`rect-${d.id}`} className="block text-xs text-text-secondary">
                          Motivo de la rectificación * (aparecerá en la factura rectificativa)
                        </label>
                        <textarea id={`rect-${d.id}`} rows={2} maxLength={1000} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
                        <InvoiceNumberField
                          id={`rect-number-${d.id}`}
                          label="Número de la factura rectificativa *"
                          value={invoiceNumber}
                          onChange={setInvoiceNumber}
                        />
                        <p className="text-xs text-text-secondary">
                          Se emitirá una factura rectificativa que anula íntegramente {d.number}. La factura original no se modifica.
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            className={btnFiscal}
                            disabled={isBusy || reason.trim().length < 3 || !invoiceNumberValid}
                            onClick={() =>
                              void act(
                                `rect-${d.id}`,
                                `${base}/documents`,
                                { type: 'CORRECTIVE_INVOICE', correctsDocumentId: d.id, reason, number: invoiceNumber.trim(), notifyCustomer: emailOnGenerate },
                                'Factura rectificativa emitida.'
                              )
                            }
                          >
                            Emitir factura rectificativa
                          </button>
                          <button type="button" className={btnSecondary} onClick={() => setPanel(null)}>Volver</button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        {/* Lines */}
        <Section title="Productos">
          {panel === 'edit' ? (
            <div className="space-y-3">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-text-muted">
                      <th scope="col" className="py-1 pr-2 font-normal">Producto</th>
                      <th scope="col" className="py-1 pr-2 font-normal">P. unit. (sin IVA)</th>
                      <th scope="col" className="py-1 pr-2 font-normal">Cantidad</th>
                      <th scope="col" className="py-1 pr-2 font-normal">Descuento %</th>
                      <th scope="col" className="py-1 pr-2 font-normal text-center">Preventa</th>
                      <th scope="col" className="py-1 font-normal"><span className="sr-only">Acciones</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dark-border">
                    {editLines.map((l) => (
                      <tr key={b2bLineKey(l.productId, l.variant)}>
                        <td className="py-2 pr-2 text-text-primary">
                          {l.custom ? (
                            <>
                              <input
                                aria-label={`Nombre de ${l.name}`}
                                className={inputClass}
                                maxLength={B2B_MAX_CUSTOM_NAME_LENGTH}
                                value={l.name}
                                onChange={(e) => updateEditLine(b2bLineKey(l.productId, l.variant), { name: e.target.value })}
                              />
                              <span className="block text-xs text-text-muted">Artículo manual · sin inventario</span>
                            </>
                          ) : `${l.name} - ${B2B_VARIANT_LABEL[l.variant]}`}
                          {l.sku && <span className="block text-xs font-mono text-text-muted">{l.sku}</span>}
                        </td>
                        <td className="py-2 pr-2">
                          {l.custom ? (
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0.01"
                              max={B2B_MAX_CUSTOM_PRICE}
                              step="0.01"
                              aria-label={`Precio unitario sin IVA de ${l.name}`}
                              className={`${inputClass} w-28`}
                              value={l.unitPriceEur}
                              onChange={(e) => updateEditLine(b2bLineKey(l.productId, l.variant), { unitPriceEur: e.target.value })}
                            />
                          ) : <span className="text-xs text-text-muted">Según catálogo</span>}
                        </td>
                        <td className="py-2 pr-2">
                          <input
                            type="number"
                            inputMode="numeric"
                            step={1}
                            min={1}
                            max={999}
                            aria-label={`Cantidad de ${l.name}`}
                            aria-invalid={!editQtyValid(l)}
                            className={`${inputClass} w-24`}
                            value={l.quantity}
                            onChange={(e) => updateEditLine(b2bLineKey(l.productId, l.variant), { quantity: e.target.value })}
                          />
                        </td>
                        <td className="py-2 pr-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            min={0}
                            max={100}
                            placeholder="0"
                            aria-label={`Descuento de ${l.name} en porcentaje`}
                            aria-invalid={!editDiscountValid(l)}
                            className={`${inputClass} w-24`}
                            value={l.discountPercent}
                            onChange={(e) => updateEditLine(b2bLineKey(l.productId, l.variant), { discountPercent: e.target.value })}
                          />
                        </td>
                        <td className="py-2 pr-2 text-center">
                          {!l.custom && <input
                            type="checkbox"
                            className="h-4 w-4 accent-premium-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
                            aria-label={`Preventa de ${l.name} (no descuenta stock)`}
                            checked={l.preorder}
                            onChange={(e) => updateEditLine(b2bLineKey(l.productId, l.variant), { preorder: e.target.checked })}
                          />}
                        </td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            className={btnDanger}
                            aria-label={`Quitar ${l.name}`}
                            onClick={() => setEditLines((prev) => prev.filter((x) => b2bLineKey(x.productId, x.variant) !== b2bLineKey(l.productId, l.variant)))}
                          >
                            Quitar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {editLines.length === 0 && <p className="text-sm text-danger">El pedido debe tener al menos un producto.</p>}
              <SearchableSelect
                id="b2b-edit-product"
                label="Añadir producto"
                hint="Los precios del catálogo se recalculan. Si el nombre no tiene coincidencias, puedes añadir un artículo manual con precio sin IVA, sin guardarlo en el catálogo."
                placeholder="Selecciona o busca…"
                options={catalogOptions}
                loading={catalogLoading}
                emptyMessage="Ningún producto con precio B2B coincide"
                onSelect={(o) => addEditProduct(o.data)}
                onCreateOption={catalog === null ? undefined : addCustomEditItem}
                maxLength={B2B_MAX_CUSTOM_NAME_LENGTH}
                renderOption={(o) => (
                  <span className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate text-text-primary">{o.data.name}</span>
                    <span className="shrink-0 font-mono text-xs text-text-secondary">
                      {o.data.sku} · {o.data.stock > 0 ? `Stock ${o.data.stock}` : 'Sin stock'}
                    </span>
                  </span>
                )}
              />
              <div className="max-w-xs">
                <label htmlFor="b2b-edit-shipping" className="block text-xs text-text-secondary mb-1">Gastos de envío (€, sin IVA)</label>
                <input
                  id="b2b-edit-shipping"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min={0}
                  className={inputClass}
                  value={editShipping}
                  onChange={(e) => setEditShipping(e.target.value)}
                  aria-invalid={!Number.isFinite(editShippingValue) || editShippingValue < 0}
                />
              </div>
              <p className="text-xs text-text-secondary">
                Al guardar, la proforma y el presupuesto actuales quedarán sustituidos. Reenvíalos después para que el cliente reciba los importes actualizados.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btnPrimary} disabled={isBusy || !editValid} onClick={saveEdit}>
                  {busy === 'modify' ? 'Guardando…' : 'Guardar cambios'}
                </button>
                <button type="button" className={btnSecondary} disabled={isBusy} onClick={() => setPanel(null)}>
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <>
              {modifyCheck.ok && (
                <div className="mb-3 flex justify-end">
                  <button type="button" className={btnSecondary} disabled={isBusy} onClick={openEdit}>
                    Modificar pedido
                  </button>
                </div>
              )}
              <B2bOrderLinesTable items={order.items} totals={order} />
            </>
          )}
        </Section>

        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Cliente (datos del pedido)">
            <div className="text-sm space-y-0.5 text-text-secondary">
              <div className="font-semibold text-text-primary">{order.customer.companyName}</div>
              <div>NIF/CIF: {order.customer.vatNumber}</div>
              <div>{order.customer.contactName}</div>
              <div>{order.customer.email} · {order.customer.phone}</div>
              <div className="pt-2 text-xs uppercase text-text-muted">Facturación</div>
              <div className="whitespace-pre-line">{order.customer.billingAddress || order.customer.shippingAddress}</div>
              <div className="pt-2 text-xs uppercase text-text-muted">Envío</div>
              <div className="whitespace-pre-line">{order.customer.shippingAddress}</div>
              {order.cancellationReason && <div className="pt-2">Motivo de cancelación/rechazo: {order.cancellationReason}</div>}
            </div>
          </Section>

          <Section title="Notas">
            <div className="space-y-3">
              <div>
                <label htmlFor="b2b-internal-notes" className="block text-xs text-text-secondary mb-1">
                  Notas internas <span className="text-text-muted">(nunca visibles para el cliente)</span>
                </label>
                <textarea id="b2b-internal-notes" rows={3} maxLength={5000} className={inputClass} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} />
                <button
                  type="button"
                  className={`${btnSecondary} mt-1`}
                  disabled={isBusy || internalNotes === (order.internalNotes ?? '')}
                  onClick={() => void act('notes-internal', base, { internalNotes }, 'Nota interna guardada.', 'PATCH')}
                >
                  Guardar nota interna
                </button>
              </div>
              <div>
                <label htmlFor="b2b-customer-notes" className="block text-xs text-text-secondary mb-1">
                  Notas visibles para el cliente
                </label>
                <textarea id="b2b-customer-notes" rows={3} maxLength={2000} className={inputClass} value={customerNotes} onChange={(e) => setCustomerNotes(e.target.value)} />
                <button
                  type="button"
                  className={`${btnSecondary} mt-1`}
                  disabled={isBusy || customerNotes === (order.notes ?? '')}
                  onClick={() => void act('notes-customer', base, { notes: customerNotes }, 'Nota del cliente guardada.', 'PATCH')}
                >
                  Guardar nota del cliente
                </button>
              </div>
            </div>
          </Section>
        </div>

        {/* History */}
        <Section title="Historial del pedido">
          {order.events.length === 0 ? (
            <p className="text-sm text-text-muted">Sin eventos registrados.</p>
          ) : (
            <ol className="space-y-2">
              {order.events.map((e) => {
                const { label, detail } = describeEvent(e);
                const failed = e.type.endsWith('FAILED');
                return (
                  <li key={e.id} className="flex gap-3 text-sm">
                    <span aria-hidden="true" className={`mt-1.5 h-2 w-2 flex-shrink-0 rounded-full ${failed ? 'bg-danger' : 'bg-premium-gold'}`} />
                    <div className="min-w-0">
                      <div className={failed ? 'text-danger' : 'text-text-primary'}>{label}</div>
                      <div className="text-xs text-text-muted">
                        {formatDateTime(e.createdAt)}
                        {e.actor ? ` · ${e.actor}` : ''}
                        {detail ? ` · ${detail}` : ''}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Section>
      </div>
    </Modal>
  );
}
