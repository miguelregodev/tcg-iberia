import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { revenueBounds, shiftCalendarDate } from '@/lib/revenue/calendar';
import type {
  RevenueChannel, RevenueDailyRow, RevenueDateRange, RevenueDayDetail,
  RevenueOrder, RevenueReport, RevenueScope, RevenueTotal,
} from '@/types';

type AggregateRow = {
  date: string;
  channel: RevenueChannel;
  revenueCents: bigint;
  orderCount: bigint;
  estimatedDateOrderCount: bigint;
};

type OrderRow = {
  id: string;
  orderNumber: string;
  channel: RevenueChannel;
  customer: string;
  createdAt: Date;
  revenueAt: Date;
  estimatedDate: boolean;
  revenueCents: bigint;
  invoices: RevenueOrder['invoices'];
};

const PAGE_SIZE = 50;

/** Shared eligibility and date attribution for both aggregates and drill-downs. */
function paidOrders(range: RevenueDateRange, scope: RevenueScope): Prisma.Sql {
  const { from, until } = revenueBounds(range);
  const retail = Prisma.sql`
    SELECT o."id", o."orderNumber", 'B2C'::text AS channel,
      o."fullName" AS customer, NULL::text AS "customerId", o."createdAt",
      COALESCE(o."paymentPaidAt", o."createdAt") AS "revenueAt",
      (o."paymentPaidAt" IS NULL) AS "estimatedDate",
      (o."totalAmount" * 100)::bigint AS "revenueCents"
    FROM "Order" o
    WHERE o."paymentStatus" = 'PAID'
      AND o."status" <> 'DEVUELTO'
      AND COALESCE(o."paymentPaidAt", o."createdAt") >= ${from.toISOString()}::timestamp
      AND COALESCE(o."paymentPaidAt", o."createdAt") < ${until.toISOString()}::timestamp`;
  const business = Prisma.sql`
    SELECT o."id", o."orderNumber", 'B2B'::text AS channel,
      o."customerSnapshot"->>'companyName' AS customer, o."customerId", o."createdAt",
      COALESCE(o."paidAt", o."createdAt") AS "revenueAt",
      (o."paidAt" IS NULL) AS "estimatedDate",
      (o."total" * 100)::bigint AS "revenueCents"
    FROM "B2bOrder" o
    WHERE o."paymentStatus" = 'PAID'
      AND o."fulfillmentStatus" <> 'RETURNED'
      AND COALESCE(o."paidAt", o."createdAt") >= ${from.toISOString()}::timestamp
      AND COALESCE(o."paidAt", o."createdAt") < ${until.toISOString()}::timestamp`;
  if (scope === 'B2C') return retail;
  if (scope === 'B2B') return business;
  return Prisma.sql`${retail} UNION ALL ${business}`;
}

function aggregateQuery(range: RevenueDateRange, scope: RevenueScope): Prisma.Sql {
  return Prisma.sql`
    SELECT ("revenueAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Madrid')::date::text AS date,
      channel, SUM("revenueCents")::bigint AS "revenueCents",
      COUNT(*)::bigint AS "orderCount",
      COUNT(*) FILTER (WHERE "estimatedDate")::bigint AS "estimatedDateOrderCount"
    FROM (${paidOrders(range, scope)}) paid
    GROUP BY date, channel
    ORDER BY date`;
}

function safeNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new Error('Revenue exceeds safe integer precision');
  return result;
}

function zeroTotal(): RevenueTotal {
  return { revenueCents: 0, orderCount: 0, estimatedDateOrderCount: 0 };
}

function addTotals(a: RevenueTotal, b: RevenueTotal): RevenueTotal {
  const sum = {
    revenueCents: a.revenueCents + b.revenueCents,
    orderCount: a.orderCount + b.orderCount,
    estimatedDateOrderCount: a.estimatedDateOrderCount + b.estimatedDateOrderCount,
  };
  if (!Object.values(sum).every(Number.isSafeInteger)) throw new Error('Revenue exceeds safe integer precision');
  return sum;
}

function buildReport(range: RevenueDateRange, rows: AggregateRow[]): RevenueReport {
  const days = new Map<string, RevenueDailyRow>();
  for (let date = range.start; date <= range.end; date = shiftCalendarDate(date, 1)) {
    days.set(date, { date, b2c: zeroTotal(), b2b: zeroTotal(), combined: zeroTotal() });
  }
  for (const row of rows) {
    const day = days.get(row.date);
    if (!day) throw new Error('Revenue query returned a date outside the requested range');
    day[row.channel === 'B2C' ? 'b2c' : 'b2b'] = {
      revenueCents: safeNumber(row.revenueCents),
      orderCount: safeNumber(row.orderCount),
      estimatedDateOrderCount: safeNumber(row.estimatedDateOrderCount),
    };
  }
  const totals = { b2c: zeroTotal(), b2b: zeroTotal(), combined: zeroTotal() };
  for (const day of days.values()) {
    day.combined = addTotals(day.b2c, day.b2b);
    totals.b2c = addTotals(totals.b2c, day.b2c);
    totals.b2b = addTotals(totals.b2b, day.b2b);
  }
  totals.combined = addTotals(totals.b2c, totals.b2b);
  return { range, days: [...days.values()], totals };
}

export async function getRevenueReport(range: RevenueDateRange): Promise<RevenueReport> {
  const rows = await db.$queryRaw<AggregateRow[]>(aggregateQuery(range, 'COMBINED'));
  return buildReport(range, rows);
}

export async function getRevenueDay(
  date: string, channel: RevenueScope, page: number,
): Promise<RevenueDayDetail> {
  const range = { start: date, end: date };
  const [aggregates, rows] = await db.$transaction([
    db.$queryRaw<AggregateRow[]>(aggregateQuery(range, channel)),
    db.$queryRaw<OrderRow[]>(Prisma.sql`
      WITH page AS (
        SELECT * FROM (${paidOrders(range, channel)}) paid
        ORDER BY "revenueAt" DESC, channel, id
        LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}
      )
      SELECT p."id", p."orderNumber", p.channel,
        COALESCE(p.customer, c."companyName") AS customer,
        p."createdAt", p."revenueAt", p."estimatedDate", p."revenueCents",
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', d."id", 'number', d."number", 'type', d."type", 'status', d."status"
          ) ORDER BY d."issuedAt", d."id")
          FROM "B2bDocument" d
          WHERE p.channel = 'B2B' AND d."orderId" = p."id"
            AND d."type" IN ('INVOICE', 'CORRECTIVE_INVOICE')
        ), '[]'::jsonb) AS invoices
      FROM page p LEFT JOIN "B2bCustomer" c ON c."id" = p."customerId"
      ORDER BY p."revenueAt" DESC, p.channel, p."id"
    `),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const report = buildReport(range, aggregates);
  const total = report.totals.combined;
  return {
    date, channel, total, page, pageSize: PAGE_SIZE,
    totalPages: Math.max(1, Math.ceil(total.orderCount / PAGE_SIZE)),
    orders: rows.map((row) => ({
      ...row,
      paymentStatus: 'PAID',
      createdAt: row.createdAt.toISOString(),
      revenueAt: row.revenueAt.toISOString(),
      revenueCents: safeNumber(row.revenueCents),
      href: row.channel === 'B2C'
        ? `/admin/orders/${encodeURIComponent(row.id)}`
        : `/admin/b2b?tab=orders&orderId=${encodeURIComponent(row.id)}`,
    })),
  };
}
