import { Prisma, type NotificationStatus } from '@prisma/client';
import { db } from '@/lib/db';

const PAGE_SIZE = 25;

export interface AdminSavedProductsFilter {
  section: 'favorites' | 'alerts';
  channel: 'all' | 'b2c' | 'b2b';
  page: number;
}

interface SavedProductActivity {
  sourceId: string;
  productId: string;
  productName: string;
  productSlug: string;
  customerType: 'B2C' | 'B2B';
  customerName: string | null;
  companyName: string | null;
  email: string;
  hasAccount: boolean;
  createdAt: Date;
  status: NotificationStatus | null;
}

export function parseAdminSavedProductsFilter(
  params: Record<string, string | string[] | undefined>,
): AdminSavedProductsFilter {
  const page = typeof params.page === 'string' && /^[1-9]\d*$/.test(params.page) ? Number(params.page) : 1;
  return {
    section: params.section === 'alerts' ? 'alerts' : 'favorites',
    channel: params.channel === 'b2b' || params.channel === 'b2c' ? params.channel : 'all',
    page: Number.isSafeInteger((page - 1) * PAGE_SIZE) ? page : 1,
  };
}

const retailFavorites = Prisma.sql`
  SELECT f."id" AS "sourceId", f."productId", p."name" AS "productName", p."slug" AS "productSlug", 'B2C' AS "customerType",
         u."fullName" AS "customerName", NULL::text AS "companyName", u."email", true AS "hasAccount",
         f."createdAt", NULL::"NotificationStatus" AS "status"
  FROM "Favorite" f
  JOIN "Product" p ON p."id" = f."productId"
  JOIN "User" u ON u."id" = f."userId"`;

const wholesaleFavorites = Prisma.sql`
  SELECT f."customerId" AS "sourceId", f."productId", p."name" AS "productName", p."slug" AS "productSlug", 'B2B' AS "customerType",
         c."contactName" AS "customerName", c."companyName", c."email", true AS "hasAccount",
         f."createdAt", NULL::"NotificationStatus" AS "status"
  FROM "B2bFavorite" f
  JOIN "Product" p ON p."id" = f."productId"
  JOIN "B2bCustomer" c ON c."id" = f."customerId"`;

const retailAlerts = Prisma.sql`
  SELECT a."id" AS "sourceId", a."productId", p."name" AS "productName", p."slug" AS "productSlug", 'B2C' AS "customerType",
         u."fullName" AS "customerName", NULL::text AS "companyName", a."email", (u."id" IS NOT NULL) AS "hasAccount",
         a."createdAt", a."status"
  FROM "StockAlert" a
  JOIN "Product" p ON p."id" = a."productId"
  LEFT JOIN "User" u ON u."id" = a."userId"`;

const wholesaleAlerts = Prisma.sql`
  SELECT a."customerId" AS "sourceId", a."productId", p."name" AS "productName", p."slug" AS "productSlug", 'B2B' AS "customerType",
         c."contactName" AS "customerName", c."companyName", c."email", true AS "hasAccount",
         a."createdAt", a."status"
  FROM "B2bStockAlert" a
  JOIN "Product" p ON p."id" = a."productId"
  JOIN "B2bCustomer" c ON c."id" = a."customerId"`;

export async function listAdminSavedProducts({ section, channel, page }: AdminSavedProductsFilter) {
  const retail = section === 'favorites' ? retailFavorites : retailAlerts;
  const wholesale = section === 'favorites' ? wholesaleFavorites : wholesaleAlerts;
  const activity = channel === 'b2c' ? retail : channel === 'b2b' ? wholesale : Prisma.sql`${retail} UNION ALL ${wholesale}`;
  const entries = await db.$queryRaw<SavedProductActivity[]>(Prisma.sql`
    SELECT * FROM (${activity}) AS activity
    ORDER BY "createdAt" DESC, "customerType", "sourceId", "productId"
    LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}
  `);
  return { entries: entries.slice(0, PAGE_SIZE), hasNextPage: entries.length > PAGE_SIZE };
}
