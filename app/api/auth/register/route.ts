import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { issueVerification } from "@/lib/verification";
import { verifyCaptcha } from "@/lib/captcha";
import { cleanSingleLine } from "@/lib/sanitize";
import { ok, fail } from "@/lib/api";
import { hashPassword } from "@/lib/password";
import { withApiHandler } from "@/lib/apiHandler";

const schema = z.object({
  name: z.string().transform(cleanSingleLine).pipe(z.string().min(1).max(80)),
  email: z.string().trim().email(),
  password: z.string().min(8).max(100),
  website: z.string().max(0).optional().default(""),
  captchaToken: z.string().optional(),
});

export const POST = withApiHandler(async (req: Request) => {
  if (!(await rateLimit(`register:${clientIp(req)}`, 5, 3600))) return fail("Too many attempts. Try later.", 429);

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Invalid input");
  if (!(await verifyCaptcha(parsed.data.captchaToken, req))) return fail("Please complete the verification check.");

  const { name, password } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  const hash = await hashPassword(password);
  const existing = await prisma.user.findUnique({ where: { email } });

  if (!existing) {
    try {
      const user = await prisma.user.create({ data: { name, email, password: hash, role: "customer" } }); // role never comes from the client
      await issueVerification(user);
    } catch (e: any) {
      if (e?.code === "P2002") {
        return fail("Email already registered. Log in, or reset your password if you forgot it.", 409);
      }
      throw e;
    }
  } else if (existing.role === "guest") {
    // They checked out as a guest before. Their orders join the new account once the email is confirmed.
    await issueVerification(existing, { name, password: hash });
  } else if (existing.role === "customer" && !existing.emailVerified) {
    // Registered before but never confirmed the email: the real owner of the mailbox can take it over.
    // The new name/password wait in the verification record and apply only once the link is used, so
    // an unverified account's credentials cannot be overwritten by someone who only knows the email.
    await issueVerification(existing, { name, password: hash });
  } else {
    return fail("Email already registered. Log in, or reset your password if you forgot it.", 409);
  }
  return ok({ success: true, needsVerification: true }, 201);
}, { timeoutMs: 12_000, routeLabel: "/api/auth/register" });
