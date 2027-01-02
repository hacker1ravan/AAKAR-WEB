import crypto from "node:crypto";
import { getLogContext, logger, runWithLogContext } from "./logger";

export type SpanKind = "SERVER" | "CLIENT" | "INTERNAL";

export type SpanAttributes = Record<string, string | number | boolean | undefined>;

export type SpanRecord = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: SpanKind;
  startMs: number;
  endMs: number;
  durationMs: number;
  status: "OK" | "ERROR";
  attributes: Record<string, string | number | boolean>;
  errorMessage?: string;
};

const MAX_RECENT_SPANS = 120;
const OTLP_FLUSH_THRESHOLD = 20;

const g = globalThis as unknown as {
  __aakarSpans?: SpanRecord[];
  __aakarOtlpQueue?: SpanRecord[];
  __aakarOtlpFlushing?: Promise<void> | null;
};

function recentSpans(): SpanRecord[] {
  if (!g.__aakarSpans) g.__aakarSpans = [];
  return g.__aakarSpans;
}

function otlpQueue(): SpanRecord[] {
  if (!g.__aakarOtlpQueue) g.__aakarOtlpQueue = [];
  return g.__aakarOtlpQueue;
}

export function newTraceId(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function newSpanId(): string {
  return crypto.randomBytes(8).toString("hex");
}

export function parseTraceparent(header: string | null | undefined): {
  traceId: string;
  parentSpanId: string;
  flags: string;
} | null {
  if (!header) return null;
  const m = header.trim().match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i);
  if (!m) return null;
  if (/^0+$/.test(m[1]) || /^0+$/.test(m[2])) return null;
  return { traceId: m[1].toLowerCase(), parentSpanId: m[2].toLowerCase(), flags: m[3].toLowerCase() };
}

export function formatTraceparent(traceId: string, spanId: string, sampled = true): string {
  return `00-${traceId}-${spanId}-${sampled ? "01" : "00"}`;
}

function sanitizeAttributes(attrs?: SpanAttributes): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!attrs) return out;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined) continue;
    out[k] = typeof v === "string" ? v.slice(0, 300) : v;
  }
  return out;
}

function parseOtlpHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const raw = process.env.OTEL_EXPORTER_OTLP_HEADERS?.trim();
  if (!raw) return headers;
  for (const pair of raw.split(",")) {
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key && val) headers[key] = decodeURIComponent(val);
  }
  return headers;
}

function toOtlpPayload(spans: SpanRecord[]) {
  const kindNum: Record<SpanKind, number> = { INTERNAL: 1, SERVER: 2, CLIENT: 3 };
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: process.env.OTEL_SERVICE_NAME || "aakar-web" } },
            { key: "deployment.environment", value: { stringValue: process.env.VERCEL_ENV || process.env.NODE_ENV || "development" } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "aakar-web.tracer", version: "1.0.0" },
            spans: spans.map((s) => ({
              traceId: s.traceId,
              spanId: s.spanId,
              ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
              name: s.name,
              kind: kindNum[s.kind],
              startTimeUnixNano: String(Math.round(s.startMs * 1_000_000)),
              endTimeUnixNano: String(Math.round(s.endMs * 1_000_000)),
              attributes: Object.entries(s.attributes).map(([key, val]) => ({
                key,
                value:
                  typeof val === "boolean"
                    ? { boolValue: val }
                    : typeof val === "number"
                      ? Number.isInteger(val)
                        ? { intValue: String(val) }
                        : { doubleValue: val }
                      : { stringValue: val },
              })),
              status: {
                code: s.status === "ERROR" ? 2 : 1,
                ...(s.errorMessage ? { message: s.errorMessage } : {}),
              },
            })),
          },
        ],
      },
    ],
  };
}

export async function flushTelemetry(): Promise<void> {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim().replace(/\/$/, "");
  const queue = otlpQueue();
  if (!endpoint || !queue.length) return;
  if (g.__aakarOtlpFlushing) return g.__aakarOtlpFlushing;

  const batch = queue.splice(0, 50);
  const url = endpoint.endsWith("/v1/traces") ? endpoint : `${endpoint}/v1/traces`;

  g.__aakarOtlpFlushing = (async () => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: parseOtlpHeaders(),
        body: JSON.stringify(toOtlpPayload(batch)),
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) {
        logger.debug("OTLP span export rejected", { status: res.status, count: batch.length });
      }
    } catch {
      // Telemetry export is strictly best-effort and must never fail user requests.
    } finally {
      g.__aakarOtlpFlushing = null;
    }
  })();

  return g.__aakarOtlpFlushing;
}

function recordSpan(span: SpanRecord) {
  const ring = recentSpans();
  ring.unshift(span);
  if (ring.length > MAX_RECENT_SPANS) ring.length = MAX_RECENT_SPANS;

  if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()) {
    const queue = otlpQueue();
    queue.push(span);
    if (queue.length >= OTLP_FLUSH_THRESHOLD) {
      void flushTelemetry();
    }
  }
}

export function getRecentTraces(limit = 40): SpanRecord[] {
  return recentSpans().slice(0, Math.max(1, Math.min(limit, MAX_RECENT_SPANS)));
}

export async function withSpan<T>(
  name: string,
  opts: {
    kind?: SpanKind;
    traceId?: string;
    parentSpanId?: string;
    attributes?: SpanAttributes;
  },
  fn: (span: {
    traceId: string;
    spanId: string;
    setAttribute: (k: string, v: string | number | boolean) => void;
    recordError: (err: unknown) => void;
  }) => Promise<T>
): Promise<T> {
  const parentCtx = getLogContext();
  const traceId = opts.traceId || parentCtx.traceId || newTraceId();
  const parentSpanId = opts.parentSpanId || parentCtx.spanId;
  const spanId = newSpanId();
  const attrs = sanitizeAttributes(opts.attributes);
  const startMs = Date.now();
  let status: "OK" | "ERROR" = "OK";
  let errorMessage: string | undefined;

  const spanHandle = {
    traceId,
    spanId,
    setAttribute: (k: string, v: string | number | boolean) => {
      attrs[k] = typeof v === "string" ? v.slice(0, 300) : v;
    },
    recordError: (err: unknown) => {
      status = "ERROR";
      errorMessage = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
      attrs["error.type"] = err instanceof Error ? err.name : "Error";
    },
  };

  return runWithLogContext({ traceId, spanId }, async () => {
    try {
      return await fn(spanHandle);
    } catch (err) {
      spanHandle.recordError(err);
      throw err;
    } finally {
      const endMs = Date.now();
      recordSpan({
        traceId,
        spanId,
        ...(parentSpanId ? { parentSpanId } : {}),
        name,
        kind: opts.kind ?? "INTERNAL",
        startMs,
        endMs,
        durationMs: Math.max(0, endMs - startMs),
        status,
        attributes: attrs,
        ...(errorMessage ? { errorMessage } : {}),
      });
    }
  });
}
