import { PrismaClient } from "@prisma/client";
import { LoadBalancedPool } from "./loadBalancer";
import { logger } from "./logger";

const g = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaReplicaPool?: LoadBalancedPool<PrismaClient>;
  prismaReplicaKey?: string;
};

export const prisma = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") g.prisma = prisma;

function replicaPool(): LoadBalancedPool<PrismaClient> | null {
  const raw = (process.env.DATABASE_READ_REPLICAS || "").trim();
  if (!raw) return null;
  if (g.prismaReplicaPool && g.prismaReplicaKey === raw) {
    return g.prismaReplicaPool;
  }
  const urls = raw
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (!urls.length) return null;

  const nodes = urls.map((url, idx) => ({
    id: `read-replica-${idx + 1}`,
    target: new PrismaClient({ datasources: { db: { url } } }),
  }));
  const pool = new LoadBalancedPool<PrismaClient>("prisma-read-replicas", nodes);
  g.prismaReplicaPool = pool;
  g.prismaReplicaKey = raw;
  return pool;
}

// Returns a load-balanced read replica client when DATABASE_READ_REPLICAS is set, otherwise primary prisma.
export function prismaRead(): PrismaClient {
  const pool = replicaPool();
  if (!pool) return prisma;
  return pool.pick().target;
}

// Executes a read query across healthy read replicas and transparently fails over to primary on error.
export async function runReadQuery<T>(fn: (db: PrismaClient) => Promise<T>): Promise<T> {
  const pool = replicaPool();
  if (!pool) return fn(prisma);
  try {
    return await pool.execute((replica) => fn(replica));
  } catch (err) {
    logger.warn("Read replica failed, falling back to primary PostgreSQL", { error: err });
    return fn(prisma);
  }
}
