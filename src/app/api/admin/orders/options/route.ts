import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { captureServerError } from '@/lib/observability/sentry';

export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const search = request.nextUrl.searchParams.get('search')?.trim() ?? '';
  const type = request.nextUrl.searchParams.get('type');
  if (search.length > 100 || !['customers', 'products'].includes(type ?? '')) {
    return NextResponse.json({ error: 'Búsqueda inválida.' }, { status: 400 });
  }

  try {
    if (type === 'customers') {
      const customers = await db.user.findMany({
        where: { email: { contains: search, mode: 'insensitive' } },
        orderBy: { email: 'asc' },
        take: 20,
        select: {
          id: true, email: true, fullName: true, phone: true, addressLine: true,
          postalCode: true, city: true, locality: true, province: true,
        },
      });
      return NextResponse.json(customers);
    }

    const products = await db.product.findMany({
      where: { name: { contains: search, mode: 'insensitive' } },
      orderBy: { name: 'asc' },
      take: 20,
      select: { id: true, name: true, price: true, liveOpeningPrice: true, discountPercentage: true, stock: true },
    });
    return NextResponse.json(products.map((product) => ({
      ...product,
      price: Number(product.price),
      liveOpeningPrice: product.liveOpeningPrice === null ? null : Number(product.liveOpeningPrice),
      discountPercentage: product.discountPercentage === null ? null : Number(product.discountPercentage),
    })));
  } catch (error) {
    captureServerError({ error, module: 'admin_order_options_api', request });
    return NextResponse.json({ error: 'No se pudo realizar la búsqueda.' }, { status: 500 });
  }
}
