import { B2bServiceError } from './errors';

export function parseStock(value: unknown): number {
  const stock = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof stock !== 'number' || !Number.isInteger(stock) || stock < 0 || stock > 2_147_483_647) {
    throw new B2bServiceError('El stock debe ser un entero no negativo.', 400);
  }
  return stock;
}

export function parseB2bPrice(value: unknown): number | null {
  if (value === null || value === '') return null;
  const price = typeof value === 'string' ? Number(value) : value;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price > 99_999_999.99 ||
      Math.abs(price * 100 - Math.round(price * 100)) > 1e-6) {
    throw new B2bServiceError('El precio B2B debe ser positivo y tener como máximo dos decimales.', 400);
  }
  return price;
}
