import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { wholesaleCatalogVisibility } from '@/lib/b2b/catalog';
import { b2bNetPrice } from '@/lib/b2b/company';
import { b2bErrorResponse, B2bServiceError, readJsonBody } from '@/lib/b2b/errors';
import { getActiveB2bCustomer } from '@/lib/b2b/session';
import { subscribeToB2bStock } from '@/lib/b2b/stock-alerts';
import { availableB2bVariants, lowestB2bPrice } from '@/lib/b2b/variants';

const productSummary = {
  id: true, name: true, slug: true, imageUrl: true,
  b2bPrice: true, b2bPriceNoShrink: true, stock: true, noShrinkStock: true,
} satisfies Prisma.ProductSelect;
const privateHeaders = { 'Cache-Control': 'private, no-store' };

function toSavedProduct({ b2bPrice, b2bPriceNoShrink, stock, noShrinkStock, ...product }: Prisma.ProductGetPayload<{ select: typeof productSummary }>) {
  const variants = {
    b2bPrice: b2bPrice === null ? null : b2bNetPrice(Number(b2bPrice)),
    b2bPriceNoShrink: b2bPriceNoShrink === null ? null : b2bNetPrice(Number(b2bPriceNoShrink)),
    stock,
    noShrinkStock,
  };
  return {
    ...product,
    price: lowestB2bPrice(variants),
    stock: availableB2bVariants(variants).reduce((total, option) => total + option.stock, 0),
  };
}

function unauthorized() {
  return NextResponse.json({ error: 'No autorizado.' }, { status: 401 });
}

export async function GET(request: NextRequest) {
  try {
    const customer = await getActiveB2bCustomer(request);
    if (!customer) return unauthorized();
    const productId = request.nextUrl.searchParams.get('productId');
    if (productId) {
      const favorite = await db.b2bFavorite.findUnique({
        where: { customerId_productId: { customerId: customer.id, productId } },
        select: { productId: true },
      });
      return NextResponse.json({ isFavorited: !!favorite }, { headers: privateHeaders });
    }

    const [favorites, alerts] = await Promise.all([
      db.b2bFavorite.findMany({
        where: { customerId: customer.id, product: wholesaleCatalogVisibility },
        select: { product: { select: productSummary } },
        orderBy: { createdAt: 'desc' },
      }),
      db.b2bStockAlert.findMany({
        where: {
          customerId: customer.id,
          status: { in: ['PENDING', 'SENDING'] },
          product: { visible: true, tcg: { active: true } },
        },
        select: { createdAt: true, status: true, product: { select: productSummary } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return NextResponse.json({
      favorites: favorites.map(({ product }) => ({ product: toSavedProduct(product) })),
      alerts: alerts.map(({ product, ...alert }) => ({ ...alert, product: toSavedProduct(product) })),
    }, { headers: privateHeaders });
  } catch (error) {
    return b2bErrorResponse(error, 'list_saved_products');
  }
}

export async function POST(request: NextRequest) {
  try {
    const customer = await getActiveB2bCustomer(request);
    if (!customer) return unauthorized();
    const { productId, kind } = await readJsonBody(request);
    if (typeof productId !== 'string' || !productId.trim()) throw new B2bServiceError('Producto obligatorio.', 400);

    if (kind !== undefined) {
      if (kind !== 'stock-alert') throw new B2bServiceError('Tipo de solicitud no válido.', 400);
      return NextResponse.json(await subscribeToB2bStock(customer.id, productId));
    }

    const product = await db.product.findFirst({
      where: { id: productId, ...wholesaleCatalogVisibility },
      select: { id: true },
    });
    if (!product) throw new B2bServiceError('Producto no disponible en el catálogo B2B.', 404);

    await db.b2bFavorite.createMany({ data: [{ customerId: customer.id, productId }], skipDuplicates: true });
    return NextResponse.json({ success: true });
  } catch (error) {
    return b2bErrorResponse(error, 'save_product');
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const customer = await getActiveB2bCustomer(request);
    if (!customer) return unauthorized();
    const productId = request.nextUrl.searchParams.get('productId');
    const kind = request.nextUrl.searchParams.get('kind');
    if (!productId) throw new B2bServiceError('Producto obligatorio.', 400);

    const key = { customerId: customer.id, productId };
    if (kind !== null) {
      if (kind !== 'stock-alert') throw new B2bServiceError('Tipo de solicitud no válido.', 400);
      const cancelled = await db.b2bStockAlert.updateMany({
        where: { ...key, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      if (!cancelled.count) throw new B2bServiceError('La alerta ya no se puede cancelar. Recarga la página.', 409);
    } else {
      await db.b2bFavorite.deleteMany({ where: key });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return b2bErrorResponse(error, 'remove_saved_product');
  }
}
