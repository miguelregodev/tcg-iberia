import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/b2b/admin-auth';
import { B2bServiceError, b2bErrorResponse } from '@/lib/b2b/errors';
import { canonicalTcgSlug, TCG_SLUG_PATTERN } from '@/lib/products/catalog-filters';

export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json(await db.tcg.findMany({ orderBy: { name: 'asc' } }));
  } catch (error) {
    return b2bErrorResponse(error, 'list_tcgs');
  }
}

export async function POST(request: NextRequest) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await request.json();
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const slug = typeof body?.slug === 'string' ? body.slug.trim() : '';
    if (!name || name.length > 100 || slug.length > 100 || !TCG_SLUG_PATTERN.test(slug)) {
      throw new B2bServiceError('Indica un nombre y un slug válido (minúsculas, números y guiones).', 400);
    }
    const canonicalSlug = canonicalTcgSlug(slug);
    if (slug !== canonicalSlug) {
      throw new B2bServiceError(`Este slug está reservado. Usa «${canonicalSlug}».`, 409);
    }
    return NextResponse.json(await db.tcg.create({ data: { name, slug } }), { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Ya existe un juego con este slug.' }, { status: 409 });
    }
    return b2bErrorResponse(error, 'create_tcg');
  }
}

export async function PATCH(request: NextRequest) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await request.json();
    if (typeof body?.id !== 'string' || !body.id || typeof body.active !== 'boolean') {
      throw new B2bServiceError('Indica un juego y su nuevo estado.', 400);
    }
    const game = await db.tcg.update({ where: { id: body.id }, data: { active: body.active } });
    return NextResponse.json(game);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return NextResponse.json({ error: 'Juego no encontrado.' }, { status: 404 });
    }
    return b2bErrorResponse(error, 'update_tcg');
  }
}
