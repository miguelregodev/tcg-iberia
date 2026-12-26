import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { deleteFromSupabaseStorage } from '@/lib/supabase-storage';
import { deleteFromR2, extractR2KeyFromUrl } from '@/lib/r2';
import * as Sentry from '@sentry/nextjs';
import { dispatchStockAlertsForProduct } from '@/lib/stock-alerts';
import { dispatchB2bStockAlerts } from '@/lib/b2b/stock-alerts';
import { parseB2bPrice, parseStock } from '@/lib/b2b/product-input';
import { auditInventoryAdjustment } from '@/lib/b2b/inventory';
import { getAdminActor } from '@/lib/b2b/admin-auth';
import { B2bServiceError, b2bErrorResponse } from '@/lib/b2b/errors';
import { requireAssignableTcg } from '@/lib/products/admin-tcg';
import { is3DProductType } from '@/lib/products/categories';

function isAuthenticated(request: NextRequest): boolean {
  const cookie = request.cookies.get('tcg_admin_auth');
  return !!cookie;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const is3D = is3DProductType(body.type);
    const previous = await db.product.findUnique({
      where: { id },
      select: { id: true, stock: true, noShrinkStock: true, tcgId: true },
    });

    if (!previous) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    const nextStock = parseStock(body.stock);
    const nextNoShrinkStock = body.noShrinkStock === undefined ? previous.noShrinkStock : parseStock(body.noShrinkStock);
    const product = await db.$transaction(async (tx) => {
    const tcgId = body.tcgId === undefined ? undefined : await requireAssignableTcg(tx, body.tcgId, previous.tcgId);
    if ((body.expectedStock !== undefined && parseStock(body.expectedStock) !== previous.stock) ||
        (body.expectedNoShrinkStock !== undefined && parseStock(body.expectedNoShrinkStock) !== previous.noShrinkStock)) {
      throw new B2bServiceError('El stock ha cambiado. Recarga el producto antes de guardar.', 409);
    }
    const updated = await tx.product.update({
      where: { id, stock: previous.stock, noShrinkStock: previous.noShrinkStock },
      data: {
        tcgId,
        name: body.name,
        description: body.description,
        price: parseFloat(body.price),
        discountPercentage: body.discountPercentage ? parseFloat(body.discountPercentage) : null,
        liveOpeningPrice: !is3D && body.liveOpeningPrice ? parseFloat(body.liveOpeningPrice) : null,
        b2bPrice:
          body.b2bPrice === undefined
            ? undefined
            : body.b2bPrice === null || body.b2bPrice === ''
              ? null
              : parseB2bPrice(body.b2bPrice),
        b2bPriceNoShrink: body.b2bPriceNoShrink === undefined ? undefined : parseB2bPrice(body.b2bPriceNoShrink),
        noShrinkStock: nextNoShrinkStock,
        notes: body.notes || null,
        type: body.type || null,
        releaseDate: body.releaseDate ? new Date(body.releaseDate) : null,
        stock: nextStock,
        imageUrl: body.imageUrl,
        language: is3D ? 'NONE' : body.language || 'ENGLISH',
        priority: body.priority !== undefined ? parseInt(body.priority) : undefined,
        visible: body.visible,
        weightGrams: body.weightGrams ? parseInt(body.weightGrams) : null,
        lengthCm: body.lengthCm ? parseFloat(body.lengthCm) : null,
        widthCm: body.widthCm ? parseFloat(body.widthCm) : null,
        heightCm: body.heightCm ? parseFloat(body.heightCm) : null,
      },
    });
    await auditInventoryAdjustment(tx, id, previous, updated, getAdminActor());
    return updated;
    });

    if (product.stock > 0 || product.noShrinkStock > 0) await dispatchB2bStockAlerts(product.id);

    // Trigger retail alerts only when product transitions from out-of-stock to available.
    if (previous.stock === 0 && nextStock > 0) {
      try {
        await dispatchStockAlertsForProduct(product.id);
      } catch (error) {
        Sentry.captureException(error, {
          tags: {
            module: 'admin_products_api',
            action: 'dispatch_stock_alerts',
          },
          extra: {
            productId: product.id,
            previousStock: previous.stock,
            nextStock,
          },
        });
      }
    }

    return NextResponse.json(product);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return NextResponse.json({ error: 'El stock ha cambiado. Recarga el producto.' }, { status: 409 });
    }
    return b2bErrorResponse(error, 'update_product');
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const existing = await db.product.findUnique({ where: { id } });
    if (existing?.imageUrl) {
      try {
        const r2Key = extractR2KeyFromUrl(existing.imageUrl);
        if (r2Key) {
          await deleteFromR2(r2Key);
        } else {
          await deleteFromSupabaseStorage(existing.imageUrl);
        }
      } catch (err) {
        console.warn('Failed to delete image from storage:', err);
      }
    }

    await db.product.delete({
      where: { id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to delete product' },
      { status: 500 }
    );
  }
}