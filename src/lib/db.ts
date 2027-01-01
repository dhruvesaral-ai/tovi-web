import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  toviPrisma?: PrismaClient;
};

export function isPostgresEnabled(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.toviPrisma) {
    globalForPrisma.toviPrisma = new PrismaClient();
  }
  return globalForPrisma.toviPrisma;
}

export function toPgVectorLiteral(values?: number[]): string | null {
  if (!values || values.length === 0) return null;
  const clean = values.filter((n) => Number.isFinite(n));
  if (clean.length === 0) return null;
  return `[${clean.join(',')}]`;
}
