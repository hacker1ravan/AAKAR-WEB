import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { requireAdminAny } from "@/lib/requireAdmin";
import { getSettings } from "@/lib/settings";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { audit } from "@/lib/audit";
import { encrypt } from "@/lib/crypto";
import { newSecret, totpUri } from "@/lib/totp";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

// Step 1 of switching on two-factor login: make a secret and show it as a QR code.
export const POST = withApiHandler(async (req: Request) => {
  const s = await requireAdminAny("security:manage");
  if (!s) return fail("Forbidden", 403);
  const me = s.user as any;
  if (!(await rateLimit(`2fa-setup:${me.id}`, 10, 900))) return fail("Too many attempts. Try again in 15 minutes.", 429);
  const u = await prisma.user.findUnique({ where: { id: me.id }, select: { totpEnabled: true, email: true } });
  if (!u) return fail("Forbidden", 403);
  if (u.totpEnabled) return fail("Two-factor login is already on. Turn it off first to set it up again.", 409);

  const secret = newSecret();
  const updated = await prisma.user.updateMany({
    where: { id: me.id, totpEnabled: false },
    data: { totpSecret: encrypt(secret), totpLastStep: 0 },
  });
  if (updated.count !== 1) return fail("Two-factor login is already on. Turn it off first to set it up again.", 409);
  await audit({ actor: me, action: "two-factor setup started", ip: clientIp(req) });
  const url = totpUri(secret, u.email, (await getSettings()).siteName);
  return ok({ secret, otpauthUrl: url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) });
}, { timeoutMs: 12_000, routeLabel: "/api/admin/security/setup" });
