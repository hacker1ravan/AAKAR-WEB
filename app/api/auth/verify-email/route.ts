import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { hashToken } from "@/lib/token";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

export const POST = withApiHandler(async (req: Request) => {
  if (!(await rateLimit(`verify:${clientIp(req)}`, 20, 900))) return fail("Too many attempts. Try later.", 429);
  const p = z.object({ token: z.string().min(10).max(200) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("This link is not valid.");

  const rec = await prisma.emailVerification.findUnique({ where: { tokenHash: hashToken(p.data.token) } });
  if (!rec || rec.expiresAt < new Date())
    return fail("This link is invalid or has expired. Log in or register again to get a new one.");

  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.emailVerification.deleteMany({
      where: { id: rec.id, expiresAt: { gt: new Date() } },
    });
    if (claimed.count !== 1) return false;

    if (rec.pendingPassword) {
      await tx.user.updateMany({
        where: { id: rec.userId, role: { in: ["guest", "customer"] }, emailVerified: null },
        data: {
          emailVerified: new Date(),
          password: rec.pendingPassword,
          ...(rec.pendingName ? { name: rec.pendingName } : {}),
          role: "customer",
          sessionVersion: { increment: 1 },
        },
      });
    } else {
      await tx.user.updateMany({
        where: { id: rec.userId, role: { not: "deleted" }, emailVerified: null },
        data: { emailVerified: new Date() },
      });
    }
    await tx.emailVerification.deleteMany({ where: { userId: rec.userId } });
    return true;
  });

  if (!done)
    return fail("This link is invalid or has expired. Log in or register again to get a new one.");
  return ok();
}, { timeoutMs: 10_000, routeLabel: "/api/auth/verify-email" });
