"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/fetcher";
import { useAction } from "@/lib/hooks";
import { fmtDateTime } from "@/lib/format";
import { FormMessage, Section } from "@/components/ui/fields";
import { AdminPageSkeleton } from "@/components/ui/Skeleton";

type ObservabilityData = {
  latency: {
    thresholdMs: number;
    totalRequests: number;
    totalErrors5xx: number;
    overallP50Ms: number;
    overallP95Ms: number;
    overallP99Ms: number;
    routes: Array<{
      route: string;
      count: number;
      errors4xx: number;
      errors5xx: number;
      p50Ms: number;
      p95Ms: number;
      p99Ms: number;
      avgMs: number;
      maxMs: number;
      lastMs: number;
      breachingP95: boolean;
    }>;
  };
  circuitBreakers: Array<{
    name: string;
    state: "CLOSED" | "OPEN" | "HALF_OPEN";
    failures: number;
    successes: number;
    openedAt: string | null;
    lastError: string | null;
    nextAttemptInMs: number;
  }>;
  loadBalancers: Array<{
    pool: string;
    nodes: Array<{
      id: string;
      healthy: boolean;
      ewmaLatencyMs: number;
      activeRequests: number;
      consecutiveFailures: number;
    }>;
  }>;
  traces: Array<{
    traceId: string;
    spanId: string;
    parentSpanId?: string;
    name: string;
    kind: string;
    durationMs: number;
    status: "OK" | "ERROR";
    startMs: number;
    errorMessage?: string;
  }>;
  queue: {
    backend: "redis" | "after";
    pending: number;
    delayed: number;
    dlq: number;
    enqueued: number;
    processed: number;
    failed: number;
    lastRunAt: string | null;
  };
  backups: {
    history: Array<{
      id: string;
      createdAt: string;
      scope: string;
      trigger?: string;
      checksumSha256?: string;
      compressedBytes?: number;
    }>;
    latestRedisMeta: { exportedAt?: string; checksumSha256?: string; compressedBytes?: number } | null;
  };
  redis: { configured: boolean; ok: boolean; latencyMs: number };
};

