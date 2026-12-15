/**
 * B2B order pricing — pure, side-effect-free and shared by the customer cart
 * flow (`POST /api/b2b/orders`) and the admin manual order flow.
 *
 * All arithmetic is done in integer euro cents so totals never drift:
 *   unit price (net)  = b2bNetPrice(product.b2bPrice)            → cents
 *   line gross        = unit × quantity
 *   line discount     = round(line gross × discount% / 100)
 *   line total        = line gross − line discount
 *   subtotal          = Σ line totals
 *   taxable base      = subtotal + shipping (shipping follows the main supply's VAT)
 *   IVA               = round(taxable base × vatRate)
 *   recargo (RE)      = round(taxable base × surchargeRate)   (0 unless the customer
 *                        is under "Recargo de Equivalencia")
 *   total             = taxable base + IVA + RE
 *
 * Catalog prices are always server-controlled. Admin-only custom lines accept
 * a net unit price and are stored solely in the order snapshot.
 */

import type { B2bOrderLineSnapshot, B2bProductVariant } from '@/types';
import { B2B_IVA_RATE, b2bNetPrice } from './company';
import { b2bLineKey, getB2bVariant, isB2bVariant, type B2bVariantProduct } from './variants';

export const B2B_MAX_QTY_PER_LINE = 999;
export const B2B_MAX_LINES = 100;
export const B2B_MAX_SHIPPING_COST = 10_000;
export const B2B_MAX_CUSTOM_PRICE = 10_000;
export const B2B_MAX_CUSTOM_NAME_LENGTH = 200;

export interface PricingProduct extends B2bVariantProduct {
  id: string;
  name: string;
  slug: string;
  language: string;
  imageUrl: string | null;
  type?: string | null;
  b2bPrice: number | null;
  visible: boolean;
}

interface CatalogOrderLineInput {
  custom?: false;
  productId: string;
  variant?: B2bProductVariant;
  quantity: number;
  /** 0–100, max 2 decimals. Only honoured for admin-created orders. */
  discountPercent: number;
  /** Admin-only: pre-order for incoming stock (no stock check, no inventory debit). */
  preorder?: boolean;
}

export type OrderLineInput = CatalogOrderLineInput | {
  custom: true;
  productId: '';
  name: string;
  unitPriceEur: number;
  quantity: number;
  discountPercent: number;
  variant?: never;
  preorder?: never;
};

export type PricingRejectionReason = 'unavailable' | 'no_price' | 'insufficient_stock';

export interface PricingRejection {
  productId: string;
  reason: PricingRejectionReason;
  variant?: B2bProductVariant;
  /** Units currently in stock for the rejected variant (only for `insufficient_stock`). */
  available?: number;
}

export interface PricingResult {
  items: B2bOrderLineSnapshot[];
  rejections: PricingRejection[];
  subtotal: number;
  discountTotal: number;
  shippingCost: number;
  vatRate: number;
  ivaAmount: number;
  surchargeRate: number;
  surchargeAmount: number;
  total: number;
}

export const toCents = (eur: number): number => Math.round(eur * 100);
export const fromCents = (cents: number): number => cents / 100;

function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
}

/**
 * Parse and validate raw line input.
 *  - lenient (customer cart): invalid lines are dropped, duplicates merged.
 *  - strict (admin): any invalid line / duplicate is reported as an error.
 */
