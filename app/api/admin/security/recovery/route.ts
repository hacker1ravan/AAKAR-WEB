import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdminAny } from "@/lib/requireAdmin";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { audit } from "@/lib/audit";
import { decrypt } from "@/lib/crypto";
import { verifyTotp, newRecoveryCodes } from "@/lib/totp";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

// A fresh set of backup codes (the old ones stop working). Needs a current authenticator code.
export const POST = withApiHandler(async (req: Request) => {
  const s = await requireAdminAny("security:manage");
  if (!s) return fail("Forbidden", 403);
  const me = s.user as any;
  const ip = clientIp(req);
  if (!(await rateLimit(`2fa-setup:${me.id}`, 10, 900))) return fail("Too many attempts. Try again in 15 minutes.", 429);
  const p = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your app") }).safeParse(await req.json().catch(() => null));
  if (!p.success) return fail(p.error.issues[0].message);

  const u = await prisma.user.findUnique({ where: { id: me.id }, select: { totpEnabled: true, totpSecret: true, totpLastStep: true } });
  if (!u?.totpEnabled || !u.totpSecret) return fail("Two-factor login is not on.", 409);
  let secret: string;
  try {
    secret = decrypt(u.totpSecret);
  } catch {
    return fail("Two-factor configuration could not be read.", 500);
  }
  const step = verifyTotp(secret, p.data.code, u.totpLastStep);
  if (step === null) {
    await audit({ actor: me, action: "backup codes renew failed (wrong code)", ip });
    return fail("That code is not correct");
  }

  const codes = newRecoveryCodes();
  const updated = await prisma.user.updateMany({
    where: { id: me.id, totpEnabled: true, totpLastStep: { lt: step } },
    data: { recoveryCodes: codes.hashes, totpLastStep: step },
  });
  if (updated.count !== 1) return fail("That code was already used. Wait for the next code.", 409);
  await audit({ actor: me, action: "backup codes renewed", ip });
  return ok({ recoveryCodes: codes.plain });
}, { timeoutMs: 12_000, routeLabel: "/api/admin/security/recovery" });
