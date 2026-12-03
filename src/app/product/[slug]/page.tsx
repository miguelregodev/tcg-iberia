import { db } from '@/lib/db';
import { Metadata } from 'next';
import { Navigation } from '@/components/Navigation';
import { Footer } from '@/components/Footer';
import { ProductDetailClient } from '@/components/ProductDetailClient';
import { Breadcrumbs, type BreadcrumbItem } from '@/components/Breadcrumbs';
import { getCategoryForProductType } from '@/lib/products/categories';
import { publicProductWithHitCardsSelect, serializePublicProduct } from '@/lib/products/serialization';
import { getProductPointsEstimate } from '@/lib/loyalty/product-points';
import { captureServerError } from '@/lib/observability/sentry';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;

  const product = await db.product.findUnique({
    where: { slug },
  });

  if (!product) {
    return {
      title: 'Product not found',
    };
  }

  return {
    title: `${product.name} | TCG Iberia`,
    description: product.description,
  };
}

export default async function ProductDetail({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  const product = await db.product.findUnique({
    where: { slug },
    select: publicProductWithHitCardsSelect,
  });

  if (!product || !product.visible) {
    return (
      <>
        <Navigation />
        <div className="min-h-screen bg-dark-bg flex items-center justify-center">
          <div className="text-center">
            <p className="text-2xl font-bold text-text-primary mb-2">
              Producto no encontrado
            </p>
            <p className="text-text-secondary mb-6">
              El producto solicitado no se encuentra disponible.
            </p>
            <a
              href="/"
              className="text-premium-gold font-semibold hover:text-premium-gold_dark"
            >
              ← Volver a Inicio
            </a>
          </div>
        </div>
        <Footer />
      </>
    );
  }

  const serializedProduct = serializePublicProduct(product);
  // Lowest-tier estimate only: this page is shared by every visitor, so the
  // customer's own tier is resolved client-side through a private endpoint.
  const loyaltyEstimate = await getProductPointsEstimate(
    {
      price: Number(serializedProduct.price),
      liveOpeningPrice: serializedProduct.liveOpeningPrice != null ? Number(serializedProduct.liveOpeningPrice) : null,
      discountPercentage: serializedProduct.discountPercentage != null ? Number(serializedProduct.discountPercentage) : null,
    },
    null,
  ).catch((error) => {
    captureServerError({ error, module: 'loyalty_product_points_default', productId: serializedProduct.id });
    return null;
  });
  const category = getCategoryForProductType(serializedProduct.type);
  const breadcrumbItems: BreadcrumbItem[] = [
    { label: 'Inicio', href: '/' },
    ...(category ? [{ label: category.label, href: category.href }] : []),
    { label: serializedProduct.name },
  ];

  return (
    <>
      <Navigation />
      <Breadcrumbs items={breadcrumbItems} />
      <ProductDetailClient product={serializedProduct} loyaltyEstimate={loyaltyEstimate} />
      <Footer />
    </>
  );
}