export function parseOrderLines(
  raw: unknown,
  opts: { strict: boolean; allowDiscount: boolean; allowPreorder?: boolean; allowCustom?: boolean }
): { lines: OrderLineInput[]; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(raw) || raw.length === 0) {
    return { lines: [], errors: ['El pedido no contiene productos.'] };
  }
  if (raw.length > B2B_MAX_LINES) {
    return { lines: [], errors: [`El pedido supera el máximo de ${B2B_MAX_LINES} líneas.`] };
  }

  const merged = new Map<string, OrderLineInput>();
  raw.forEach((entry, index) => {
    const label = `Línea ${index + 1}`;
    if (!entry || typeof entry !== 'object') {
      errors.push(`${label}: formato inválido.`);
      return;
    }
    const r = entry as Record<string, unknown>;
    const productId = typeof r.productId === 'string' ? r.productId.trim() : '';
    const quantity =
      typeof r.quantity === 'number' ? r.quantity : Number(r.quantity);
    const variant = r.variant === undefined ? 'SEALED' : r.variant;
    if (!isB2bVariant(variant)) {
      errors.push(`${label}: variante inválida.`);
      return;
    }

    if (r.custom !== undefined && typeof r.custom !== 'boolean') {
      errors.push(`${label}: el indicador de artículo personalizado no es válido.`);
      return;
    }
    if (r.custom !== true && (!productId || productId.length > 64)) {
      errors.push(`${label}: producto inválido.`);
      return;
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > B2B_MAX_QTY_PER_LINE) {
      errors.push(`${label}: la cantidad debe ser un entero entre 1 y ${B2B_MAX_QTY_PER_LINE}.`);
      return;
    }

    let discountPercent = 0;
    if (opts.allowDiscount && r.discountPercent !== undefined && r.discountPercent !== null && r.discountPercent !== '') {
      const d = typeof r.discountPercent === 'number' ? r.discountPercent : Number(r.discountPercent);
      if (!Number.isFinite(d) || d < 0 || d > 100 || !hasAtMostTwoDecimals(d)) {
        errors.push(`${label}: el descuento debe estar entre 0 y 100 (máx. 2 decimales).`);
        return;
      }
      discountPercent = d;
    }

    if (r.custom === true) {
      if (!opts.allowCustom) {
        errors.push(`${label}: solo el administrador puede añadir artículos personalizados.`);
        return;
      }
      const name = typeof r.name === 'string' ? r.name.trim() : '';
      if (!name || name.length > B2B_MAX_CUSTOM_NAME_LENGTH || /[\u0000-\u001f\u007f]/.test(name)) {
        errors.push(`${label}: indica un nombre válido (máx. ${B2B_MAX_CUSTOM_NAME_LENGTH} caracteres).`);
        return;
      }
      const price = r.unitPriceEur;
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price > B2B_MAX_CUSTOM_PRICE || !hasAtMostTwoDecimals(price)) {
        errors.push(`${label}: el precio sin IVA debe ser mayor que 0 y hasta ${B2B_MAX_CUSTOM_PRICE} € (máx. 2 decimales).`);
        return;
      }
      if (productId || r.variant !== undefined || r.preorder === true) {
        errors.push(`${label}: un artículo personalizado no puede estar vinculado al catálogo ni a preventa.`);
        return;
      }
      merged.set(`custom:${index}`, { custom: true, productId: '', name, unitPriceEur: price, quantity, discountPercent });
      return;
    }

    let preorder = false;
    if (opts.allowPreorder && r.preorder !== undefined && r.preorder !== null) {
      if (typeof r.preorder !== 'boolean') {
        errors.push(`${label}: el indicador de preventa no es válido.`);
        return;
      }
      preorder = r.preorder;
    }

    const key = b2bLineKey(productId, variant);
    const prev = merged.get(key);
    if (prev) {
      if (opts.strict) {
        errors.push(`${label}: producto duplicado; ajusta la cantidad de la línea existente.`);
        return;
      }
      const quantitySum = prev.quantity + quantity;
      if (quantitySum > B2B_MAX_QTY_PER_LINE) {
        errors.push(`${label}: cantidad total excesiva.`);
        return;
      }
      merged.set(key, { ...prev, quantity: quantitySum });
      return;
    }
    merged.set(key, { productId, variant, quantity, discountPercent, ...(preorder && { preorder: true }) });
  });

  const lines = Array.from(merged.values());
  if (lines.length === 0 && errors.length === 0) {
    errors.push('Ninguna línea del pedido es válida.');
  }
  return { lines, errors };
}

/** Validate a client-supplied shipping cost (net, EUR). Returns cents or an error. */
export function parseShippingCost(raw: unknown): { cents: number } | { error: string } {
  if (raw === undefined || raw === null || raw === '') return { cents: 0 };
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > B2B_MAX_SHIPPING_COST) {
    return { error: `Los gastos de envío deben estar entre 0 y ${B2B_MAX_SHIPPING_COST} €.` };
  }
  if (!hasAtMostTwoDecimals(value)) {
    return { error: 'Los gastos de envío admiten como máximo 2 decimales.' };
  }
  return { cents: toCents(value) };
}

