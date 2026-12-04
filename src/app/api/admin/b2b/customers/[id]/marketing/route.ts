import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { isAdminAuthenticated, getAdminActor } from '@/lib/b2b/admin-auth';
import { b2bErrorResponse, readJsonBody } from '@/lib/b2b/errors';
import { changeMarketingPreference } from '@/lib/b2b/marketing-preferences';

interface Context { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, context: Context) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const { id } = await context.params;
    const cursor = request.nextUrl.searchParams.get('cursor');
    if (cursor && !/^[a-zA-Z0-9_-]{1,64}$/.test(cursor)) {
      return NextResponse.json({ error: 'Cursor no válido.' }, { status: 400 });
    }
    const customer = await db.b2bCustomer.findUnique({
      where: { id },
      select: { marketingEmailsEnabled: true, marketingSubscribedAt: true, marketingUnsubscribedAt: true,
        marketingChangedAt: true, marketingChangeSource: true,
        marketingPreferences: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 101,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        } },
    });
    if (!customer) return NextResponse.json({ error: 'Cliente no encontrado.' }, { status: 404 });
    const events = customer.marketingPreferences.slice(0, 100);
    return NextResponse.json({ ...customer, marketingPreferences: events,
      nextCursor: customer.marketingPreferences.length > 100 ? events[events.length - 1].id : null });
  } catch (error) {
    return b2bErrorResponse(error, 'marketing_preferences');
  }
}

export async function PUT(request: NextRequest, context: Context) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    await changeMarketingPreference((await context.params).id, await readJsonBody(request), getAdminActor());
    return NextResponse.json({ success: true });
  } catch (error) {
    return b2bErrorResponse(error, 'marketing_preferences_update');
  }
}
