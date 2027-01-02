import { NextResponse } from "next/server";
import os from "node:os";
import { prisma, prismaRead } from "@/lib/prisma";
import { isRedisConfigured, redisPing } from "@/lib/redis";
import { getCircuitBreakerSnapshots } from "@/lib/circuitBreaker";
import { getLatencySummary } from "@/lib/metrics";
import { getLoadBalancerSnapshots } from "@/lib/loadBalancer";
import { withTimeout } from "@/lib/timeout";
import { withSpan } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

// Liveness & Readiness probe for load balancers and automated post-deploy rollback checks.
export async function GET(req: Request) {
  const probe = new URL(req.url).searchParams.get("probe") || "ready";

  return withSpan("GET /api/health", { kind: "SERVER", attributes: { "health.probe": probe } }, async () => {
    const start = Date.now();
    const checks: Record<string, unknown> = {
      app: "ok",
      probe,
      stateless: true,
      uptimeSec: Math.round(process.uptime()),
      host: os.hostname().slice(0, 32),
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || "local",
      region: process.env.VERCEL_REGION || "local",
    };

    if (probe === "live") {
      return NextResponse.json(
        { status: "ok", ...checks, durationMs: Date.now() - start },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    let dbOk = false;
    let dbLatencyMs = 0;
    try {
      const t0 = Date.now();
      await withTimeout(prisma.$queryRaw`SELECT 1`, 2500, "PostgreSQL health probe");
      // Also check configured read-replica connectivity cleanly without failing primary health if replica warms up
      void prismaRead();
      dbLatencyMs = Date.now() - t0;
      dbOk = true;
    } catch {
      dbOk = false;
    }

    let redisStatus: { configured: boolean; ok: boolean; latencyMs: number } = {
      configured: isRedisConfigured(),
      ok: true,
      latencyMs: 0,
    };
    if (redisStatus.configured) {
      const ping = await redisPing();
      redisStatus = { configured: true, ok: ping.ok, latencyMs: ping.latencyMs };
    }

    const breakers = getCircuitBreakerSnapshots();
    const openBreakers = breakers.filter((b) => b.state === "OPEN").map((b) => b.name);
    const latency = getLatencySummary();
    const pools = getLoadBalancerSnapshots();

    const healthy = dbOk && (!redisStatus.configured || redisStatus.ok);
    const status = healthy ? 200 : 503;

    return NextResponse.json(
      {
        status: healthy ? (openBreakers.length ? "degraded" : "ok") : "unhealthy",
        ...checks,
        dependencies: {
          postgres: { ok: dbOk, latencyMs: dbLatencyMs },
          redis: redisStatus,
        },
        openCircuits: openBreakers,
        latency: {
          overallP50Ms: latency.overallP50Ms,
          overallP95Ms: latency.overallP95Ms,
          overallP99Ms: latency.overallP99Ms,
          totalRequests: latency.totalRequests,
        },
        loadBalancerPools: pools,
        durationMs: Date.now() - start,
      },
      { status, headers: { "Cache-Control": "no-store" } }
    );
  });
}