export default function AdminObservabilityPage() {
  const [data, setData] = useState<ObservabilityData | null>(null);
  const [err, setErr] = useState("");
  const { run, loading, msg, status } = useAction();

  const load = () =>
    api<ObservabilityData>("/api/admin/observability")
      .then((d) => {
        setData(d);
        setErr("");
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : "Failed to load telemetry"));

  useEffect(() => {
    load();
  }, []);

  if (!data && !err) return <AdminPageSkeleton />;

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Reliability &amp; Scale</p>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">System Observability</h1>
          <p className="text-sm text-[var(--ink-soft)] mt-1">
            Live p50/p95/p99 API latency, OpenTelemetry trace spans, circuit breakers, background jobs, and automated backups.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={load}>
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={loading}
            onClick={() =>
              run(async () => {
                await api("/api/admin/observability", "POST", { action: "drain_queue", limit: 25 });
                await load();
              }, "Background queue drained")
            }
          >
            Drain job queue
          </button>
        </div>
      </div>

      <FormMessage msg={msg} status={status} />
      {err && <p className="text-sm text-[var(--danger)]">{err}</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="stat-card">
              <p className="stat-label">p95 API latency</p>
              <p className={`stat-value tabular-nums ${data.latency.overallP95Ms > data.latency.thresholdMs ? "!text-[var(--danger)]" : ""}`}>
                {data.latency.overallP95Ms}ms
              </p>
              <p className="text-xs text-[var(--ink-soft)] mt-1">Target &lt; {data.latency.thresholdMs}ms</p>
            </div>
            <div className="stat-card">
              <p className="stat-label">p50 / p99</p>
              <p className="stat-value tabular-nums text-xl">{data.latency.overallP50Ms} / {data.latency.overallP99Ms}ms</p>
              <p className="text-xs text-[var(--ink-soft)] mt-1">{data.latency.totalRequests} requests tracked</p>
            </div>
            <div className="stat-card">
              <p className="stat-label">5xx errors</p>
              <p className={`stat-value tabular-nums ${data.latency.totalErrors5xx > 0 ? "!text-[var(--danger)]" : ""}`}>
                {data.latency.totalErrors5xx}
              </p>
              <p className="text-xs text-[var(--ink-soft)] mt-1">Current runtime window</p>
            </div>
            <div className="stat-card">
              <p className="stat-label">Redis</p>
              <p className="stat-value text-xl">
                {data.redis.configured ? (data.redis.ok ? `OK (${data.redis.latencyMs}ms)` : "Down") : "Fallback"}
              </p>
              <p className="text-xs text-[var(--ink-soft)] mt-1">{data.redis.configured ? "Distributed cache/queue" : "Postgres + Next.js cache"}</p>
            </div>
            <div className="stat-card">
              <p className="stat-label">Job Queue ({data.queue.backend})</p>
              <p className="stat-value tabular-nums text-xl">{data.queue.pending} pending</p>
              <p className="text-xs text-[var(--ink-soft)] mt-1">
                {data.queue.processed} done · {data.queue.dlq} DLQ
              </p>
            </div>
          </div>

          <Section title="Route Latency Breakdown (p50 / p95 / p99)">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Route</th>
                    <th>Reqs</th>
                    <th>p50</th>
                    <th>p95</th>
                    <th>p99</th>
                    <th>Max</th>
                    <th>4xx / 5xx</th>
                  </tr>
                </thead>
                <tbody>
                  {data.latency.routes.map((r) => (
                    <tr key={r.route}>
                      <td className="font-mono text-xs">{r.route}</td>
                      <td className="tabular-nums">{r.count}</td>
                      <td className="tabular-nums">{r.p50Ms}ms</td>
                      <td className={`tabular-nums font-medium ${r.breachingP95 ? "text-[var(--danger)]" : ""}`}>
                        {r.p95Ms}ms
                      </td>
                      <td className="tabular-nums">{r.p99Ms}ms</td>
                      <td className="tabular-nums">{r.maxMs}ms</td>
                      <td className="tabular-nums">
                        {r.errors4xx} / <span className={r.errors5xx > 0 ? "text-[var(--danger)] font-semibold" : ""}>{r.errors5xx}</span>
                      </td>
                    </tr>
                  ))}
                  {!data.latency.routes.length && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-sm text-[var(--ink-soft)]">
                        No route latency samples recorded in this worker yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Section>

          <div className="grid md:grid-cols-2 gap-4">
            <Section title="Circuit Breakers">
              {data.circuitBreakers.length ? (
                <div className="space-y-2 text-sm">
                  {data.circuitBreakers.map((b) => (
                    <div key={b.name} className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--line)] p-2.5">
                      <div className="min-w-0">
                        <p className="font-medium">{b.name}</p>
                        <p className="text-xs text-[var(--ink-soft)] truncate">
                          State: <b>{b.state}</b> · Failures: {b.failures}
                          {b.lastError ? ` · ${b.lastError}` : ""}
                        </p>
                      </div>
                      {b.state !== "CLOSED" && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm shrink-0"
                          disabled={loading}
                          onClick={() =>
                            run(async () => {
                              await api("/api/admin/observability", "POST", { action: "reset_breaker", service: b.name });
                              await load();
                            }, `Reset circuit breaker: ${b.name}`)
                          }
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-[var(--ink-soft)]">All downstream dependencies healthy (no breakers tripped).</p>
              )}
            </Section>

            <Section title="Automated Backups &amp; Load Balancer Pools">
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--ink-soft)]">Recent scheduled snapshots</span>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={loading}
                    onClick={() =>
                      run(async () => {
                        await api("/api/admin/observability", "POST", { action: "run_backup", scope: "full" });
                        await load();
                      }, "Automated backup snapshot completed")
                    }
                  >
                    Snapshot now
                  </button>
                </div>
                {data.backups.history.length ? (
                  <ul className="space-y-1.5 text-xs">
                    {data.backups.history.slice(0, 5).map((h) => (
                      <li key={h.id} className="flex justify-between gap-2 border-b border-[var(--line)] pb-1">
                        <span>{fmtDateTime(h.createdAt)} · {h.scope} ({h.trigger ?? "cron"})</span>
                        <span className="font-mono text-[var(--ink-soft)]">{h.checksumSha256 ?? "-"}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-[var(--ink-soft)]">No automated backups recorded yet.</p>
                )}

                {data.loadBalancers.length > 0 && (
                  <div className="pt-2 border-t border-[var(--line)] space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Replica pools</p>
                    {data.loadBalancers.map((pool) => (
                      <div key={pool.pool} className="text-xs space-y-1">
                        <p className="font-medium">{pool.pool}</p>
                        {pool.nodes.map((n) => (
                          <p key={n.id} className="text-[var(--ink-soft)]">
                            {n.id}: {n.healthy ? "Healthy" : "Cooling"} · EWMA {n.ewmaLatencyMs}ms
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Section>
          </div>

          <Section title="Recent OpenTelemetry Spans">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Span</th>
                    <th>Trace ID</th>
                    <th>Kind</th>
                    <th>Status</th>
                    <th>Duration</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {data.traces.map((t) => (
                    <tr key={`${t.traceId}-${t.spanId}`}>
                      <td className="font-mono text-xs">{t.name}</td>
                      <td className="font-mono text-xs text-[var(--ink-soft)]">{t.traceId.slice(0, 12)}…</td>
                      <td className="text-xs">{t.kind}</td>
                      <td className={t.status === "ERROR" ? "text-[var(--danger)] font-medium" : "text-[var(--ok)]"}>{t.status}</td>
                      <td className="tabular-nums">{t.durationMs}ms</td>
                      <td className="text-xs text-[var(--ink-soft)]">{fmtDateTime(new Date(t.startMs))}</td>
                    </tr>
                  ))}
                  {!data.traces.length && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-sm text-[var(--ink-soft)]">
                        No trace spans captured yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
