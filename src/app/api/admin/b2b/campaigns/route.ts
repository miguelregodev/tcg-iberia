import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { isAdminAuthenticated, getAdminActor } from '@/lib/b2b/admin-auth';
import { getB2bAppUrl } from '@/lib/b2b/app-url';
import { b2bErrorResponse, readJsonBody } from '@/lib/b2b/errors';
import { campaignSummary, prepareCampaign, queueCampaign } from '@/lib/b2b/campaigns';
import { renderCampaignEmail } from '@/lib/b2b/campaign-template';
import { isMarketingEligible } from '@/lib/b2b/marketing-preferences';

export async function GET(request: NextRequest) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const [customers, campaigns, pendingCampaigns] = await Promise.all([
      db.b2bCustomer.findMany({
        select: { id: true, companyName: true, email: true, status: true, marketingEmailsEnabled: true },
        orderBy: { companyName: 'asc' },
      }),
      db.b2bEmailCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, subject: true, createdAt: true } }),
      db.b2bEmailCampaign.findMany({
        where: { recipients: { some: { status: { in: ['PENDING', 'SENDING'] } } } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, subject: true, createdAt: true },
      }),
    ]);
    return NextResponse.json({ recipients: customers.filter(isMarketingEligible),
      excluded: customers.filter((c) => !isMarketingEligible(c)).length, campaigns, pendingCampaigns });
  } catch (error) {
    return b2bErrorResponse(error, 'campaign_list');
  }
}

export async function POST(request: NextRequest) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await readJsonBody(request);
    const origin = body.preview === true && process.env.NODE_ENV === 'development'
      ? request.nextUrl.origin : getB2bAppUrl(request.nextUrl.origin);
    if (body.preview === true) {
      const prepared = await prepareCampaign(body, origin, { preview: true });
      return NextResponse.json({
        ...renderCampaignEmail({ ...prepared, origin, unsubscribeUrl: `${origin}/b2b/baja`, preview: true }),
        eligible: prepared.eligibleIds.length, excluded: prepared.excluded,
      });
    }
    const id = await queueCampaign(body, getAdminActor(), origin);
    return NextResponse.json(await campaignSummary(id), { status: 201 });
  } catch (error) {
    return b2bErrorResponse(error, 'campaign_create');
  }
}
