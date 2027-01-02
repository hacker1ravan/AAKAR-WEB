import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/requireUser";
import { rateLimit } from "@/lib/rateLimit";
import { cleanSingleLine } from "@/lib/sanitize";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

export const PUT = withApiHandler(async (req: Request) => {
  const user = await requireUser();
  if (!user) return fail("Please log in", 401);
  if (!(await rateLimit(`profile:${user.id}`, 20, 600))) return fail("Too many requests. Try again shortly.", 429);
  const p = z
    .object({ name: z.string().transform(cleanSingleLine).pipe(z.string().min(1, "Enter your name").max(80)) })
    .safeParse(await req.json().catch(() => null));
  if (!p.success) return fail(p.error.issues[0].message);
  await prisma.user.update({ where: { id: user.id }, data: { name: p.data.name } });
  return ok();
}, { timeoutMs: 8_000, routeLabel: "/api/account/profile" });
