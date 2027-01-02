import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { issueVerification } from "@/lib/verification";
import { verifyCaptcha } from "@/lib/captcha";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

const schema = z.object({
  email: z.string().trim().email(),
  website: z.string().max(0).optional().default(""),
  captchaToken: z.string().optional(),
});

// Same answer whether or not the email exists, so nobody can check who has an account.
export const POST = withApiHandler(async (req: Request) => {
  if (!(await rateLimit(`resend:${clientIp(req)}`, 5, 900))) return fail("Too many attempts. Try later.", 429);
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("Enter a valid email");
  if (p.data.captchaToken !== undefined && !(await verifyCaptcha(p.data.captchaToken, req))) {
    return fail("Please complete the verification check.");
  }
  const email = p.data.email.toLowerCase();
  if (!(await rateLimit(`resend:${email}`, 1, 60))) return ok();

  const user = await prisma.user.findUnique({ where: { email } });
  if ((user?.role === "customer" && !user.emailVerified) || user?.role === "guest") {
    const rec = await prisma.emailVerification.findFirst({
      where: { userId: user.id, pendingPassword: { not: null } },
      orderBy: { createdAt: "desc" },
    });
    if (rec?.pendingPassword) {
      await issueVerification(user, { name: rec.pendingName ?? user.name ?? "", password: rec.pendingPassword });
    } else if (user.role === "customer") {
      await issueVerification(user);
    }
  }
  return ok();
}, { timeoutMs: 12_000, routeLabel: "/api/auth/resend-verification" });
