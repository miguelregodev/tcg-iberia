import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/b2b/admin-auth';
import { getB2bAppUrl } from '@/lib/b2b/app-url';
import { b2bErrorResponse, readJsonBody } from '@/lib/b2b/errors';
import { processCampaignBatch } from '@/lib/b2b/campaigns';

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const { campaignId } = await readJsonBody(request);
    if (typeof campaignId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(campaignId)) {
      return NextResponse.json({ error: 'Campaña no válida.' }, { status: 400 });
    }
    return NextResponse.json(await processCampaignBatch(getB2bAppUrl(request.nextUrl.origin), campaignId));
  } catch (error) {
    return b2bErrorResponse(error, 'campaign_process');
  }
}
