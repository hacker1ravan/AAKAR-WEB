import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import type { Session } from "next-auth";
import { requireAdmin } from "./requireAdmin";
import { audit, summarize } from "./audit";
import { clientIp, rateLimit } from "./rateLimit";
import { reportError } from "./monitor";
import { withCompression } from "./compress";
import type { Permission } from "./rbac";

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
};

// Wraps a staff API route: RBAC permission check + rate limit + optional body validation + Brotli compression + audit logging.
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

  return async (req: Request, ctx: Ctx) => {
    const session = await requireAdmin(opts.permission);
    if (!session) return fail("Forbidden", 403);

    const staffId = (session.user as { id?: string })?.id ?? "unknown";
    const ip = clientIp(req);
    if (!(await rateLimit(`admin-api:${staffId}:${ip}`, 300, 300))) {
      return fail("Too many admin requests. Please slow down.", 429, { "Retry-After": "60" });
    }

    let body = undefined as T;
    if (opts.schema) {
      const p = opts.schema.safeParse(await req.json().catch(() => null));
      if (!p.success) {
        const i = p.error.issues[0];
        return fail(`${i.path.join(".") || "request"}: ${i.message}`);
      }
      body = p.data;
    }
    try {
      const params = (await ctx?.params) ?? {};
      const res = await handler(req, { params, body, session });
      const url = new URL(req.url);
      const path = url.pathname;
      if ((req.method !== "GET" || path.includes("/export")) && res.status < 400 && path !== "/api/admin/upload") {
        const target = params.id || params.slug || "";
        const details = summarize(body) || (path.includes("/export") && url.search ? url.search.slice(0, 200) : "");
        await audit({
          actor: session.user as any,
          action: `${req.method} ${path}`,
          target,
          details,
          ip,
        });
      }
      return await withCompression(req, res);
    } catch (e: any) {
      if (e?.code === "P2025") return fail("Not found", 404);
      if (e?.code === "P2002") return fail("A record with this value already exists", 409);
      await reportError(e, `${req.method} ${new URL(req.url).pathname}`);
      return fail("Server error", 500);
    }
  };
}
