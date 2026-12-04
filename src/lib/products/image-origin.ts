/** Same public origin used when constructing product image URLs in R2 storage. */
export function getR2ImageOrigin(): string | null {
  const configured = process.env.R2_PUBLIC_DOMAIN;
  const fallback = process.env.R2_ACCOUNT_ID
    ? `https://${process.env.R2_BUCKET_NAME || 'tcgiberia-images'}.${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    : null;
  const source = configured || fallback;
  return source ? new URL(source).origin : null;
}
