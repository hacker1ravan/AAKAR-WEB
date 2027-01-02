import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/requireUser";
import { rateLimit } from "@/lib/rateLimit";
import { audit } from "@/lib/audit";
import { newToken } from "@/lib/token";
import { ok, fail } from "@/lib/api";
import { hashPassword, verifyPassword } from "@/lib/password";
import { withApiHandler } from "@/lib/apiHandler";

const schema = z.object({ password: z.string().min(1).max(100), confirm: z.literal("DELETE") });

// Deletes a customer's personal data. Order records are kept without the name, phone and address,
// because the store must keep its sales and tax records. Ask your accountant how long.
export const POST = withApiHandler(async (req: Request) => {
  const user = await requireUser();
  if (!user) return fail("Please log in", 401);
  if (user.role !== "customer") return fail("This account cannot be deleted here.", 403);
  if (!(await rateLimit(`delete:${user.id}`, 5, 900))) return fail("Too many attempts. Try again in 15 minutes.", 429);

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return fail('Enter your password and type DELETE to confirm');

  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { password: true } });
  if (!row || !(await verifyPassword(p.data.password, row.password))) return fail("Your password is not correct");

  const id = user.id;
  const randomPassword = await hashPassword(newToken());
  const res = await prisma.$transaction(async (tx) => {
    const open = await tx.order.count({
      where: {
        userId: id,
        OR: [
          { status: { in: ["pending", "paid", "processing", "shipped"] } },
          { returns: { some: { status: { in: ["requested", "approved", "received"] } } } },
        ],
      },
    });
    if (open) return "open" as const;

    const claimed = await tx.user.updateMany({
      where: { id, role: "customer" },
      data: {
        email: `deleted-${id}@deleted.invalid`,
        name: "Deleted customer",
        password: randomPassword,
        role: "deleted",
        emailVerified: null,
        totpEnabled: false,
        totpSecret: null,
        totpLastStep: 0,
        recoveryCodes: [],
        sessionVersion: { increment: 1 },
      },
    });
    if (claimed.count !== 1) return "forbidden" as const;

    await tx.address.deleteMany({ where: { userId: id } });
    await tx.wishlist.deleteMany({ where: { userId: id } });
    await tx.review.deleteMany({ where: { userId: id } });
    await tx.emailVerification.deleteMany({ where: { userId: id } });
    await tx.passwordReset.deleteMany({ where: { userId: id } });
    await tx.order.updateMany({
      where: { userId: id },
      data: { shippingName: "Deleted customer", shippingPhone: "", shippingAddress: "Removed at the customer's request" },
    });
    return "ok" as const;
  });

  if (res === "open")
    return fail("You still have an order or return in progress. Please wait until it is finished, or cancel it, then try again.", 409);
  if (res === "forbidden")
    return fail("This account cannot be deleted here.", 403);

  await audit({ actor: { id }, action: "customer deleted their account" }); // the log keeps no email address
  return ok();
}, { timeoutMs: 15_000, routeLabel: "/api/account/delete" });
