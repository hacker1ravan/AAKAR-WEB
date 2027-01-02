import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdminAny } from "@/lib/requireAdmin";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { audit } from "@/lib/audit";
import { decrypt } from "@/lib/crypto";
import { verifyTotp, newRecoveryCodes } from "@/lib/totp";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

// Step 2: prove the authenticator app works by typing a code. Backup codes are shown once.
export const POST = withApiHandler(async (req: Request) => {
  const s = await requireAdminAny("security:manage");
  if (!s) return fail("Forbidden", 403);
  const me = s.user as any;
  const ip = clientIp(req);
  if (!(await rateLimit(`2fa-setup:${me.id}`, 10, 900))) return fail("Too many attempts. Try again in 15 minutes.", 429);
  const p = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your app") }).safeParse(await req.json().catch(() => null));
  if (!p.success) return fail(p.error.issues[0].message);

  const u = await prisma.user.findUnique({ where: { id: me.id }, select: { totpSecret: true, totpEnabled: true } });
  if (!u?.totpSecret) return fail("Start the setup first.", 409);
  if (u.totpEnabled) return fail("Two-factor login is already on.", 409);
  let secret: string;
  try {
    secret = decrypt(u.totpSecret);
  } catch {
    return fail("Setup secret could not be read. Please restart setup.", 409);
  }
  const step = verifyTotp(secret, p.data.code, 0);
  if (step === null) {
    await audit({ actor: me, action: "two-factor enable failed (wrong code)", ip });
    return fail("That code is not correct. Check the time on your phone and try again.");
  }

  const codes = newRecoveryCodes();
  const updated = await prisma.user.updateMany({
    where: { id: me.id, totpEnabled: false, totpSecret: u.totpSecret },
    data: { totpEnabled: true, totpLastStep: step, recoveryCodes: codes.hashes },
  });
  if (updated.count !== 1) return fail("Two-factor setup changed. Please refresh and try again.", 409);
  await audit({ actor: me, action: "two-factor login switched on", ip });
  return ok({ recoveryCodes: codes.plain });
}, { timeoutMs: 12_000, routeLabel: "/api/admin/security/enable" });
