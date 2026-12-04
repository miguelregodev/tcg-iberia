import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthenticated } from '@/lib/b2b/admin-auth';
import { b2bErrorResponse } from '@/lib/b2b/errors';
import { campaignSummary, retryCampaignFailures } from '@/lib/b2b/campaigns';

interface Context { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, context: Context) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json(await campaignSummary((await context.params).id));
  } catch (error) {
    return b2bErrorResponse(error, 'campaign_summary');
  }
}

export async function POST(request: NextRequest, context: Context) {
  if (!isAdminAuthenticated(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const { id } = await context.params;
    await retryCampaignFailures(id);
    return NextResponse.json(await campaignSummary(id));
  } catch (error) {
    return b2bErrorResponse(error, 'campaign_retry');
  }
}
