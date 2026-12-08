import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { RevenueManager } from '@/components/revenue/RevenueManager';
import { verifyAdminSessionToken } from '@/lib/admin-auth';
import { lastSevenRevenueDays } from '@/lib/revenue/calendar';

export const dynamic = 'force-dynamic';

export default async function AdminRevenuePage() {
  const store = await cookies();
  if (!verifyAdminSessionToken(store.get('tcg_admin_auth')?.value, process.env.ADMIN_PASSWORD)) {
    redirect('/admin/login');
  }
  return <RevenueManager initialRange={lastSevenRevenueDays()} />;
}
