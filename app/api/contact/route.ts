import { z } from "zod";
import { sendMail } from "@/lib/mailer";
import { getSettings } from "@/lib/settings";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { verifyCaptcha } from "@/lib/captcha";
import { cleanSingleLine, stripControlChars } from "@/lib/sanitize";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

const schema = z.object({
  name: z.string().transform(cleanSingleLine).pipe(z.string().min(1).max(80)),
  email: z.string().trim().email(),
  message: z.string().transform((v) => stripControlChars(v, true)).pipe(z.string().min(5).max(1000)),
  website: z.string().max(0), // spam trap
  captchaToken: z.string().optional(),
});

export const POST = withApiHandler(async (req: Request) => {
  if (!(await rateLimit(`contact:${clientIp(req)}`, 5, 3600))) return fail("Too many messages. Try later.", 429);
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail("Please fill all fields correctly");
  if (!(await verifyCaptcha(p.data.captchaToken, req))) return fail("Please complete the verification check.");

  const s = await getSettings();
  if (!s.contactEmail) return fail("Contact email is not configured right now.", 503);
  const name = p.data.name;
  const sent = await sendMail(s.contactEmail, `Contact form: ${name}`, [
    `From: ${name} (${p.data.email})`,
    p.data.message,
  ]);
  if (!sent) return fail("Could not send your message right now. Please try again later.", 502);
  return ok();
}, { timeoutMs: 12_000, routeLabel: "/api/contact" });