/**
 * Price validated lines against canonical product data. Products that are
 * missing, hidden or lack a wholesale price are returned as rejections.
 */
export function priceB2bOrder(
  lines: OrderLineInput[],
  products: Map<string, PricingProduct>,
  opts: { shippingCostCents?: number; vatRate?: number; surchargeRate?: number } = {}
): PricingResult {
  const vatRate = opts.vatRate ?? B2B_IVA_RATE;
  const vatBasisPoints = Math.round(vatRate * 10_000);
  const surchargeRate = opts.surchargeRate ?? 0;
  const surchargeBasisPoints = Math.round(surchargeRate * 10_000);
  const shippingCents = opts.shippingCostCents ?? 0;

  const items: B2bOrderLineSnapshot[] = [];
  const rejections: PricingResult['rejections'] = [];
  let subtotalCents = 0;
  let discountCents = 0;

  for (const line of lines) {
    let snapshot: Pick<B2bOrderLineSnapshot, 'productId' | 'name' | 'sku' | 'language' | 'variant' | 'imageUrl' | 'custom' | 'preorder'>;
    let unitCents: number;
    if (line.custom) {
      unitCents = toCents(line.unitPriceEur);
      snapshot = { custom: true, productId: '', name: line.name, sku: null, language: null, variant: null, imageUrl: null };
    } else {
      const product = products.get(line.productId);
      const variant = line.variant ?? 'SEALED';
      if (!product || !product.visible) {
        rejections.push({ productId: line.productId, variant, reason: 'unavailable' });
        continue;
      }
      const selected = getB2bVariant(product, variant);
      if (selected.price === null || !Number.isFinite(selected.price) || selected.price <= 0) {
        rejections.push({ productId: line.productId, variant, reason: 'no_price' });
        continue;
      }

      if (!Number.isInteger(line.quantity) || line.quantity < 1) {
        rejections.push({ productId: line.productId, variant, reason: 'insufficient_stock' });
        continue;
      }
      if (!line.preorder && (!Number.isInteger(selected.stock) || selected.stock < line.quantity)) {
        rejections.push({ productId: line.productId, variant, reason: 'insufficient_stock', available: Math.max(0, Math.floor(Number(selected.stock) || 0)) });
        continue;
      }
      unitCents = toCents(b2bNetPrice(selected.price));
      snapshot = {
        productId: product.id,
        name: product.name,
        sku: product.slug,
        language: product.language,
        variant,
        imageUrl: product.imageUrl,
        ...(line.preorder && { preorder: true }),
      };
    }
    const grossCents = unitCents * line.quantity;
    const percentBasisPoints = Math.round(line.discountPercent * 100);
    const lineDiscountCents = Math.round((grossCents * percentBasisPoints) / 10_000);
    const lineCents = grossCents - lineDiscountCents;

    subtotalCents += lineCents;
    discountCents += lineDiscountCents;

    items.push({
      ...snapshot,
      quantity: line.quantity,
      unitPriceEur: fromCents(unitCents),
      discountPercent: line.discountPercent,
      discountAmountEur: fromCents(lineDiscountCents),
      vatRate,
      lineTotal: fromCents(lineCents),
    });
  }

  const baseCents = subtotalCents + shippingCents;
  const ivaCents = Math.round((baseCents * vatBasisPoints) / 10_000);
  const surchargeCents = Math.round((baseCents * surchargeBasisPoints) / 10_000);

  return {
    items,
    rejections,
    subtotal: fromCents(subtotalCents),
    discountTotal: fromCents(discountCents),
    shippingCost: fromCents(shippingCents),
    vatRate,
    ivaAmount: fromCents(ivaCents),
    surchargeRate,
    surchargeAmount: fromCents(surchargeCents),
    total: fromCents(baseCents + ivaCents + surchargeCents),
  };
}
