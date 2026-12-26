import type { HitCard as PrismaHitCard, Prisma } from '@prisma/client';

import type { HitCard, Product } from '@/types';

import { is3DProductType } from './categories';
import { getProductInventoryState } from './state';

export const publicProductSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  price: true,
  discountPercentage: true,
  liveOpeningPrice: true,
  notes: true,
  type: true,
  tcg: { select: { name: true, slug: true } },
  releaseDate: true,
  stock: true,
  imageUrl: true,
  language: true,
  priority: true,
  visible: true,
  weightGrams: true,
  lengthCm: true,
  widthCm: true,
  heightCm: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProductSelect;

export const publicProductWithHitCardsSelect = {
  ...publicProductSelect,
  hitCards: {
    orderBy: {
      createdAt: 'desc',
    },
  },
} satisfies Prisma.ProductSelect;

type ProductCoreShape = {
  id: string;
  name: string;
  slug: string;
  description: string;
  price: { toString(): string };
  discountPercentage: { toString(): string } | null;
  liveOpeningPrice: { toString(): string } | null;
  notes: string | null;
  type: string | null;
  tcg?: Product['tcg'];
  releaseDate: Date | null;
  stock: number;
  imageUrl: string | null;
  language: Product['language'];
  priority: number;
  visible: boolean;
  weightGrams: { toString(): string } | null;
  lengthCm: { toString(): string } | null;
  widthCm: { toString(): string } | null;
  heightCm: { toString(): string } | null;
  createdAt: Date;
  updatedAt: Date;
};

type ProductWithOptionalHitCards = ProductCoreShape & {
  hitCards?: PrismaHitCard[];
};

function serializeHitCard(card: PrismaHitCard): HitCard {
  return {
    id: card.id,
    productId: card.productId,
    name: card.name,
    type: card.type,
    imageUrl: card.imageUrl,
    marketPrice: Number(card.marketPrice),
    createdAt: card.createdAt.toISOString(),
    updatedAt: card.updatedAt.toISOString(),
  };
}

export function serializePublicProduct(
  product: ProductWithOptionalHitCards,
): Product {
  const inventoryState = getProductInventoryState({
    stock: product.stock,
    releaseDate: product.releaseDate,
  });
  const is3D = is3DProductType(product.type);

  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    description: product.description,
    price: Number(product.price),
    discountPercentage: product.discountPercentage
      ? Number(product.discountPercentage)
      : null,
    liveOpeningPrice: !is3D && product.liveOpeningPrice ? Number(product.liveOpeningPrice) : null,
    // B2B pricing is intentionally NOT exposed by the public serializer to
    // avoid leaking wholesale rates to anonymous visitors. Consumers that
    // need the wholesale prices should call `/api/b2b/prices?ids=…` from
    // an authenticated B2B session — see `src/lib/b2b/prices.ts`.
    b2bPrice: null,
    notes: product.notes,
    type: product.type,
    tcg: product.tcg,
    releaseDate: inventoryState.releaseDate,
    stock: product.stock,
    imageUrl: product.imageUrl,
    language: is3D ? 'NONE' : product.language,
    priority: product.priority,
    visible: product.visible,
    available: inventoryState.canPurchase,
    canPurchase: inventoryState.canPurchase,
    isPreorder: inventoryState.isPreorder,
    inventoryStatus: inventoryState.status,
    weightGrams: product.weightGrams ? Number(product.weightGrams) : null,
    lengthCm: product.lengthCm ? Number(product.lengthCm) : null,
    widthCm: product.widthCm ? Number(product.widthCm) : null,
    heightCm: product.heightCm ? Number(product.heightCm) : null,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    hitCards: product.hitCards?.map(serializeHitCard),
  };
}