import { db } from '@/lib/db';
import { NextRequest, NextResponse } from 'next/server';
import { parseB2bPrice, parseStock } from '@/lib/b2b/product-input';
import { auditInventoryAdjustment } from '@/lib/b2b/inventory';
import { getAdminActor } from '@/lib/b2b/admin-auth';
import { b2bErrorResponse } from '@/lib/b2b/errors';
import { requireAssignableTcg } from '@/lib/products/admin-tcg';
import { is3DProductType } from '@/lib/products/categories';

function isAuthenticated(request: NextRequest): boolean {
  const cookie = request.cookies.get('tcg_admin_auth');
  return !!cookie;
}

export async function GET(request: NextRequest) {
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const products = await db.product.findMany({
      orderBy: { createdAt: 'desc' },
      include: { tcg: { select: { name: true, slug: true } } },
    });
    return NextResponse.json(products);
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to fetch products' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const is3D = is3DProductType(body.type);
    const slug = body.name
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '-');

    const product = await db.$transaction(async (tx) => {
    const tcgId = await requireAssignableTcg(tx, body.tcgId);
    const created = await tx.product.create({
      data: {
        tcgId,
        name: body.name,
        slug,
        description: body.description,
        price: parseFloat(body.price),
        discountPercentage: body.discountPercentage ? parseFloat(body.discountPercentage) : null,
        liveOpeningPrice: !is3D && body.liveOpeningPrice ? parseFloat(body.liveOpeningPrice) : null,
        b2bPrice: parseB2bPrice(body.b2bPrice ?? null),
        b2bPriceNoShrink: parseB2bPrice(body.b2bPriceNoShrink ?? null),
        noShrinkStock: parseStock(body.noShrinkStock ?? 0),
        notes: body.notes || null,
        type: body.type || null,
        releaseDate: body.releaseDate ? new Date(body.releaseDate) : null,
        stock: parseStock(body.stock),
        imageUrl: body.imageUrl,
        language: is3D ? 'NONE' : body.language || 'ENGLISH',
        priority: body.priority !== undefined ? parseInt(body.priority) : 999,
        visible: body.visible ?? true,
        weightGrams: body.weightGrams ? parseInt(body.weightGrams) : null,
        lengthCm: body.lengthCm ? parseFloat(body.lengthCm) : null,
        widthCm: body.widthCm ? parseFloat(body.widthCm) : null,
        heightCm: body.heightCm ? parseFloat(body.heightCm) : null,
      },
    });
    await auditInventoryAdjustment(tx, created.id, { stock: 0, noShrinkStock: 0 }, created, getAdminActor());
    return created;
    });

    return NextResponse.json(product, { status: 201 });
  } catch (error) {
    return b2bErrorResponse(error, 'create_product');
  }
}