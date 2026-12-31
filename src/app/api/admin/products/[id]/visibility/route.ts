import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import * as Sentry from '@sentry/nextjs';

function isAuthenticated(request: NextRequest): boolean {
  const cookie = request.cookies.get('tcg_admin_auth');
  return !!cookie;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const visible = (body as { visible?: unknown } | null)?.visible;
  if (typeof visible !== 'boolean') {
    return NextResponse.json({ error: '`visible` must be a boolean' }, { status: 400 });
  }

  try {
    const product = await db.product.update({
      where: { id },
      data: { visible },
      select: { id: true, visible: true },
    });
    return NextResponse.json({ success: true, product });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }
    Sentry.captureException(error, {
      tags: { module: 'admin_products_visibility_api', action: 'patch_visibility' },
      extra: { productId: id },
    });
    return NextResponse.json({ error: 'Failed to update product visibility' }, { status: 500 });
  }
}
