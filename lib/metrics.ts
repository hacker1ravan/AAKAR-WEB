import { logger } from "./logger";

const MAX_SAMPLES_PER_ROUTE = 250;
const MAX_ROUTES_TRACKED = 80;

export const P95_ALERT_THRESHOLD_MS = Math.max(
  200,
  Number(process.env.API_P95_ALERT_MS || "1500") || 1500
);

export type RouteLatencyBucket = {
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
  lastAt: string;
  breachingP95: boolean;
};

type MutableRouteBucket = {
  samples: number[];
  count: number;
  errors4xx: number;
  errors5xx: number;
  sumMs: number;
  maxMs: number;
  lastMs: number;
  lastAt: string;
};

const g = globalThis as unknown as {
  __aakarLatencyBuckets?: Map<string, MutableRouteBucket>;
};

function buckets(): Map<string, MutableRouteBucket> {
  if (!g.__aakarLatencyBuckets) g.__aakarLatencyBuckets = new Map();
  return g.__aakarLatencyBuckets;
}

export function normalizeMetricRoute(method: string, pathname: string): string {
  const clean = pathname
    .split("/")
    .map((seg) => {
      if (!seg) return seg;
      // Collapse CUID/UUID/numeric/token IDs into :id so cardinality stays bounded
      if (/^[0-9]+$/.test(seg) || /^[0-9a-f-]{16,}$/i.test(seg) || /^c[a-z0-9]{16,}$/i.test(seg)) {
        return ":id";
      }
      return seg;
    })
    .join("/");
  return `${method.toUpperCase()} ${clean}`;
}

export function computePercentile(samples: number[], percentile: number): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((percentile / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return Number(sorted[idx].toFixed(1));
}

export function recordRequestMetric(opts: {
  method: string;
  pathname: string;
  status: number;
  durationMs: number;
}): RouteLatencyBucket {
  const key = normalizeMetricRoute(opts.method, opts.pathname);
  const dur = Math.max(0, Number.isFinite(opts.durationMs) ? opts.durationMs : 0);
  const map = buckets();

  if (!map.has(key) && map.size >= MAX_ROUTES_TRACKED) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }

  let b = map.get(key);
  if (!b) {
    b = {
      samples: [],
      count: 0,
      errors4xx: 0,
      errors5xx: 0,
      sumMs: 0,
      maxMs: 0,
      lastMs: 0,
      lastAt: new Date().toISOString(),
    };
    map.set(key, b);
  }

  b.count += 1;
  if (opts.status >= 500) b.errors5xx += 1;
  else if (opts.status >= 400) b.errors4xx += 1;
  b.sumMs += dur;
  if (dur > b.maxMs) b.maxMs = dur;
  b.lastMs = Number(dur.toFixed(1));
  b.lastAt = new Date().toISOString();
  b.samples.push(dur);
  if (b.samples.length > MAX_SAMPLES_PER_ROUTE) b.samples.shift();

  const p95Ms = computePercentile(b.samples, 95);
  const breachingP95 = b.count >= 5 && p95Ms > P95_ALERT_THRESHOLD_MS;

  if (dur > P95_ALERT_THRESHOLD_MS) {
    logger.warn("Slow API request exceeded latency threshold", {
      metricRoute: key,
      durationMs: Math.round(dur),
      p95Ms,
      thresholdMs: P95_ALERT_THRESHOLD_MS,
      status: opts.status,
    });
  }

  return {
    route: key,
    count: b.count,
    errors4xx: b.errors4xx,
    errors5xx: b.errors5xx,
    p50Ms: computePercentile(b.samples, 50),
    p95Ms,
    p99Ms: computePercentile(b.samples, 99),
    avgMs: Number((b.sumMs / b.count).toFixed(1)),
    maxMs: Number(b.maxMs.toFixed(1)),
    lastMs: b.lastMs,
    lastAt: b.lastAt,
    breachingP95,
  };
}

export function getLatencySummary(): {
  thresholdMs: number;
  totalRequests: number;
  totalErrors5xx: number;
  overallP50Ms: number;
  overallP95Ms: number;
  overallP99Ms: number;
  routes: RouteLatencyBucket[];
} {
  const allSamples: number[] = [];
  let totalRequests = 0;
  let totalErrors5xx = 0;
  const routes: RouteLatencyBucket[] = [];

  for (const [route, b] of buckets().entries()) {
    totalRequests += b.count;
    totalErrors5xx += b.errors5xx;
    allSamples.push(...b.samples);
    const p95Ms = computePercentile(b.samples, 95);
    routes.push({
      route,
      count: b.count,
      errors4xx: b.errors4xx,
      errors5xx: b.errors5xx,
      p50Ms: computePercentile(b.samples, 50),
      p95Ms,
      p99Ms: computePercentile(b.samples, 99),
      avgMs: b.count ? Number((b.sumMs / b.count).toFixed(1)) : 0,
      maxMs: Number(b.maxMs.toFixed(1)),
      lastMs: b.lastMs,
      lastAt: b.lastAt,
      breachingP95: b.count >= 5 && p95Ms > P95_ALERT_THRESHOLD_MS,
    });
  }

  routes.sort((a, b) => b.p95Ms - a.p95Ms || b.count - a.count);

  return {
    thresholdMs: P95_ALERT_THRESHOLD_MS,
    totalRequests,
    totalErrors5xx,
    overallP50Ms: computePercentile(allSamples, 50),
    overallP95Ms: computePercentile(allSamples, 95),
    overallP99Ms: computePercentile(allSamples, 99),
    routes,
  };
}
