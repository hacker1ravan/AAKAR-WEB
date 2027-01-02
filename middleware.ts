import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { canAccessAdminPanel, hasPermission, requiredPermissionForAdminPath } from "@/lib/rbac";

function allowedOrigins(req: NextRequest): Set<string> {
  const allowed = new Set<string>([req.nextUrl.origin]);
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "") || "https";
  if (host) {
    allowed.add(`https://${host}`);
    if (proto === "http") allowed.add(`http://${host}`);
  }
  const nextAuthUrl = process.env.NEXTAUTH_URL;
  if (nextAuthUrl) {
    try {
      allowed.add(new URL(nextAuthUrl).origin);
    } catch {
      // ignore invalid env value
    }
  }
  return allowed;
}

function isLocalHost(host: string) {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";

  // Enforce HTTPS in production deployments (outside localhost / 127.0.0.1).
  const enforceHttps =
    process.env.VERCEL === "1" || Boolean(process.env.NEXTAUTH_URL?.startsWith("https://"));
  if (
    enforceHttps &&
    req.headers.get("x-forwarded-proto") === "http" &&
    host &&
    !isLocalHost(host) &&
    (req.method === "GET" || req.method === "HEAD")
  ) {
    const httpsUrl = new URL(`https://${host}${pathname}${search}`);
    return NextResponse.redirect(httpsUrl, 308);
  }

  // Lock down CORS and block cross-site browser mutations on API routes.
  if (pathname.startsWith("/api/")) {
    const isExternalCallback = pathname.startsWith("/api/webhooks/") || pathname.startsWith("/api/cron/");
    const origin = req.headers.get("origin");
    const allowed = allowedOrigins(req);

    if (req.method === "OPTIONS") {
      if (origin && allowed.has(origin)) {
        return new NextResponse(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key, traceparent, X-Request-Id",
            Vary: "Origin",
          },
        });
      }
      return new NextResponse(null, { status: 403 });
    }

    if (!isExternalCallback && !["GET", "HEAD"].includes(req.method)) {
      const fetchSite = req.headers.get("sec-fetch-site");
      if (fetchSite === "cross-site") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (origin && !allowed.has(origin)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    const requestHeaders = new Headers(req.headers);
    const reqId = requestHeaders.get("x-request-id") || crypto.randomUUID().slice(0, 16);
    requestHeaders.set("x-request-id", reqId);

    const res = NextResponse.next({ request: { headers: requestHeaders } });
    res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    res.headers.set("X-Request-Id", reqId);
    return res;
  }

  // Pages under /admin require an authenticated staff JWT with route RBAC permission (and 2FA if ADMIN_REQUIRE_2FA=1).
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    const token = await getToken({
      req,
      secret: process.env.NEXTAUTH_SECRET,
      secureCookie: enforceHttps,
      cookieName: enforceHttps ? "__Secure-next-auth.session-token" : "next-auth.session-token",
    });
    if (!token) {
      const loginUrl = new URL("/login", req.url);
      loginUrl.searchParams.set("next", pathname + search);
      const res = NextResponse.redirect(loginUrl);
      res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.headers.set("Cache-Control", "private, no-store, max-age=0");
      return res;
    }
    const role = typeof token.role === "string" ? token.role : "";
    if (!canAccessAdminPanel(role)) {
      const res = NextResponse.redirect(new URL("/", req.url));
      res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.headers.set("Cache-Control", "private, no-store, max-age=0");
      return res;
    }
    if (
      process.env.ADMIN_REQUIRE_2FA === "1" &&
      !token.tf &&
      pathname !== "/admin/security" &&
      !pathname.startsWith("/admin/security/")
    ) {
      const res = NextResponse.redirect(new URL("/admin/security", req.url));
      res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.headers.set("Cache-Control", "private, no-store, max-age=0");
      return res;
    }
    const needed = requiredPermissionForAdminPath(pathname);
    if (needed && !hasPermission(role, needed)) {
      const res = NextResponse.redirect(new URL("/admin", req.url));
      res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.headers.set("Cache-Control", "private, no-store, max-age=0");
      return res;
    }
    const res = NextResponse.next();
    res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.headers.set("Cache-Control", "private, no-store, max-age=0");
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
