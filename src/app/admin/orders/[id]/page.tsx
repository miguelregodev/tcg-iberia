'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AdminNav } from '@/components/AdminNav';
import { ORDER_ITEM_VARIANT_LABEL, getOrderItemVariant } from '@/lib/orders/items';
import { calculateModificationTotals } from '@/lib/orders/modification';
import { getDiscountedUnitPrice } from '@/lib/shipping/free-shipping';
import { CopyToClipboardButton, formatShippingAddress } from '@/app/admin/orders/CopyToClipboardButton';

type OrderStatus = 'PROCESSING' | 'SHIPPED' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'DEVUELTO';
type PaymentStatus = 'PENDING_PAYMENT' | 'PAID' | 'PAYMENT_FAILED' | 'CANCELLED';

interface OrderItem {
  id?: string;
  name: string;
  quantity: number;
  price: number;
  discountPercentage?: number | null;
}

interface OrderModificationRecord {
  id: string;
  createdAt: string;
  previousItems: OrderItem[];
  newItems: OrderItem[];
  previousTotal: number;
  newTotal: number;
  actor: string;
}

interface OrderDetail {
  id: string;
  orderNumber: string;
  createdAt: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentProvider: string;
  paymentAmount: number | null;
  paymentPaidAt: string | null;
  redsysOrderId: string | null;
  redsysTransactionId: string | null;
  redsysAuthCode: string | null;
  totalAmount: number;
  originalTotal: number;
  items: OrderItem[];
  comments: string | null;
  userId: string | null;
  fullName: string;
  email: string;
  phone: string;
  shippingAddress: string;
  shippingPostalCode: string;
  shippingCity: string;
  shippingLocality: string;
  shippingProvince: string;
  shippingMode: 'IMMEDIATE' | 'GROUPED';
  shipment: {
    shipmentNumber: string;
    paymentStatus: PaymentStatus;
    shippingCost: number;
    merchandiseTotal: number;
    orders: Array<{ id: string; orderNumber: string }>;
  } | null;
  modificationBlockReason: string | null;
  modifications: OrderModificationRecord[];
}

interface ProductOption {
  id: string;
  name: string;
  price: number;
  discountPercentage: number | null;
  stock: number;
}

interface DraftLine {
  productId: string;
  name: string;
  price: number;
  discountPercentage?: number | null;
  quantity: number;
}

const MAX_LINE_QUANTITY = 10000;

const STATUS_LABELS: Record<OrderStatus, string> = {
  PROCESSING: 'En proceso',
  SHIPPED: 'Enviado',
  COMPLETED: 'Entregado',
  FAILED: 'Fallido',
  CANCELLED: 'Cancelado',
  DEVUELTO: 'Devuelto',
};

const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  PENDING_PAYMENT: 'Pendiente de pago',
  PAID: 'Pagado',
  PAYMENT_FAILED: 'Pago fallido',
  CANCELLED: 'Cancelado',
};

const BADGE_CLASS = 'inline-block px-2 py-0.5 rounded-full border text-xs font-semibold bg-dark-surfaceHover text-text-secondary border-dark-borderStrong';
const CARD_CLASS = 'bg-dark-surface rounded-lg border border-dark-border p-5';
const SECTION_TITLE_CLASS = 'text-xs font-bold uppercase tracking-wide text-text-muted mb-3';
const INPUT_CLASS = 'rounded-lg border border-dark-borderStrong bg-dark-bg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-premium-gold';
const BUTTON_PRIMARY_CLASS = 'rounded-lg bg-premium-gold px-4 py-2 text-sm font-semibold text-black hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-premium-gold disabled:opacity-50 disabled:cursor-not-allowed';
const BUTTON_SECONDARY_CLASS = 'rounded-lg border border-dark-borderStrong px-4 py-2 text-sm font-semibold text-text-primary hover:bg-dark-surfaceHover focus:outline-none focus:ring-2 focus:ring-premium-gold disabled:opacity-50 disabled:cursor-not-allowed';

const currency = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const dateFmt = new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short' });

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function unitPriceOf(item: { price: number; discountPercentage?: number | null }): number {
  return getDiscountedUnitPrice(item);
}

