import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { withCompression } from "./compress";
import { CircuitOpenError } from "./circuitBreaker";
import { withIdempotency } from "./idempotency";
import { logger, runWithLogContext } from "./logger";
import { recordRequestMetric } from "./metrics";
import { reportError } from "./monitor";
import { clientIp } from "./rateLimit";
import { formatTraceparent, flushTelemetry, newSpanId, newTraceId, parseTraceparent, withSpan } from "./telemetry";
import { TimeoutError, withTimeout } from "./timeout";

export type ApiHandlerOptions = {
  timeoutMs?: number;
  compress?: boolean;
  idempotent?: boolean;
  idempotencyScope?: string;
  routeLabel?: string;
};

// Wraps public/customer App Router handlers with OTel spans, structured JSON logging,
// p95 latency tracking, explicit execution timeouts, circuit-breaker 503 handling,
// optional Idempotency-Key deduplication, and optional Brotli compression.
export function withApiHandler<C = any>(
  handler: (req: Request, ctx: C) => Promise<Response>,
  opts: ApiHandlerOptions = {}
) {
  const timeoutMs = opts.timeoutMs ?? 12_000;

  return async (req: Request, ctx: C): Promise<Response> => {
    const startMs = Date.now();
    const url = new URL(req.url);
    const routeLabel = opts.routeLabel || url.pathname;
    const incomingTrace = parseTraceparent(req.headers.get("traceparent"));
    const traceId = incomingTrace?.traceId || newTraceId();
    const requestId = req.headers.get("x-request-id")?.trim() || crypto.randomUUID().slice(0, 16);
    const ip = clientIp(req);

    return runWithLogContext(
      {
        requestId,
        traceId,
        method: req.method,
        route: routeLabel,
        ip,
      },
      async () => {
        let res: Response;
        let spanId = newSpanId();

        try {
          res = await withSpan(
            `${req.method} ${routeLabel}`,
            {
              kind: "SERVER",
              traceId,
              parentSpanId: incomingTrace?.parentSpanId,
              attributes: {
                "http.request.method": req.method,
                "url.path": routeLabel,
                "client.address": ip,
              },
            },
            async (span) => {
              spanId = span.spanId;

              const exec = async () => {
                if (opts.idempotent && !["GET", "HEAD"].includes(req.method)) {
                  // Clone so handler can read body normally even after hashing payload for idempotency check
                  const cloned = req.clone();
                  const rawBody = await cloned.text().catch(() => "");
                  const scope = `${opts.idempotencyScope || routeLabel}:${req.method}:${ip}`;
                  return withIdempotency({ req, scope, rawPayload: rawBody }, () => handler(req, ctx));
                }
                return handler(req, ctx);
              };

              const out = await withTimeout(exec(), timeoutMs, `${req.method} ${routeLabel}`);
              span.setAttribute("http.response.status_code", out.status);
              return out;
            }
          );
        } catch (err) {
          if (err instanceof TimeoutError) {
            logger.warn("API request timed out", { route: routeLabel, timeoutMs });
            res = NextResponse.json(
              { error: "Request timed out. Please try again.", requestId },
              { status: 504 }
            );
          } else if (err instanceof CircuitOpenError) {
            logger.warn("Circuit open short-circuit", { route: routeLabel, service: err.service });
            res = NextResponse.json(
              { error: err.message, requestId },
              { status: 503, headers: { "Retry-After": String(err.retryAfterSec) } }
            );
          } else {
            logger.error("Unhandled API exception", { route: routeLabel, error: err });
            await reportError(err, `${req.method} ${routeLabel}`);
            res = NextResponse.json({ error: "Server error", requestId }, { status: 500 });
          }
        }

        if (opts.compress) {
          res = await withCompression(req, res);
        }

        const durationMs = Math.max(0, Date.now() - startMs);
        recordRequestMetric({
          method: req.method,
          pathname: routeLabel,
          status: res.status,
          durationMs,
        });

        const headers = new Headers(res.headers);
        headers.set("X-Request-Id", requestId);
        headers.set("X-Trace-Id", traceId);
        headers.set("traceparent", formatTraceparent(traceId, spanId));
        headers.set("X-Response-Time", `${durationMs}ms`);
        headers.set("Server-Timing", `app;dur=${durationMs}`);

        logger.info("api.request", {
          status: res.status,
          durationMs,
        });

        void flushTelemetry();

        return new Response(res.body, {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
      }
    );
  };
}
