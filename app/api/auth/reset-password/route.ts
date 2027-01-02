import crypto from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { hashPassword } from "@/lib/password";
import { withApiHandler } from "@/lib/apiHandler";

const schema = z.object({ token: z.string().min(10).max(200), password: z.string().min(8).max(100) });
const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export const POST = withApiHandler(async (req: Request) => {
  if (!(await rateLimit(`reset:${clientIp(req)}`, 10, 900))) return fail("Too many attempts. Try later.", 429);

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("Password must be at least 8 characters");

  const rec = await prisma.passwordReset.findUnique({ where: { tokenHash: hash(p.data.token) } });
  if (!rec || rec.expiresAt < new Date())
    return fail("This link is invalid or has expired. Please request a new one.");

  const newHash = await hashPassword(p.data.password);
  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.passwordReset.deleteMany({
      where: { id: rec.id, expiresAt: { gt: new Date() } },
    });
    if (claimed.count !== 1) return false;

    const updated = await tx.user.updateMany({
      where: { id: rec.userId, role: { notIn: ["guest", "deleted"] } },
      data: { password: newHash, sessionVersion: { increment: 1 } },
    });
    if (updated.count !== 1) return false;

    await tx.user.updateMany({ where: { id: rec.userId, emailVerified: null }, data: { emailVerified: new Date() } });
    await tx.passwordReset.deleteMany({ where: { userId: rec.userId } });
    await tx.emailVerification.deleteMany({ where: { userId: rec.userId } });
    return true;
  });

  if (!done) return fail("This link is invalid or has expired. Please request a new one.");
  return ok();
}, { timeoutMs: 12_000, routeLabel: "/api/auth/reset-password" });
