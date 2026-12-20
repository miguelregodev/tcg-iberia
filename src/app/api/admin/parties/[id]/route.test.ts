import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  party: { findUnique: vi.fn(), updateMany: vi.fn() },
  partyParticipation: { findMany: vi.fn() },
  partyAuditLog: { create: vi.fn() },
  order: { findMany: vi.fn(), updateMany: vi.fn() },
  loyaltyProgramConfig: { findUniqueOrThrow: vi.fn() },
  loyaltyAccount: { upsert: vi.fn() },
  loyaltyOrderReward: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  loyaltyTransaction: { aggregate: vi.fn(), create: vi.fn() },
  loyaltyPointsLot: { findMany: vi.fn(), create: vi.fn() },
}));

vi.mock('@/lib/db', () => ({ db: { $transaction: (fn: (value: typeof tx) => unknown) => fn(tx) } }));
vi.mock('@/lib/admin-auth', () => ({ isAdminAuthenticated: () => true }));
vi.mock('@/lib/observability/sentry', () => ({ captureServerError: vi.fn() }));
vi.mock('@/lib/b2b/stock-alerts', () => ({ dispatchB2bStockAlerts: vi.fn() }));

import { POST } from './route';

const paidAt = new Date('2026-12-01T12:00:00Z');
const completedAt = new Date('2026-12-20T12:00:00Z');
const expiresAt = new Date('2027-12-20T12:00:00Z');
const orders = [
  {
    id: 'order-1', userId: 'user-1', paymentAmount: new Prisma.Decimal('25.75'),
    paymentStatus: 'PAID', paymentPaidAt: paidAt, status: 'PROCESSING',
  },
  {
    id: 'order-2', userId: 'user-2', paymentAmount: new Prisma.Decimal('25.75'),
    paymentStatus: 'PAID', paymentPaidAt: paidAt, status: 'PROCESSING',
  },
];
const participants = orders.map((order, index) => ({ id: `participant-${index + 1}`, orderId: order.id, paidAt }));
const config = {
  enabled: true, baseRate: new Prisma.Decimal(1), evaluationDays: 60, expirationMonths: 12,
  tiers: [
    { name: 'Principiante', threshold: '0', multiplier: '1' },
    { name: 'Experto', threshold: '1000', multiplier: '1.5' },
  ],
};

function finalize(winnerParticipationId?: string) {
  return POST(new NextRequest('http://localhost/api/admin/parties/party', {
    method: 'POST',
    body: JSON.stringify({ action: 'finalize', winnerParticipationId }),
  }), { params: Promise.resolve({ id: 'party' }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('LOYALTY_ENABLED', '1');
  vi.stubEnv('LOYALTY_CHECKOUT_ENABLED', '1');
  vi.useFakeTimers();
  vi.setSystemTime(completedAt);

  tx.party.findUnique.mockResolvedValue({ status: 'IN_PROGRESS', participantCount: 2, mode: 'SHARED' });
  tx.party.updateMany.mockResolvedValue({ count: 1 });
  tx.partyParticipation.findMany.mockResolvedValue(participants);
  tx.order.findMany.mockResolvedValueOnce(orders).mockResolvedValue([]);
  tx.order.updateMany.mockResolvedValue({ count: 1 });
  tx.loyaltyProgramConfig.findUniqueOrThrow.mockResolvedValue(config);
  tx.loyaltyAccount.upsert.mockImplementation(({ where }) => ({ id: `account-${where.userId}` }));
  tx.loyaltyOrderReward.findMany.mockImplementation(({ where }) =>
    where.accountId === 'account-user-2'
      ? [{ eligibleSpend: new Prisma.Decimal(1000), refundedSpend: new Prisma.Decimal(0) }]
      : []);
  tx.loyaltyOrderReward.findUnique.mockResolvedValue(null);
  tx.loyaltyTransaction.aggregate.mockResolvedValue({ _sum: { points: null } });
  tx.loyaltyTransaction.create.mockImplementation(({ data }) => ({ id: `credit-${data.orderId}` }));
  tx.loyaltyPointsLot.findMany.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('party loyalty at finalization', () => {
  it.each(['SHARED', 'BATTLE'] as const)('awards every paid %s participant once, using their tier without adding tier spend', async (mode) => {
    tx.party.findUnique.mockResolvedValueOnce({ status: 'IN_PROGRESS', participantCount: 2, mode });
    const winner = mode === 'BATTLE' ? participants[0].id : undefined;

    expect((await finalize(winner)).status).toBe(200);
    if (winner) {
      expect(tx.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['order-2'] } }),
      }));
    } else {
      expect(tx.order.updateMany).not.toHaveBeenCalled();
    }
    expect(tx.loyaltyTransaction.create.mock.calls.map(([{ data }]) => ({
      orderId: data.orderId, accountId: data.accountId, points: data.points.toString(),
    }))).toEqual([
      { orderId: 'order-1', accountId: 'account-user-1', points: '25' },
      { orderId: 'order-2', accountId: 'account-user-2', points: '38' },
    ]);
    expect(tx.loyaltyOrderReward.create.mock.calls.map(([{ data }]) => data.eligibleSpend.toString())).toEqual(['0', '0']);
    expect(tx.loyaltyPointsLot.create.mock.calls.map(([{ data }]) => data.expiresAt)).toEqual([expiresAt, expiresAt]);

    tx.party.findUnique.mockResolvedValue({ status: 'COMPLETED', participantCount: 2, mode });
    expect((await finalize(winner)).status).toBe(409);
    expect(tx.loyaltyTransaction.create).toHaveBeenCalledTimes(2);
  });

  it('does not award points if the paid slot list is incomplete after excluding refunds', async () => {
    tx.partyParticipation.findMany.mockResolvedValue([participants[0]]);
    expect((await finalize()).status).toBe(409);
    expect(tx.partyParticipation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { partyId: 'party', status: 'PAID', refundStatus: { in: ['NONE', 'REJECTED'] } },
    }));
    expect(tx.loyaltyTransaction.create).not.toHaveBeenCalled();
  });

  it.each(['checkout', 'program'])('still finalizes when the loyalty %s is disabled', async (disabled) => {
    if (disabled === 'checkout') vi.stubEnv('LOYALTY_CHECKOUT_ENABLED', '0');
    else tx.loyaltyProgramConfig.findUniqueOrThrow.mockResolvedValue({ ...config, enabled: false });

    expect((await finalize()).status).toBe(200);
    expect(tx.loyaltyTransaction.create).not.toHaveBeenCalled();
  });
});
