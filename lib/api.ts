import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import type { Session } from "next-auth";
import { requireAdmin } from "./requireAdmin";
import { audit, summarize } from "./audit";
import { clientIp } from "./rateLimit";
import { reportError } from "./monitor";

export const ok = (data: unknown = { success: true }, status = 200) =>
  NextResponse.json(data, { status });
export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

// Next.js 15 passes route params as a Promise; the type must match exactly for the build to pass
type Ctx = { params: Promise<Record<string, string>> };

// Wraps an admin-only API route: admin check + optional body validation + error handling.
// Every change an admin makes (and every data export) is written to the activity log.
export function adminRoute<T = any>(
  handler: (
    req: Request,
    c: { params: Record<string, string>; body: T; session: Session }
  ) => Promise<Response>,
  schema?: ZodType<T, any, any>
) {
  return async (req: Request, ctx: Ctx) => {
    const session = await requireAdmin();
    if (!session) return fail("Forbidden", 403);
    let body = undefined as T;
    if (schema) {
      const p = schema.safeParse(await req.json().catch(() => null));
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
          ip: clientIp(req),
        });
      }
      return res;
    } catch (e: any) {
      if (e?.code === "P2025") return fail("Not found", 404);
      if (e?.code === "P2002") return fail("A record with this value already exists", 409);
      await reportError(e, `${req.method} ${new URL(req.url).pathname}`);
      return fail("Server error", 500);
    }
  };
}
