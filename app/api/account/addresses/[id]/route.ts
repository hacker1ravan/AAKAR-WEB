import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/requireUser";
import { addressSchema } from "@/lib/schemas";
import { rateLimit } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail("Please log in", 401);
  if (!(await rateLimit(`addr:${user.id}`, 30, 600))) return fail("Too many requests. Try again shortly.", 429);
  const { id } = await ctx.params;
  const own = await prisma.address.findFirst({ where: { id, userId: user.id } });
  if (!own) return fail("Address not found", 404);

  const p = addressSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail(p.error.issues[0].message);

  const updated = await prisma.$transaction(async (tx) => {
    if (p.data.isDefault) {
      await tx.address.updateMany({ where: { userId: user.id, NOT: { id } }, data: { isDefault: false } });
    }
    const res = await tx.address.updateMany({
      where: { id, userId: user.id },
      data: { ...p.data, isDefault: p.data.isDefault || own.isDefault },
    });
    if (res.count !== 1) return null;
    return tx.address.findUnique({ where: { id } });
  });
  if (!updated) return fail("Address not found", 404);
  return ok(updated);
}

export async function DELETE(_: Request, ctx: Ctx) {
  const user = await requireUser();
  if (!user) return fail("Please log in", 401);
  if (!(await rateLimit(`addr:${user.id}`, 30, 600))) return fail("Too many requests. Try again shortly.", 429);
  const { id } = await ctx.params;
  const own = await prisma.address.findFirst({ where: { id, userId: user.id } });
  if (!own) return fail("Address not found", 404);

  const deleted = await prisma.address.deleteMany({ where: { id, userId: user.id } });
  if (deleted.count !== 1) return fail("Address not found", 404);
  if (own.isDefault) {
    const next = await prisma.address.findFirst({ where: { userId: user.id }, orderBy: { createdAt: "desc" } });
    if (next) await prisma.address.updateMany({ where: { id: next.id, userId: user.id }, data: { isDefault: true } });
  }
  return ok();
}
