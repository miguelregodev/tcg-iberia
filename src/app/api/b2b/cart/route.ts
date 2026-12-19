import { NextRequest, NextResponse } from 'next/server';
import { getActiveB2bCustomer } from '@/lib/b2b/session';
import { b2bErrorResponse, readJsonBody } from '@/lib/b2b/errors';
import { loadPricingProducts, surchargeRateFor } from '@/lib/b2b/orders';
import { parseOrderLines, priceB2bOrder } from '@/lib/b2b/pricing';
import { getB2bVariant } from '@/lib/b2b/variants';

export async function POST(request: NextRequest) {
  const customer = await getActiveB2bCustomer(request);
  if (!customer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await readJsonBody(request);
    const parsed = parseOrderLines(body.items, { strict: false, allowDiscount: false });
    if (parsed.errors.length) return NextResponse.json({ error: parsed.errors[0] }, { status: 400 });
    const products = await loadPricingProducts(parsed.lines.map((l) => l.productId));
    const pricing = priceB2bOrder(parsed.lines, products, { surchargeRate: surchargeRateFor(customer) });
    const items = pricing.items.map((item) => ({
      ...item,
      stock: getB2bVariant(products.get(item.productId)!, item.variant ?? 'SEALED').stock,
    }));
    if (pricing.rejections.length) {
      // Valid lines are returned alongside the rejections so the cart can flag only the problematic ones.
      return NextResponse.json({
        error: 'Hay productos sin precio o sin stock suficiente en el carrito.',
        rejections: pricing.rejections,
        items,
      }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json({ pricing, items }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return b2bErrorResponse(error, 'validate_cart');
  }
}
