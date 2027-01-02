import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdminAny } from "@/lib/requireAdmin";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { audit } from "@/lib/audit";
import { decrypt } from "@/lib/crypto";
import { verifyTotp, hashRecovery } from "@/lib/totp";
import { ok, fail } from "@/lib/api";
import { verifyPassword } from "@/lib/password";
import { withApiHandler } from "@/lib/apiHandler";

// Turning two-factor off needs the password and a current code (or a backup code). Everyone is logged out after.
export const POST = withApiHandler(async (req: Request) => {
  const s = await requireAdminAny("security:manage");
  if (!s) return fail("Forbidden", 403);
  const me = s.user as any;
  const ip = clientIp(req);
  if (!(await rateLimit(`2fa-setup:${me.id}`, 10, 900))) return fail("Too many attempts. Try again in 15 minutes.", 429);
  const p = z.object({ password: z.string().min(1).max(100), code: z.string().min(6).max(20) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("Enter your password and a code");

  const u = await prisma.user.findUnique({ where: { id: me.id } });
  if (!u?.totpEnabled || !u.totpSecret) return fail("Two-factor login is not on.", 409);
  if (!(await verifyPassword(p.data.password, u.password))) {
    await audit({ actor: me, action: "two-factor disable failed (wrong password)", ip });
    return fail("Your password is not correct");
  }
  const code = p.data.code.trim();
  const isTotp = /^\d{6}$/.test(code);
  let step: number | null = null;
  let recoveryHash = "";
  let valid = false;
  if (isTotp) {
    try {
      step = verifyTotp(decrypt(u.totpSecret), code, u.totpLastStep);
      valid = step !== null;
    } catch {
      return fail("Two-factor configuration could not be read.", 500);
    }
  } else {
    recoveryHash = hashRecovery(code);
    valid = u.recoveryCodes.includes(recoveryHash);
  }
  if (!valid) {
    await audit({ actor: me, action: "two-factor disable failed (wrong code)", ip });
    return fail("That code is not correct");
  }

  const updated = await prisma.user.updateMany({
    where: {
      id: me.id,
      totpEnabled: true,
      ...(isTotp && step !== null ? { totpLastStep: { lt: step } } : { recoveryCodes: { has: recoveryHash } }),
    },
    data: { totpEnabled: false, totpSecret: null, recoveryCodes: [], totpLastStep: 0, sessionVersion: { increment: 1 } },
  });
  if (updated.count !== 1) return fail("Two-factor status changed. Please refresh and try again.", 409);
  await audit({ actor: me, action: "two-factor login switched off", ip });
  return ok();
}, { timeoutMs: 12_000, routeLabel: "/api/admin/security/disable" });
