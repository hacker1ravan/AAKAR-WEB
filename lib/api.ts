import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import type { Session } from "next-auth";
import { requireAdmin } from "./requireAdmin";
import { audit, summarize } from "./audit";
import { clientIp, rateLimit } from "./rateLimit";
import { reportError } from "./monitor";
import { withCompression } from "./compress";
import type { Permission } from "./rbac";
import { CircuitOpenError } from "./circuitBreaker";
import { withIdempotency } from "./idempotency";
import { logger, runWithLogContext } from "./logger";
import { recordRequestMetric } from "./metrics";
import { formatTraceparent, flushTelemetry, newSpanId, newTraceId, parseTraceparent, withSpan } from "./telemetry";
import { TimeoutError, withTimeout } from "./timeout";

export const ok = (data: unknown = { success: true }, status = 200, headers?: HeadersInit) =>
  NextResponse.json(data, { status, headers });
export const fail = (error: string, status = 400, headers?: HeadersInit) =>
  NextResponse.json({ error }, { status, headers });

export const compressedOk = (req: Request, data: unknown = { success: true }, status = 200, headers?: HeadersInit) =>
  withCompression(req, ok(data, status, headers));

// Next.js 15 passes route params as a Promise; the type must match exactly for the build to pass
type Ctx = { params: Promise<Record<string, string>> };

type AdminRouteOpts<T> = {
  schema?: ZodType<T, any, any>;
  permission?: Permission;
  timeoutMs?: number;
  idempotent?: boolean;
};

// Wraps a staff API route: RBAC permission check + rate limit + timeout + OTel tracing + latency metrics + optional validation/idempotency + Brotli compression + audit logging.
export function adminRoute<T = any>(
  handler: (
    req: Request,
    c: { params: Record<string, string>; body: T; session: Session }
  ) => Promise<Response>,
  schemaOrOpts?: ZodType<T, any, any> | AdminRouteOpts<T>
) {
  const opts: AdminRouteOpts<T> =
    schemaOrOpts && "safeParse" in schemaOrOpts
      ? { schema: schemaOrOpts }
      : ((schemaOrOpts as AdminRouteOpts<T> | undefined) ?? {});

  const timeoutMs = opts.timeoutMs ?? 20_000;

  return async (req: Request, ctx: Ctx) => {
    const startMs = Date.now();
    const url = new URL(req.url);
    const routePath = url.pathname;
    const incomingTrace = parseTraceparent(req.headers.get("traceparent"));
    const traceId = incomingTrace?.traceId || newTraceId();
    const requestId = req.headers.get("x-request-id")?.trim() || crypto.randomUUID().slice(0, 16);
    const ip = clientIp(req);

    return runWithLogContext(
      { requestId, traceId, method: req.method, route: routePath, ip },
      async () => {
        const session = await requireAdmin(opts.permission);
        if (!session) return fail("Forbidden", 403);

        const user = session.user as { id?: string; role?: string; email?: string | null };
        const staffId = user?.id ?? "unknown";
        if (!(await rateLimit(`admin-api:${staffId}:${ip}`, 300, 300))) {
          return fail("Too many admin requests. Please slow down.", 429, { "Retry-After": "60" });
        }

        let rawText = "";
        let body = undefined as T;
        if (opts.schema) {
          rawText = await req.text().catch(() => "");
          let parsedJson: unknown = null;
          try {
            parsedJson = rawText ? JSON.parse(rawText) : null;
          } catch {
            parsedJson = null;
          }
          const p = opts.schema.safeParse(parsedJson);
          if (!p.success) {
            const i = p.error.issues[0];
            return fail(`${i.path.join(".") || "request"}: ${i.message}`);
          }
          body = p.data;
        } else if (opts.idempotent && !["GET", "HEAD"].includes(req.method)) {
          rawText = await req.clone().text().catch(() => "");
        }

        let res: Response;
        let spanId = newSpanId();

        try {
          res = await withSpan(
            `${req.method} ${routePath}`,
            {
              kind: "SERVER",
              traceId,
              parentSpanId: incomingTrace?.parentSpanId,
              attributes: {
                "http.request.method": req.method,
                "url.path": routePath,
                "enduser.id": staffId,
                "enduser.role": user.role ?? "",
              },
            },
            async (span) => {
              spanId = span.spanId;
              const params = (await ctx?.params) ?? {};
              const exec = async () => {
                const r = await handler(req, { params, body, session });
                if ((req.method !== "GET" || routePath.includes("/export")) && r.status < 400 && routePath !== "/api/admin/upload") {
                  const target = params.id || params.slug || "";
                  const details = summarize(body) || (routePath.includes("/export") && url.search ? url.search.slice(0, 200) : "");
                  await audit({
                    actor: session.user as any,
                    action: `${req.method} ${routePath}`,
                    target,
                    details,
                    ip,
                  });
                }
                return r;
              };

              const out = await withTimeout(
                opts.idempotent && !["GET", "HEAD"].includes(req.method)
                  ? withIdempotency(
                      { req, scope: `admin:${staffId}:${routePath}:${req.method}`, rawPayload: rawText },
                      exec
                    )
                  : exec(),
                timeoutMs,
                `${req.method} ${routePath}`
              );
              span.setAttribute("http.response.status_code", out.status);
              return out;
            }
          );
        } catch (e: any) {
          if (e instanceof TimeoutError) {
            logger.warn("Admin API request timed out", { route: routePath, timeoutMs, staffId });
            res = fail("Request timed out. Please try again.", 504);
          } else if (e instanceof CircuitOpenError) {
            logger.warn("Admin API downstream circuit open", { route: routePath, service: e.service });
            res = fail(e.message, 503, { "Retry-After": String(e.retryAfterSec) });
          } else if (e?.code === "P2025") {
            res = fail("Not found", 404);
          } else if (e?.code === "P2002") {
            res = fail("A record with this value already exists", 409);
          } else {
            logger.error("Admin API error", { route: routePath, error: e });
            await reportError(e, `${req.method} ${routePath}`);
            res = fail("Server error", 500);
          }
        }

        const compressed = await withCompression(req, res);
        const durationMs = Math.max(0, Date.now() - startMs);
        recordRequestMetric({ method: req.method, pathname: routePath, status: compressed.status, durationMs });

        const headers = new Headers(compressed.headers);
        headers.set("X-Request-Id", requestId);
        headers.set("X-Trace-Id", traceId);
        headers.set("traceparent", formatTraceparent(traceId, spanId));
        headers.set("X-Response-Time", `${durationMs}ms`);
        headers.set("Server-Timing", `app;dur=${durationMs}`);

        logger.info("admin.request", { status: compressed.status, durationMs, userId: staffId, role: user.role });
        void flushTelemetry();

        return new Response(compressed.body, {
          status: compressed.status,
          statusText: compressed.statusText,
          headers,
        });
      }
    );
  };
}
