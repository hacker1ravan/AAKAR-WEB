import { prisma } from "@/lib/prisma";
import { requireAdminAny } from "@/lib/requireAdmin";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

export const GET = withApiHandler(async (req: Request) => {
  const s = await requireAdminAny("security:manage");
  if (!s) return fail("Forbidden", 403);
  const me = s.user as { id: string };
  if (!(await rateLimit(`2fa-status:${me.id}:${clientIp(req)}`, 60, 300))) {
    return fail("Too many requests.", 429);
  }
  const u = await prisma.user.findUnique({ where: { id: me.id }, select: { totpEnabled: true, recoveryCodes: true } });
  return ok({ enabled: !!u?.totpEnabled, recoveryLeft: u?.recoveryCodes.length ?? 0, required: process.env.ADMIN_REQUIRE_2FA === "1" });
}, { timeoutMs: 8_000, routeLabel: "/api/admin/security" });
