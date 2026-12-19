import type { Prisma } from '@prisma/client';
import { B2bServiceError } from '@/lib/b2b/errors';

export async function requireAssignableTcg(tx: Prisma.TransactionClient, value: unknown, currentId?: string) {
  if (typeof value !== 'string' || !value || value.length > 100) {
    throw new B2bServiceError('Selecciona un juego para el producto.', 400);
  }
  const game = await tx.tcg.findUnique({ where: { id: value }, select: { active: true } });
  if (!game || (!game.active && value !== currentId)) {
    throw new B2bServiceError('El juego seleccionado no está disponible.', 400);
  }
  return value;
}
