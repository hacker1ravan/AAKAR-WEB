import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";
import { isRedisConfigured, redisDel, redisGet, redisLock, redisSet, redisUnlock } from "./redis";
import { logger } from "./logger";

const IDEM_KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
const RESPONSE_TTL_SEC = 24 * 3600;
const LOCK_TTL_SEC = 30;
const MAX_LOCAL_CACHE = 400;

type StoredIdempotentResponse = {
  hash: string;
  status: number;
  body: unknown;
  createdAt: string;
};

const g = globalThis as unknown as {
  __aakarIdemCache?: Map<string, StoredIdempotentResponse>;
  __aakarIdemLocks?: Set<string>;
};

function localCache(): Map<string, StoredIdempotentResponse> {
  if (!g.__aakarIdemCache) g.__aakarIdemCache = new Map();
  return g.__aakarIdemCache;
}

function localLocks(): Set<string> {
  if (!g.__aakarIdemLocks) g.__aakarIdemLocks = new Set();
  return g.__aakarIdemLocks;
}

export function extractIdempotencyKey(req: Request): { key: string | null; invalid: boolean } {
  const raw = req.headers.get("idempotency-key")?.trim();
  if (!raw) return { key: null, invalid: false };
  if (!IDEM_KEY_RE.test(raw)) return { key: null, invalid: true };
  return { key: raw, invalid: false };
}

export function hashRequestPayload(rawPayload: string): string {
  return crypto.createHash("sha256").update(rawPayload).digest("hex");
}

function saveLocal(storeKey: string, val: StoredIdempotentResponse) {
  const cache = localCache();
  if (cache.size >= MAX_LOCAL_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(storeKey, val);
}

async function readStored(storeKey: string): Promise<StoredIdempotentResponse | null> {
  if (isRedisConfigured()) {
    const raw = await redisGet(`idem:done:${storeKey}`);
    if (raw) {
      try {
        return JSON.parse(raw) as StoredIdempotentResponse;
      } catch {
        return null;
      }
    }
  }
  return localCache().get(storeKey) ?? null;
}

async function writeStored(storeKey: string, val: StoredIdempotentResponse): Promise<void> {
  saveLocal(storeKey, val);
  if (isRedisConfigured()) {
    await redisSet(`idem:done:${storeKey}`, JSON.stringify(val), RESPONSE_TTL_SEC);
  }
}

async function claimInFlight(storeKey: string, lockToken: string): Promise<boolean> {
  if (isRedisConfigured()) {
    const locked = await redisLock(`idem:lock:${storeKey}`, lockToken, LOCK_TTL_SEC);
    if (locked !== null) return locked;
  }

  // Stateless PostgreSQL atomic fallback using RateLimit table NX insert when Redis is absent
  if (localLocks().has(storeKey)) return false;
  localLocks().add(storeKey);
  try {
    const dbKey = `idem:${crypto.createHash("sha256").update(storeKey).digest("hex").slice(0, 48)}`;
    const now = new Date();
    const exp = new Date(now.getTime() + LOCK_TTL_SEC * 1000);
    await prisma.rateLimit.deleteMany({ where: { key: dbKey, resetAt: { lt: now } } });
    const rows = await prisma.$queryRaw<{ key: string }[]>`
      INSERT INTO "RateLimit" ("key", "count", "resetAt")
      VALUES (${dbKey}, 1, ${exp})
      ON CONFLICT ("key") DO NOTHING
      RETURNING "key"
    `;
    if (rows.length === 1) return true;
    localLocks().delete(storeKey);
    return false;
  } catch {
    // Allow execution locally if DB lock table is unreachable in non-critical test setups
    return true;
  }
}

async function releaseClaim(storeKey: string, lockToken: string): Promise<void> {
  localLocks().delete(storeKey);
  if (isRedisConfigured()) {
    await redisUnlock(`idem:lock:${storeKey}`, lockToken);
    return;
  }
  try {
    const dbKey = `idem:${crypto.createHash("sha256").update(storeKey).digest("hex").slice(0, 48)}`;
    await prisma.rateLimit.deleteMany({ where: { key: dbKey } });
  } catch {
    // TTL handles expiration
  }
}

export async function clearIdempotencyRecord(scopeKey: string) {
  localCache().delete(scopeKey);
  if (isRedisConfigured()) {
    await redisDel(`idem:done:${scopeKey}`, `idem:lock:${scopeKey}`);
  }
}

// Deduplicates mutating API requests keyed by `Idempotency-Key` header + caller/route scope.
export async function withIdempotency(
  opts: {
    req: Request;
    scope: string;
    rawPayload: string;
  },
  execute: () => Promise<Response>
): Promise<Response> {
  const { key, invalid } = extractIdempotencyKey(opts.req);
  if (invalid) {
    return NextResponse.json({ error: "Invalid Idempotency-Key header" }, { status: 400 });
  }
  if (!key) return execute();

  const storeKey = `${opts.scope}:${key}`;
  const reqHash = hashRequestPayload(opts.rawPayload);

  const existing = await readStored(storeKey);
  if (existing) {
    if (existing.hash !== reqHash) {
      return NextResponse.json(
        { error: "Idempotency-Key reused with different request parameters" },
        { status: 422 }
      );
    }
    return NextResponse.json(existing.body, {
      status: existing.status,
      headers: { "Idempotent-Replayed": "true" },
    });
  }

  const lockToken = crypto.randomBytes(12).toString("hex");
  const claimed = await claimInFlight(storeKey, lockToken);
  if (!claimed) {
    // Re-check stored completed response in case the first request just finished
    const finished = await readStored(storeKey);
    if (finished) {
      if (finished.hash !== reqHash) {
        return NextResponse.json(
          { error: "Idempotency-Key reused with different request parameters" },
          { status: 422 }
        );
      }
      return NextResponse.json(finished.body, {
        status: finished.status,
        headers: { "Idempotent-Replayed": "true" },
      });
    }
    return NextResponse.json(
      { error: "Request with this Idempotency-Key is already in progress" },
      { status: 409, headers: { "Retry-After": "2" } }
    );
  }

  try {
    const res = await execute();
    // Only cache deterministic responses (<500). 5xx errors stay retryable with the same key.
    if (res.status < 500) {
      const cloned = res.clone();
      const ct = cloned.headers.get("Content-Type") || "";
      if (ct.includes("application/json")) {
        const body = await cloned.json().catch(() => null);
        if (body !== null) {
          await writeStored(storeKey, {
            hash: reqHash,
            status: res.status,
            body,
            createdAt: new Date().toISOString(),
          });
        }
      }
    }
    return res;
  } catch (err) {
    logger.warn("Idempotent execution threw; releasing claim for safe retry", { scope: opts.scope, error: err });
    throw err;
  } finally {
    await releaseClaim(storeKey, lockToken);
  }
}
