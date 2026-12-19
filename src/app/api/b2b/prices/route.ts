/**
 * GET /api/b2b/prices?ids=id1,id2,id3
 *
 * Returns the wholesale price map (VAT excluded) for the requested product IDs. Only ACTIVE
 * B2B sessions receive data — anonymous or non-active callers get 401/403.
 *
 * Response:
 *   { prices: { [productId]: { b2bPrice: number|null } } }
 *
 * The endpoint intentionally accepts a batch of IDs so a product listing page
 * can fetch every override in a single round-trip.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getActiveB2bCustomer } from '@/lib/b2b/session';
import { b2bNetPrice } from '@/lib/b2b/company';
import { b2bErrorResponse } from '@/lib/b2b/errors';

const MAX_IDS = 200;

export async function GET(request: NextRequest) {
  const customer = await getActiveB2bCustomer(request);
  if (!customer) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const raw = url.searchParams.get('ids') ?? '';
  const ids = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, MAX_IDS);

  if (ids.length === 0) {
    return NextResponse.json({ prices: {} });
  }

  try {
    const rows = await db.product.findMany({
      where: { id: { in: ids }, visible: true, tcg: { active: true } },
      select: { id: true, b2bPrice: true, b2bPriceNoShrink: true, stock: true, noShrinkStock: true },
    });

    const prices: Record<string, { b2bPrice: number | null; b2bPriceNoShrink: number | null; stock: number; noShrinkStock: number }> = {};
    for (const r of rows) {
      prices[r.id] = {
        b2bPrice: r.b2bPrice ? b2bNetPrice(Number(r.b2bPrice)) : null,
        b2bPriceNoShrink: r.b2bPriceNoShrink ? b2bNetPrice(Number(r.b2bPriceNoShrink)) : null,
        stock: r.stock,
        noShrinkStock: r.noShrinkStock,
      };
    }
    return NextResponse.json({ prices }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return b2bErrorResponse(error, 'load_variant_prices');
  }
}
