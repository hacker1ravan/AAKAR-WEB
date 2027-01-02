import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/requireUser";
import { addressSchema } from "@/lib/schemas";
import { rateLimit } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

const list = (userId: string) =>
  prisma.address.findMany({ where: { userId }, orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] });

export const GET = withApiHandler(async () => {
  const user = await requireUser();
  if (!user) return ok([]);
  if (!(await rateLimit(`addr-get:${user.id}`, 120, 600))) return fail("Too many requests.", 429);
  return ok(await list(user.id));
}, { timeoutMs: 8_000, routeLabel: "/api/account/addresses" });

export const POST = withApiHandler(async (req: Request) => {
  const user = await requireUser();
  if (!user) return fail("Please log in", 401);
  if (!(await rateLimit(`addr:${user.id}`, 30, 600))) return fail("Too many requests. Try again shortly.", 429);
  const p = addressSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail(p.error.issues[0].message);

  const count = await prisma.address.count({ where: { userId: user.id } });
  if (count >= 10) return fail("You can save up to 10 addresses. Delete one first.");

  const makeDefault = p.data.isDefault || count === 0;
  const [, created] = await prisma.$transaction([
    prisma.address.updateMany({ where: { userId: user.id }, data: makeDefault ? { isDefault: false } : {} }),
    prisma.address.create({ data: { ...p.data, isDefault: makeDefault, userId: user.id } }),
  ]);
  return ok(created, 201);
}, { timeoutMs: 10_000, routeLabel: "/api/account/addresses" });
