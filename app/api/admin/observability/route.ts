import { z } from "zod";
import { adminRoute, fail, ok } from "@/lib/api";
import { getLatencySummary } from "@/lib/metrics";
import { getCircuitBreakerSnapshots, resetCircuitBreaker } from "@/lib/circuitBreaker";
import { getRecentTraces } from "@/lib/telemetry";
import { getLoadBalancerSnapshots } from "@/lib/loadBalancer";
import { getJobQueueStats, processDueJobs } from "@/lib/jobQueue";
import { getAutomatedBackupHistory, runAutomatedBackup } from "@/lib/backup";
import { isRedisConfigured, redisPing } from "@/lib/redis";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async () => {
  const [queue, backups, redisStatus] = await Promise.all([
    getJobQueueStats(),
    getAutomatedBackupHistory(8),
    isRedisConfigured() ? redisPing() : Promise.resolve({ ok: false, latencyMs: 0 }),
  ]);

  return ok({
    latency: getLatencySummary(),
    circuitBreakers: getCircuitBreakerSnapshots(),
    loadBalancers: getLoadBalancerSnapshots(),
    traces: getRecentTraces(30),
    queue,
    backups,
    redis: { configured: isRedisConfigured(), ...redisStatus },
  });
}, { permission: "analytics:view" });

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reset_breaker"), service: z.string().min(1).max(60) }),
  z.object({ action: z.literal("drain_queue"), limit: z.number().int().min(1).max(100).optional() }),
  z.object({ action: z.literal("run_backup"), scope: z.enum(["full", "catalog"]).optional() }),
]);

export const POST = adminRoute(async (_, { body, session }) => {
  if (body.action === "reset_breaker") {
    resetCircuitBreaker(body.service);
    return ok({ ok: true, circuitBreakers: getCircuitBreakerSnapshots() });
  }
  if (body.action === "drain_queue") {
    const res = await processDueJobs(body.limit ?? 25);
    return ok({ ok: true, ...res, queue: await getJobQueueStats() });
  }
  if (body.action === "run_backup") {
    const role = (session.user as { role?: string })?.role ?? "";
    if (role !== "admin") return fail("Forbidden", 403);
    const summary = await runAutomatedBackup(body.scope ?? "full", "manual-trigger");
    return ok({ ok: true, backup: summary });
  }
  return fail("Unsupported action", 400);
}, { schema: actionSchema, permission: "analytics:view" });
