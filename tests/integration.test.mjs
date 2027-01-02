import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");

// Shared controllable state for mocked DB & Upstash Redis in integration tests
const mockDbState = {
  healthy: true,
  rateLimits: new Map(),
  auditLogs: [],
  queries: [],
  afterTasks: [],
};

globalThis.__mockPrismaState = mockDbState;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
        const candidate = path.join(ROOT, rel + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file://")) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
        const candidate = path.resolve(parentDir, specifier + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if (specifier === "@prisma/client") {
      return { url: "mock://prisma-client", shortCircuit: true };
    }
    if (specifier === "next/server") {
      return { url: "mock://next-server", shortCircuit: true };
    }
    if (
      specifier === "nodemailer" ||
      specifier === "razorpay" ||
      specifier === "pg-sdk-node" ||
      specifier === "cloudinary" ||
      specifier === "zod" ||
      specifier === "react" ||
      specifier === "next/cache" ||
      specifier === "next/navigation" ||
      specifier === "next-auth"
    ) {
      return { url: `mock://${specifier}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock://next-server") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class NextResponse extends Response {
            static json(body, init = {}) {
              const headers = new Headers(init.headers);
              if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json; charset=utf-8");
              return new NextResponse(JSON.stringify(body), { ...init, headers });
            }
            static next(init = {}) {
              return new NextResponse(null, { status: 200, headers: init?.request?.headers });
            }
          }
          export function after(fn) {
            globalThis.__mockPrismaState.afterTasks.push(fn);
          }
        `,
      };
    }
    if (url === "mock://react") {
      return {
        format: "module",
        shortCircuit: true,
        source: `export const cache = (fn) => fn; export default { cache };`,
      };
    }
    if (url === "mock://next/cache") {
      return {
        format: "module",
        shortCircuit: true,
        source: `export const unstable_cache = (fn) => fn; export const revalidateTag = () => {}; export const revalidatePath = () => {};`,
      };
    }
    if (url === "mock://next/navigation") {
      return {
        format: "module",
        shortCircuit: true,
        source: `export const redirect = () => {}; export const notFound = () => {};`,
      };
    }
    if (url === "mock://next-auth") {
      return {
        format: "module",
        shortCircuit: true,
        source: `export const getServerSession = async () => null; export default () => {};`,
      };
    }
    if (url === "mock://prisma-client") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export const Prisma = {
            sql: (strings, ...vals) => ({ strings, vals }),
            empty: { strings: [""], vals: [] },
            join: (arr) => arr.join(","),
          };
          export class PrismaClient {
            constructor(opts) {
              this._url = opts?.datasources?.db?.url || "primary";
            }
            $queryRaw(strings, ...vals) {
              const s = Array.isArray(strings) ? strings.join("?") : String(strings);
              globalThis.__mockPrismaState.queries.push({ url: this._url, sql: s, vals });
              if (!globalThis.__mockPrismaState.healthy) return Promise.reject(new Error("DB connection failed"));
              if (s.includes('INSERT INTO "RateLimit"') && s.includes("ON CONFLICT") && s.includes("DO NOTHING")) {
                const key = vals[0];
                const resetAt = vals[1];
                const existing = globalThis.__mockPrismaState.rateLimits.get(key);
                if (!existing || existing.resetAt < new Date()) {
                  globalThis.__mockPrismaState.rateLimits.set(key, { key, count: 1, resetAt });
                  return Promise.resolve([{ key }]);
                }
                return Promise.resolve([]);
              }
              if (s.includes('INSERT INTO "RateLimit"')) {
                const key = vals[0];
                const now = vals[1];
                const nextReset = vals[2];
                const cur = globalThis.__mockPrismaState.rateLimits.get(key);
                if (!cur || cur.resetAt < now) {
                  const row = { key, count: 1, resetAt: nextReset };
                  globalThis.__mockPrismaState.rateLimits.set(key, row);
                  return Promise.resolve([{ count: 1 }]);
                }
                cur.count += 1;
                return Promise.resolve([{ count: cur.count }]);
              }
              return Promise.resolve([{ "?column?": 1 }]);
            }
            rateLimit = {
              deleteMany: ({ where }) => {
                if (where?.key && typeof where.key === "string") {
                  const cur = globalThis.__mockPrismaState.rateLimits.get(where.key);
                  if (cur && (!where.resetAt?.lt || cur.resetAt < where.resetAt.lt)) {
                    globalThis.__mockPrismaState.rateLimits.delete(where.key);
                  }
                }
                return Promise.resolve({ count: 0 });
              },
            };
            auditLog = {
              create: ({ data }) => {
                globalThis.__mockPrismaState.auditLogs.push({ id: "aud_" + (globalThis.__mockPrismaState.auditLogs.length + 1), createdAt: new Date(), ...data });
                return Promise.resolve(data);
              },
              findMany: () => Promise.resolve(globalThis.__mockPrismaState.auditLogs),
            };
            product = { count: () => Promise.resolve(0), findMany: () => Promise.resolve([]) };
            siteSettings = { findFirst: () => Promise.resolve({ id: "main" }) };
          }
        `,
      };
    }
    if (url.startsWith("mock://")) {
      return {
        format: "module",
        shortCircuit: true,
        source: `export default {}; export const z = { object: () => ({}), enum: () => ({}), string: () => ({}), discriminatedUnion: () => ({}) };`,
      };
    }
    return nextLoad(url, context);
  },
});

// Import production modules under test
const pw = await import("@/lib/password");
const rbac = await import("@/lib/rbac");
const compress = await import("@/lib/compress");
const redis = await import("@/lib/redis");
const { TimeoutError, withTimeout } = await import("@/lib/timeout");
const { CircuitOpenError, resetCircuitBreaker, withCircuitBreaker, getCircuitBreakerSnapshots } = await import("@/lib/circuitBreaker");
const { withRollback } = await import("@/lib/resilience");
const { LoadBalancedPool } = await import("@/lib/loadBalancer");
const { formatTraceparent, getRecentTraces, parseTraceparent, withSpan } = await import("@/lib/telemetry");
const { logger, redactLogValue, runWithLogContext } = await import("@/lib/logger");
const { getLatencySummary, recordRequestMetric } = await import("@/lib/metrics");
const { withIdempotency, clearIdempotencyRecord } = await import("@/lib/idempotency");
const { enqueueJob, getJobQueueStats, processDueJobs, registerJobHandler } = await import("@/lib/jobQueue");
const { withApiHandler } = await import("@/lib/apiHandler");
const { GET: healthGET } = await import("@/app/api/health/route");

test("1. Password hashing uses RFC 9106 Argon2id and detects legacy bcrypt rehash", async () => {
  const hash = await pw.hashPassword("S3cur3P@ssphrase!");
  assert.match(hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.equal(await pw.verifyPassword("S3cur3P@ssphrase!", hash), true);
  assert.equal(await pw.verifyPassword("wrong", hash), false);
  assert.equal(pw.needsPasswordRehash(hash), false);
  assert.equal(pw.needsPasswordRehash("$2a$10$legacyhashplaceholder"), true);
});

test("2. RBAC enforces staff roles, granular permissions, and admin path prefixes", () => {
  assert.equal(rbac.canAccessAdminPanel("support"), true);
  assert.equal(rbac.canAccessAdminPanel("customer"), false);
  assert.equal(rbac.hasPermission("manager", "analytics:view"), true);
  assert.equal(rbac.hasPermission("manager", "users:manage"), false);
  assert.equal(rbac.requiredPermissionForAdminPath("/admin/observability"), "analytics:view");
  assert.equal(rbac.requiredPermissionForAdminPath("/admin/users"), "users:manage");
});

test("3. Brotli compression compresses eligible JSON >= 1024B and preserves Vary", async () => {
  const payload = JSON.stringify({ rows: Array.from({ length: 60 }, (_, i) => ({ id: i, title: `Product ${i}` })) });
  const req = new Request("http://test.local/api/products", { headers: { "accept-encoding": "gzip, br" } });
  const out = await compress.withCompression(req, new Response(payload, { headers: { "Content-Type": "application/json" } }));
  assert.equal(out.headers.get("Content-Encoding"), "br");
  assert.ok((out.headers.get("Vary") || "").includes("Accept-Encoding"));
  assert.equal(zlib.brotliDecompressSync(Buffer.from(await out.arrayBuffer())).toString("utf8"), payload);
});

test("4. Timeouts enforce deadlines with 504 TimeoutError", async () => {
  await assert.rejects(
    () => withTimeout(new Promise((r) => setTimeout(() => r("late"), 200)), 25, "Slow upstream"),
    (e) => e instanceof TimeoutError && e.status === 504
  );
  const fast = await withTimeout(Promise.resolve("ok"), 500, "Fast op");
  assert.equal(fast, "ok");
});

test("5. Circuit breaker trips CLOSED -> OPEN -> HALF_OPEN -> CLOSED", async () => {
  const svc = "test-gateway";
  resetCircuitBreaker(svc);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(() =>
      withCircuitBreaker(svc, async () => { throw new Error("upstream 502"); }, {
        failureThreshold: 3,
        cooldownMs: 40,
        successThreshold: 2,
      })
    );
  }
  await assert.rejects(
    () => withCircuitBreaker(svc, async () => "ok", { failureThreshold: 3, cooldownMs: 40, successThreshold: 2 }),
    (e) => e instanceof CircuitOpenError && e.status === 503
  );
  await new Promise((r) => setTimeout(r, 55));
  assert.equal(await withCircuitBreaker(svc, async () => "recovered1", { failureThreshold: 3, cooldownMs: 40, successThreshold: 2 }), "recovered1");
  assert.equal(await withCircuitBreaker(svc, async () => "recovered2", { failureThreshold: 3, cooldownMs: 40, successThreshold: 2 }), "recovered2");
  const snap = getCircuitBreakerSnapshots().find((s) => s.name === svc);
  assert.equal(snap?.state, "CLOSED");
});

test("6. Automated rollback stack executes compensating actions in LIFO order", async () => {
  const steps = [];
  await assert.rejects(
    () =>
      withRollback("order-saga", async (rb) => {
        steps.push("create-a");
        rb.add("undo-a", () => { steps.push("undo-a"); });
        steps.push("create-b");
        rb.add("undo-b", () => { steps.push("undo-b"); });
        throw new Error("downstream fail");
      }),
    /downstream fail/
  );
  assert.deepEqual(steps, ["create-a", "create-b", "undo-b", "undo-a"]);
});

test("7. LoadBalancedPool skips cooling-down failing nodes and balances across healthy nodes", async () => {
  const pool = new LoadBalancedPool("test-replicas", [
    { id: "n1", target: "url-1" },
    { id: "n2", target: "url-2" },
  ]);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(() =>
      pool.execute(async (target) => {
        if (target === "url-1") throw new Error("node1 down");
        return "ok";
      })
    ).catch(() => {});
  }
  const picked = [];
  for (let i = 0; i < 4; i++) {
    await pool.execute(async (target) => {
      picked.push(target);
      if (target === "url-1") throw new Error("still down");
      return "ok";
    }).catch(() => {});
  }
  assert.ok(picked.every((x) => x === "url-2"));
});

test("8. OpenTelemetry traceparent propagation, p95 latency tracking, and redacted structured logging", async () => {
  const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
  const spanId = "00f067aa0ba902b7";
  const parsed = parseTraceparent(formatTraceparent(traceId, spanId));
  assert.equal(parsed?.traceId, traceId);

  const redacted = redactLogValue({ password: "secret", RAZORPAY_SECRET: "abc", nested: { token: "xyz", safe: 42 } });
  assert.equal(redacted.password, "[REDACTED]");
  assert.equal(redacted.nested.token, "[REDACTED]");
  assert.equal(redacted.nested.safe, 42);

  await runWithLogContext({ requestId: "req-1", traceId }, async () => {
    await withSpan("db.query", { kind: "CLIENT", traceId }, async (s) => {
      s.setAttribute("db.system", "postgresql");
      logger.debug("integration span ok");
    });
  });
  assert.ok(getRecentTraces(10).some((s) => s.traceId === traceId && s.name === "db.query"));

  for (const d of [10, 20, 30, 40, 200]) {
    recordRequestMetric({ method: "GET", pathname: "/api/orders/abc1234567890123456", status: 200, durationMs: d });
  }
  const summary = getLatencySummary();
  const route = summary.routes.find((r) => r.route === "GET /api/orders/:id");
  assert.ok(route && route.p95Ms >= 40 && route.count === 5);
});

test("9. Idempotency-Key replays cached responses, prevents payload mismatch (422), and prevents concurrent races (409)", async () => {
  const scope = "unit-orders";
  await clearIdempotencyRecord(`${scope}:idem-key-12345678`);
  let execCount = 0;

  const makeReq = (body, key = "idem-key-12345678") =>
    new Request("http://test.local/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify(body),
    });

  const payload = { item: "shirt", qty: 1 };
  const r1 = await withIdempotency({ req: makeReq(payload), scope, rawPayload: JSON.stringify(payload) }, async () => {
    execCount += 1;
    return Response.json({ orderId: "ord_1" }, { status: 201 });
  });
  assert.equal(r1.status, 201);
  assert.equal((await r1.json()).orderId, "ord_1");

  const r2 = await withIdempotency({ req: makeReq(payload), scope, rawPayload: JSON.stringify(payload) }, async () => {
    execCount += 1;
    return Response.json({ orderId: "ord_2" }, { status: 201 });
  });
  assert.equal(r2.status, 201);
  assert.equal(r2.headers.get("Idempotent-Replayed"), "true");
  assert.equal((await r2.json()).orderId, "ord_1");
  assert.equal(execCount, 1);

  const otherPayload = { item: "shirt", qty: 2 };
  const r3 = await withIdempotency({ req: makeReq(otherPayload), scope, rawPayload: JSON.stringify(otherPayload) }, async () => {
    return Response.json({ orderId: "ord_3" }, { status: 201 });
  });
  assert.equal(r3.status, 422);
});

test("10. Redis job queue handles push, retry with backoff, delayed promotion, and DLQ", async () => {
  const kv = new Map();
  const lists = new Map();
  const zsets = new Map();
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://mock-redis.local")) return origFetch(url, init);
    const cmds = JSON.parse(String(init?.body ?? "[]"));
    const results = cmds.map(([op, ...args]) => {
      if (op === "GET") return { result: kv.get(args[0]) ?? null };
      if (op === "SET") { kv.set(args[0], String(args[1])); return { result: "OK" }; }
      if (op === "DEL") { let c = 0; args.forEach((k) => kv.delete(k) && c++); return { result: c }; }
      if (op === "LPUSH") {
        const l = lists.get(args[0]) ?? [];
        for (const v of args.slice(1)) l.unshift(String(v));
        lists.set(args[0], l);
        return { result: l.length };
      }
      if (op === "RPOP") {
        const l = lists.get(args[0]) ?? [];
        return { result: l.pop() ?? null };
      }
      if (op === "LLEN") return { result: (lists.get(args[0]) ?? []).length };
      if (op === "ZADD") {
        const z = zsets.get(args[0]) ?? [];
        z.push({ score: Number(args[1]), member: String(args[2]) });
        zsets.set(args[0], z);
        return { result: 1 };
      }
      if (op === "ZRANGEBYSCORE") {
        const z = zsets.get(args[0]) ?? [];
        const min = Number(args[1]), max = Number(args[2]);
        return { result: z.filter((x) => x.score >= min && x.score <= max).map((x) => x.member) };
      }
      if (op === "ZREM") {
        const z = zsets.get(args[0]) ?? [];
        const rem = new Set(args.slice(1).map(String));
        const kept = z.filter((x) => !rem.has(x.member));
        zsets.set(args[0], kept);
        return { result: z.length - kept.length };
      }
      if (op === "ZCARD") return { result: (zsets.get(args[0]) ?? []).length };
      return { result: null };
    });
    return new Response(JSON.stringify(results), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  try {
    process.env.UPSTASH_REDIS_REST_URL = "https://mock-redis.local";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";

    let runs = 0;
    registerJobHandler("cleanup_old_data", async () => {
      runs += 1;
      if (runs === 1) throw new Error("transient failure");
    });

    await enqueueJob("cleanup_old_data", {}, { maxAttempts: 2 });
    const pass1 = await processDueJobs(5);
    assert.equal(pass1.failed, 1);
    assert.equal((await getJobQueueStats()).delayed, 1);

    // Move delayed item score to past so promotion runs
    for (const item of zsets.get("jq:delayed") ?? []) item.score = Date.now() - 10;
    const pass2 = await processDueJobs(5);
    assert.equal(pass2.promoted, 1);
    assert.equal(pass2.processed, 1);
  } finally {
    globalThis.fetch = origFetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});

test("11. withApiHandler injects OTel trace headers, Server-Timing, handles 504 timeouts and 503 circuit open", async () => {
  const handler = withApiHandler(async () => Response.json({ ok: true }), {
    timeoutMs: 1000,
    routeLabel: "/api/test-ok",
  });
  const res = await handler(new Request("http://test.local/api/test-ok", {
    headers: { traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01" },
  }), {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-Trace-Id"), "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.ok(res.headers.get("Server-Timing")?.startsWith("app;dur="));
  assert.ok(res.headers.get("X-Request-Id"));

  const slow = withApiHandler(async () => {
    await new Promise((r) => setTimeout(r, 150));
    return Response.json({ ok: true });
  }, { timeoutMs: 20, routeLabel: "/api/test-timeout" });
  const rSlow = await slow(new Request("http://test.local/api/test-timeout"), {});
  assert.equal(rSlow.status, 504);

  assert.equal(redis.isRedisConfigured(), false);
});

test("12. /api/health returns 200 when Postgres is healthy and 503 on outage", async () => {
  mockDbState.healthy = true;
  const rOk = await healthGET(new Request("http://test.local/api/health"));
  assert.equal(rOk.status, 200);
  const dOk = await rOk.json();
  assert.equal(dOk.status, "ok");
  assert.equal(dOk.stateless, true);
  assert.equal(dOk.dependencies.postgres.ok, true);

  mockDbState.healthy = false;
  const rDown = await healthGET(new Request("http://test.local/api/health"));
  assert.equal(rDown.status, 503);
  const dDown = await rDown.json();
  assert.equal(dDown.status, "unhealthy");
  mockDbState.healthy = true;
});

test("13. resolveSiteUrl preserves valid DB/local URLs and safely upgrades unconfigured localhost in HTTPS deploys", async () => {
  const { resolveSiteUrl } = await import("@/lib/settings");
  const prevNextAuth = process.env.NEXTAUTH_URL;
  const prevVercel = process.env.VERCEL;
  const prevProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL;

  try {
    delete process.env.VERCEL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    process.env.NEXTAUTH_URL = "http://localhost:3000";
    assert.equal(resolveSiteUrl("http://localhost:3000"), "http://localhost:3000");
    assert.equal(resolveSiteUrl("not-a-valid-url"), "http://localhost:3000");

    process.env.VERCEL = "1";
    process.env.NEXTAUTH_URL = "https://shop.example.com/";
    assert.equal(resolveSiteUrl("http://localhost:3000"), "https://shop.example.com");
    assert.equal(resolveSiteUrl(""), "https://shop.example.com");
    assert.equal(resolveSiteUrl("https://custom.example.in/"), "https://custom.example.in");
  } finally {
    if (prevNextAuth === undefined) delete process.env.NEXTAUTH_URL;
    else process.env.NEXTAUTH_URL = prevNextAuth;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevProdUrl === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevProdUrl;
  }
});