function summarizeItems(items: OrderItem[]): string {
  if (items.length === 0) return 'Sin productos';
  return items.map((item) => `${item.quantity}× ${item.name}`).join(', ');
}

async function fetchOrder(orderId: string): Promise<OrderDetail> {
  const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`);
  const body = (await res.json()) as OrderDetail | { error?: string };
  if (!res.ok) throw new Error(('error' in body && body.error) || 'No se pudo cargar el pedido.');
  return body as OrderDetail;
}

export default function AdminOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [commentsDraft, setCommentsDraft] = useState('');
  const [savingComments, setSavingComments] = useState(false);
  const [commentsMessage, setCommentsMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DraftLine[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modifyError, setModifyError] = useState<string | null>(null);
  const [modifySuccess, setModifySuccess] = useState<string | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState<ProductOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchOrder(id)
      .then((data) => {
        if (cancelled) return;
        setOrder(data);
        setCommentsDraft(data.comments ?? '');
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Error desconocido.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Product search runs only while editing, with a short debounce.
  useEffect(() => {
    const query = productQuery.trim();
    if (!editing || query.length < 2) {
      setProductResults([]);
      setSearchError(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await fetch(`/api/admin/orders/options?type=products&search=${encodeURIComponent(query)}`);
        if (!res.ok) {
          const body = (await res.json()) as { error?: string };
          throw new Error(body.error ?? 'No se pudo realizar la búsqueda.');
        }
        const results = (await res.json()) as ProductOption[];
        if (!cancelled) setProductResults(results);
      } catch (err) {
        if (!cancelled) setSearchError(err instanceof Error ? err.message : 'No se pudo realizar la búsqueda.');
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [editing, productQuery]);

  const sealedItems = useMemo(
    () => (order?.items ?? []).filter((item) => getOrderItemVariant(item) === 'sealed' && item.id),
    [order],
  );
  const liveItems = useMemo(
    () => (order?.items ?? []).filter((item) => getOrderItemVariant(item) === 'live'),
    [order],
  );

  const totals = useMemo(() => {
    if (!order) return null;
    const draftById = new Map(draft.map((line) => [line.productId, line]));
    const existingIds = new Set(order.items.map((item) => item.id));
    const newItems = order.items.flatMap((item) => {
      if (getOrderItemVariant(item) === 'live') return [item];
      const line = item.id ? draftById.get(item.id) : undefined;
      return line ? [{ ...item, quantity: line.quantity }] : [];
    });
    const addedItems = draft.filter((line) => !existingIds.has(line.productId));
    const { shippingCost, newTotal } = calculateModificationTotals(order.items, order.totalAmount, [...newItems, ...addedItems]);
    return { shippingCost, previewTotal: newTotal };
  }, [order, draft]);

  const hasChanges = useMemo(() => {
    if (!editing) return false;
    if (draft.length !== sealedItems.length) return true;
    return draft.some((line) => {
      const original = sealedItems.find((item) => item.id === line.productId);
      return !original || original.quantity !== line.quantity;
    });
  }, [editing, draft, sealedItems]);

  const startEditing = () => {
    setDraft(
      sealedItems.map((item) => ({
        productId: item.id ?? '',
        name: item.name,
        price: item.price,
        discountPercentage: item.discountPercentage,
        quantity: item.quantity,
      })),
    );
    setEditing(true);
    setConfirming(false);
    setModifyError(null);
    setModifySuccess(null);
  };

  const cancelEditing = () => {
    setEditing(false);
    setConfirming(false);
    setModifyError(null);
    setProductQuery('');
  };

  const addProduct = (product: ProductOption) => {
    setConfirming(false);
    setDraft((prev) => {
      if (prev.some((line) => line.productId === product.id)) {
        return prev.map((line) =>
          line.productId === product.id ? { ...line, quantity: Math.min(line.quantity + 1, MAX_LINE_QUANTITY) } : line,
        );
      }
      // Re-adding a product that was already in the order keeps the price originally paid, as the server does.
      const original = sealedItems.find((item) => item.id === product.id);
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          price: original?.price ?? product.price,
          discountPercentage: original ? original.discountPercentage : product.discountPercentage,
          quantity: 1,
        },
      ];
    });
  };

  const setLineQuantity = (productId: string, rawValue: string) => {
    const value = Number.parseInt(rawValue, 10);
    if (!Number.isInteger(value) || value < 1 || value > MAX_LINE_QUANTITY) return;
    setConfirming(false);
    setDraft((prev) => prev.map((line) => (line.productId === productId ? { ...line, quantity: value } : line)));
  };

  const removeLine = (productId: string) => {
    setConfirming(false);
    setDraft((prev) => prev.filter((line) => line.productId !== productId));
  };

  const submitModification = async () => {
    setSubmitting(true);
    setModifyError(null);
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(id)}/modify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: draft.map((line) => ({ productId: line.productId, quantity: line.quantity })),
        }),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        throw new Error(body.error ?? 'No se pudo modificar el pedido.');
      }
      const refreshed = await fetchOrder(id);
      setOrder(refreshed);
      setEditing(false);
      setConfirming(false);
      setProductQuery('');
      setModifySuccess('Pedido modificado correctamente. El cambio ya aparece en el historial del cliente.');
    } catch (err) {
      setModifyError(err instanceof Error ? err.message : 'No se pudo modificar el pedido.');
    } finally {
      setSubmitting(false);
    }
  };

  const saveComments = async () => {
    setSavingComments(true);
    setCommentsMessage(null);
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comments: commentsDraft }),
      });
      const body = (await res.json()) as OrderDetail | { error?: string };
      if (!res.ok) throw new Error(('error' in body && body.error) || 'No se pudieron guardar los comentarios.');
      const saved = body as OrderDetail;
      setOrder(saved);
      setCommentsDraft(saved.comments ?? '');
      setCommentsMessage({ type: 'success', text: 'Comentarios guardados.' });
    } catch (err) {
      setCommentsMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'No se pudieron guardar los comentarios.',
      });
    } finally {
      setSavingComments(false);
    }
  };

  const renderContent = () => {
    if (!order || !totals) return null;
    const originalIds = new Set(sealedItems.map((item) => item.id));
    const difference = round2(totals.previewTotal - order.originalTotal);
    const canModify = order.modificationBlockReason === null;
    const sameTotal = Number.isFinite(totals.previewTotal) && Math.round(totals.previewTotal * 100) === Math.round(order.originalTotal * 100);
    const canSubmit = hasChanges && draft.length > 0 && sameTotal && !submitting;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-h2 font-mono">Pedido #{order.orderNumber}</h1>
          <span className={BADGE_CLASS}>{STATUS_LABELS[order.status] ?? order.status}</span>
          <span className={BADGE_CLASS}>{PAYMENT_STATUS_LABELS[order.paymentStatus] ?? order.paymentStatus}</span>
          <span className="text-sm text-text-muted">{dateFmt.format(new Date(order.createdAt))}</span>
        </div>

        {modifySuccess && (
          <p role="status" aria-live="polite" className="rounded-lg border border-success/30 bg-success-bg px-4 py-3 text-sm text-success">
            {modifySuccess}
          </p>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <section className={`${CARD_CLASS} lg:col-span-2`} aria-labelledby="products-title">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 id="products-title" className="text-xs font-bold uppercase tracking-wide text-text-muted">
                Productos ({order.items.length})
              </h2>
              {!editing && canModify && (
                <button type="button" onClick={startEditing} className={BUTTON_PRIMARY_CLASS}>
                  Modificar productos
                </button>
              )}
            </div>

            {!editing && !canModify && (
              <p className="mb-3 text-sm text-text-muted">{order.modificationBlockReason}</p>
            )}

            {!editing && (
              <ul className="divide-y divide-dark-border rounded-lg border border-dark-border bg-dark-bg">
                {order.items.map((item, idx) => (
                  <li key={`${item.id ?? item.name}-${idx}`} className="flex justify-between gap-3 px-3 py-2 text-sm">
                    <span className="text-text-primary">
                      {item.quantity}× {item.name}
                      <span className={`ml-2 ${BADGE_CLASS}`}>{ORDER_ITEM_VARIANT_LABEL[getOrderItemVariant(item)]}</span>
                    </span>
                    <span className="whitespace-nowrap text-text-secondary">
                      {currency.format(unitPriceOf(item) * item.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {editing && (
              <div className="space-y-5">
                <div>
                  <h3 className="mb-2 text-sm font-semibold text-text-primary">Productos del pedido</h3>
                  {draft.length === 0 ? (
                    <p className="text-sm text-danger">El pedido debe conservar al menos un producto.</p>
                  ) : (
                    <ul className="divide-y divide-dark-border rounded-lg border border-dark-border bg-dark-bg">
                      {draft.map((line) => (
                        <li key={line.productId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                          <span className="text-text-primary">
                            {line.name}
                            {!originalIds.has(line.productId) && (
                              <span className={`ml-2 ${BADGE_CLASS}`}>Nuevo</span>
                            )}
                          </span>
                          <div className="flex items-center gap-3">
                            <label htmlFor={`qty-${line.productId}`} className="sr-only">
                              Cantidad de {line.name}
                            </label>
                            <input
                              id={`qty-${line.productId}`}
                              type="number"
                              min={1}
                              max={MAX_LINE_QUANTITY}
                              value={line.quantity}
                              onChange={(e) => setLineQuantity(line.productId, e.target.value)}
                              className={`${INPUT_CLASS} w-24`}
                            />
                            <span className="w-24 text-right whitespace-nowrap text-text-secondary">
                              {currency.format(unitPriceOf(line) * line.quantity)}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeLine(line.productId)}
                              aria-label={`Quitar ${line.name} del pedido`}
                              className={`${BUTTON_SECONDARY_CLASS} px-3 py-1 text-danger`}
                            >
                              Quitar
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {liveItems.length > 0 && (
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-text-primary">Aperturas en directo (no editables)</h3>
                    <ul className="divide-y divide-dark-border rounded-lg border border-dark-border bg-dark-bg">
                      {liveItems.map((item, idx) => (
                        <li key={`${item.id ?? item.name}-${idx}`} className="flex justify-between gap-3 px-3 py-2 text-sm text-text-secondary">
                          <span>
                            {item.quantity}× {item.name}
                          </span>
                          <span className="whitespace-nowrap">{currency.format(unitPriceOf(item) * item.quantity)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div>
                  <label htmlFor="product-search" className="mb-2 block text-sm font-semibold text-text-primary">
                    Añadir producto
                  </label>
                  <input
                    id="product-search"
                    type="search"
                    value={productQuery}
                    onChange={(e) => setProductQuery(e.target.value)}
                    placeholder="Buscar por nombre (mín. 2 letras)"
                    className={`${INPUT_CLASS} w-full`}
                    aria-describedby="product-search-status"
                  />
                  <p id="product-search-status" aria-live="polite" className="mt-2 text-xs text-text-muted">
                    {searching && 'Buscando...'}
                    {!searching && searchError && <span className="text-danger">{searchError}</span>}
                    {!searching && !searchError && productQuery.trim().length >= 2 && productResults.length === 0 && 'Sin resultados.'}
                  </p>
                  {productResults.length > 0 && (
                    <ul className="mt-2 divide-y divide-dark-border rounded-lg border border-dark-border bg-dark-bg">
                      {productResults.map((product) => (
                        <li key={product.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm">
                          <span className="text-text-primary">
                            {product.name}
                            <span className="ml-2 text-xs text-text-muted">
                              Stock: {product.stock} · {currency.format(unitPriceOf(product))}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => addProduct(product)}
                            aria-label={`Añadir ${product.name}`}
                            className={`${BUTTON_SECONDARY_CLASS} px-3 py-1`}
                          >
                            Añadir
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-dark-border bg-dark-bg p-4 text-sm space-y-1">
                  <p className="text-text-secondary">
                    Total actual: <strong className="text-text-primary">{currency.format(order.totalAmount)}</strong>
                  </p>
                  <p className="text-text-secondary">
                    Total original: <strong className="text-text-primary">{currency.format(order.originalTotal)}</strong>
                  </p>
                  <p className="text-text-secondary">
                    Nuevo total: <strong className="text-text-primary">{currency.format(totals.previewTotal)}</strong>
                    <span className="ml-2">
                      (diferencia respecto al original: {difference >= 0 ? '+' : ''}
                      {currency.format(difference)})
                    </span>
                  </p>
                  <p aria-live="polite" className={`text-xs ${sameTotal ? 'text-text-muted' : 'text-danger'}`}>
                    El nuevo total debe coincidir con el total original del pedido. El importe cobrado no se modifica.
                  </p>
                </div>

                {modifyError && (
                  <p role="alert" className="text-sm text-danger">
                    {modifyError}
                  </p>
                )}

                <div className="flex flex-wrap gap-3">
                  {!confirming ? (
                    <button type="button" onClick={() => setConfirming(true)} disabled={!canSubmit} className={BUTTON_PRIMARY_CLASS}>
                      Revisar cambios
                    </button>
                  ) : (
                    <button type="button" onClick={submitModification} disabled={!canSubmit} className={BUTTON_PRIMARY_CLASS}>
                      {submitting ? 'Guardando...' : 'Confirmar modificación'}
                    </button>
                  )}
                  {confirming && !submitting && (
                    <button type="button" onClick={() => setConfirming(false)} className={BUTTON_SECONDARY_CLASS}>
                      Volver a editar
                    </button>
                  )}
                  <button type="button" onClick={cancelEditing} disabled={submitting} className={BUTTON_SECONDARY_CLASS}>
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-1 border-t border-dark-border pt-4 text-sm text-text-secondary">
              <p>Envío: {currency.format(totals.shippingCost)}</p>
              <p className="font-semibold text-text-primary">Total del pedido: {currency.format(order.totalAmount)}</p>
            </div>
          </section>

          <section className={CARD_CLASS} aria-labelledby="comments-title">
            <h2 id="comments-title" className={SECTION_TITLE_CLASS}>
              Comentarios internos (solo admin)
            </h2>
            <label htmlFor="order-comments" className="sr-only">
              Comentarios internos del pedido
            </label>
            <textarea
              id="order-comments"
              value={commentsDraft}
              onChange={(e) => setCommentsDraft(e.target.value)}
              rows={6}
              maxLength={5000}
              className={`${INPUT_CLASS} w-full`}
              placeholder="Notas sobre modificaciones u otros detalles. No son visibles para el cliente."
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" onClick={saveComments} disabled={savingComments} className={BUTTON_PRIMARY_CLASS}>
                {savingComments ? 'Guardando...' : 'Guardar comentarios'}
              </button>
              <p role="status" aria-live="polite" className={`text-sm ${commentsMessage?.type === 'error' ? 'text-danger' : 'text-success'}`}>
                {commentsMessage?.text}
              </p>
            </div>
          </section>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <section className={CARD_CLASS} aria-labelledby="customer-title">
            <h2 id="customer-title" className={SECTION_TITLE_CLASS}>
              Cliente y envío
            </h2>
            <p className="flex items-center gap-1 font-semibold text-text-primary">
              <span>{order.fullName}</span>
              <CopyToClipboardButton value={order.fullName} label="el nombre" />
            </p>
            <p className="flex items-center gap-1 text-sm text-text-secondary">
              <span>{order.email}</span>
              <CopyToClipboardButton value={order.email} label="el correo electrónico" />
            </p>
            <p className="flex items-center gap-1 text-sm text-text-secondary">
              <span>{order.phone}</span>
              <CopyToClipboardButton value={order.phone} label="el teléfono" />
            </p>
            <div className="mt-3 flex items-start gap-1 text-sm leading-relaxed text-text-secondary">
              <p className="whitespace-pre-line">{formatShippingAddress(order)}</p>
              <CopyToClipboardButton value={formatShippingAddress(order)} label="la dirección" />
            </div>
            <p className="mt-3 text-xs text-text-muted">{order.userId ? 'Cliente registrado' : 'Pedido de invitado'}</p>
          </section>

          <section className={CARD_CLASS} aria-labelledby="payment-title">
            <h2 id="payment-title" className={SECTION_TITLE_CLASS}>
              Información de pago
            </h2>
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-text-secondary">Proveedor</dt>
                <dd className="font-medium text-text-primary">
                  {order.paymentProvider === 'redsys' ? 'Redsys' : order.paymentProvider === 'stripe' ? 'Stripe' : order.paymentProvider}
                </dd>
              </div>
              <div>
                <dt className="text-text-secondary">Estado de pago</dt>
                <dd className="font-medium text-text-primary">{PAYMENT_STATUS_LABELS[order.paymentStatus] ?? order.paymentStatus}</dd>
              </div>
              {order.paymentAmount !== null && (
                <div>
                  <dt className="text-text-secondary">Importe cobrado</dt>
                  <dd className="font-medium text-text-primary">{currency.format(order.paymentAmount)}</dd>
                </div>
              )}
              {order.redsysOrderId && (
                <div>
                  <dt className="text-text-secondary">N.º Redsys</dt>
                  <dd className="font-mono text-text-primary">{order.redsysOrderId}</dd>
                </div>
              )}
              {order.redsysTransactionId && (
                <div>
                  <dt className="text-text-secondary">Ref. Transacción</dt>
                  <dd className="break-all font-mono text-xs text-text-primary">{order.redsysTransactionId}</dd>
                </div>
              )}
              {order.redsysAuthCode && (
                <div>
                  <dt className="text-text-secondary">Código Auth</dt>
                  <dd className="font-mono text-text-primary">{order.redsysAuthCode}</dd>
                </div>
              )}
              {order.paymentPaidAt && (
                <div>
                  <dt className="text-text-secondary">Pagado el</dt>
                  <dd className="text-text-primary">{dateFmt.format(new Date(order.paymentPaidAt))}</dd>
                </div>
              )}
            </dl>
          </section>

          <section className={CARD_CLASS} aria-labelledby="shipment-title">
            <h2 id="shipment-title" className={SECTION_TITLE_CLASS}>
              Envío agrupado
            </h2>
            {order.shippingMode !== 'GROUPED' ? (
              <p className="text-sm text-text-muted">Este pedido no usa envío agrupado.</p>
            ) : !order.shipment ? (
              <p className="text-sm font-semibold text-premium-gold">
                En espera de agrupación: el cliente aún no ha solicitado el envío.
              </p>
            ) : (
              <div className="space-y-2 text-sm">
                <p className="font-semibold text-text-primary">
                  Envío #{order.shipment.shipmentNumber} — {PAYMENT_STATUS_LABELS[order.shipment.paymentStatus] ?? order.shipment.paymentStatus}
                </p>
                <p className="text-text-secondary">
                  Mercancía combinada: {currency.format(order.shipment.merchandiseTotal)} · Gasto de envío:{' '}
                  {currency.format(order.shipment.shippingCost)}
                </p>
                <p className="text-text-secondary">
                  Pedidos incluidos:{' '}
                  {order.shipment.orders.map((o, idx) => (
                    <span key={o.id} className="font-mono text-text-primary">
                      #{o.orderNumber}
                      {idx < order.shipment!.orders.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </p>
              </div>
            )}
          </section>
        </div>

        <section className={CARD_CLASS} aria-labelledby="history-title">
          <h2 id="history-title" className={SECTION_TITLE_CLASS}>
            Historial de modificaciones ({order.modifications.length})
          </h2>
          {order.modifications.length === 0 ? (
            <p className="text-sm text-text-muted">Este pedido no ha sido modificado.</p>
          ) : (
            <ol className="space-y-3">
              {order.modifications.map((modification) => (
                <li key={modification.id} className="rounded-lg border border-dark-border bg-dark-bg p-3 text-sm">
                  <p className="font-semibold text-text-primary">{dateFmt.format(new Date(modification.createdAt))}</p>
                  <p className="text-xs text-text-muted">Realizado por: {modification.actor.replace(/^admin:/, '')}</p>
                  <p className="text-text-secondary">
                    Antes: {summarizeItems(modification.previousItems)} ({currency.format(modification.previousTotal)})
                  </p>
                  <p className="text-text-secondary">
                    Después: {summarizeItems(modification.newItems)} ({currency.format(modification.newTotal)})
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    );
  };

  return (
    <>
      <AdminNav />
      <div className="min-h-screen bg-dark-bg">
        <div className="container-custom section">
          <nav aria-label="Navegación de pedido" className="mb-6">
            <Link href="/admin/orders" className="text-sm text-text-secondary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold rounded">
              ← Volver a pedidos
            </Link>
          </nav>
          {loading && <p role="status" className="text-text-muted">Cargando pedido...</p>}
          {!loading && loadError && (
            <p role="alert" className="text-danger">
              {loadError}
            </p>
          )}
          {!loading && !loadError && renderContent()}
        </div>
      </div>
    </>
  );
}
