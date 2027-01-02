import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/requireUser";
import { priceCart, UserError } from "@/lib/pricing";
import { alertLowStock } from "@/lib/stock";
import { sendMail } from "@/lib/mailer";
import { getSettings } from "@/lib/settings";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { reportError } from "@/lib/monitor";
import { maybeExpireStaleOrders } from "@/lib/expiry";
import { isStateCode } from "@/lib/gst";
import { newToken } from "@/lib/token";
import { inr } from "@/lib/format";
import { ok, fail } from "@/lib/api";
import { verifyCaptcha } from "@/lib/captcha";
import { cleanSingleLine, stripControlChars } from "@/lib/sanitize";
import { revalidateCatalog } from "@/lib/catalog";
import { hashPassword } from "@/lib/password";
import { withApiHandler } from "@/lib/apiHandler";
import { enqueueJob } from "@/lib/jobQueue";
import { getLogContext } from "@/lib/logger";

export const maxDuration = 25;

const schema = z.object({
  items: z.array(z.object({ variantId: z.string().min(1), qty: z.number().int().min(1).max(10) })).min(1).max(50),
  couponCode: z.string().max(20).optional(),
  paymentMethod: z.enum(["online", "cod"]),
  shippingName: z.string().transform(cleanSingleLine).pipe(z.string().min(1).max(80)),
  shippingPhone: z.string().regex(/^[6-9]\d{9}$/),
  shippingPincode: z.string().regex(/^[1-9]\d{5}$/),
  shippingState: z.string().refine(isStateCode, "choose your state"),
  shippingAddress: z.string().transform((v) => stripControlChars(v, true)).pipe(z.string().min(10).max(300)),
  guestEmail: z.string().trim().email().optional(), // needed when checking out without an account
  saveAddress: z.boolean().optional(),
  captchaToken: z.string().optional(),
});

export const POST = withApiHandler(async (req: Request) => {
  const session = await requireUser();

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success)
    return fail(
      "Please check: " + p.error.issues[0].path.join(".") + " (phone: 10 digits, pincode: 6 digits, choose your state)"
    );
  const { items, couponCode, paymentMethod, guestEmail, saveAddress, captchaToken, ...address } = p.data;

  // Who is buying: a logged-in customer, or a guest identified by email
  let userId: string;
  if (session) {
    if (!(await rateLimit(`order-u:${session.id}`, 20, 600)))
      return fail("Too many orders in a short time. Try again later.", 429);
    userId = session.id;
  } else {
    if (!guestEmail) return fail("Enter your email address so we can send your order updates");
    if (!(await rateLimit(`order:${clientIp(req)}`, 20, 600))) return fail("Too many orders from this connection. Try again later.", 429);
    if (!(await verifyCaptcha(captchaToken, req))) return fail("Please complete the verification check.");
    const email = guestEmail.toLowerCase();
    let guest = await prisma.user.findUnique({ where: { email } });
    if (guest && guest.role !== "guest")
      return fail("An account with this email already exists. Please log in to place your order.", 409);
    if (!guest) {
      try {
        guest = await prisma.user.create({
          data: { email, name: address.shippingName, password: await hashPassword(newToken()), role: "guest" },
        });
      } catch {
        guest = await prisma.user.findUnique({ where: { email } }); // created by a parallel request
      }
    }
    if (!guest || guest.role !== "guest") return fail("Could not place the order. Please try again.", 409);
    userId = guest.id;
  }

  // release stock held by unpaid orders (throttled so concurrent checkouts don't pile up)
  await maybeExpireStaleOrders().catch(() => {});

  const crossed: string[] = [];
  const orderedProductIds: string[] = [];
  try {
    const order = await prisma.$transaction(
      async (tx) => {
        if (couponCode?.trim()) {
          const lockKey = `${userId}:${couponCode.trim().toUpperCase()}`;
          await tx.$executeRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${lockKey}))) AS _lock`;
        }

        const cart = await priceCart(items, couponCode, userId, tx, {
          method: paymentMethod,
          pincode: address.shippingPincode,
        });
        if (cart.couponError) throw new UserError(cart.couponError);
        if (!cart.pin.deliverable) throw new UserError("Sorry, we do not deliver to this pincode yet");
        if (paymentMethod === "cod" && !cart.codAvailable)
          throw new UserError(
            cart.codBlocked.length
              ? `Cash on Delivery is not available for: ${cart.codBlocked.join(", ")}`
              : "Cash on Delivery is not available for this order"
          );

        // Batch-reserve stock in a single atomic SQL UPDATE (sorted by id to prevent deadlocks).
        const sortedLines = [...cart.lines].sort((a, b) => a.variant.id.localeCompare(b.variant.id));
        const variantIds = sortedLines.map((l) => l.variant.id);
        const qtys = sortedLines.map((l) => l.qty);
        const updatedRows = await tx.$queryRaw<{ id: string; stock: number }[]>`
          WITH req(id, qty) AS (
            SELECT * FROM UNNEST(${variantIds}::text[], ${qtys}::int[])
          )
          UPDATE "Variant" AS v
          SET "stock" = v."stock" - req.qty
          FROM req
          WHERE v."id" = req.id AND v."stock" >= req.qty
          RETURNING v."id", v."stock"
        `;
        if (updatedRows.length !== sortedLines.length) {
          const okIds = new Set(updatedRows.map((r) => r.id));
          const failedLine = sortedLines.find((l) => !okIds.has(l.variant.id));
          throw new UserError(
            failedLine ? `${failedLine.variant.product.name} (${failedLine.variant.size}) is out of stock` : "One or more items are out of stock"
          );
        }
        const stockAfterById = new Map(updatedRows.map((r) => [r.id, r.stock]));
        const threshold = cart.s.lowStockThreshold;
        for (const { variant: v, qty } of sortedLines) {
          orderedProductIds.push(v.productId);
          const stockAfter = stockAfterById.get(v.id);
          if (stockAfter !== undefined && stockAfter + qty > threshold && stockAfter <= threshold) {
            crossed.push(v.id);
          }
        }

        const usedCoupon = cart.coupon && cart.discount > 0 ? cart.coupon : null;
        if (usedCoupon) {
          const now = new Date();
          const claim = await tx.coupon.updateMany({
            where: {
              id: usedCoupon.id,
              active: true,
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              ...(usedCoupon.usageLimit > 0 ? { usedCount: { lt: usedCoupon.usageLimit } } : {}),
            },
            data: { usedCount: { increment: 1 } },
          });
          if (claim.count === 0) throw new UserError("This coupon is no longer available");
        }

        const isCod = paymentMethod === "cod";
        return tx.order.create({
          data: {
            userId,
            accessToken: newToken(24),
            status: isCod ? "processing" : "pending",
            ...address,
            paymentMethod,
            subtotal: cart.subtotal,
            shipping: cart.shipping,
            discount: cart.discount,
            codFee: cart.codFee,
            couponCode: usedCoupon?.code ?? "",
            total: cart.total,
            items: {
              create: cart.lines.map(({ variant: v, qty }) => ({
                variantId: v.id,
                productId: v.productId,
                quantity: qty,
                price: v.product.price,
                name: v.product.name,
                size: v.size,
                color: v.color,
                image: v.product.images[0] ?? "",
                gstRate: v.product.gstRate,
                hsnCode: v.product.hsnCode,
              })),
            },
            events: {
              create: isCod
                ? [
                    { status: "pending", note: "Order placed" },
                    { status: "processing", note: "Order confirmed (Cash on Delivery)" },
                  ]
                : [{ status: "pending", note: "Order placed" }],
            },
          },
          include: { user: { select: { name: true, email: true, role: true } } },
        });
      },
      { maxWait: 10000, timeout: 20000 }
    );

    revalidateCatalog({ products: true, productIds: orderedProductIds });

    if (paymentMethod === "cod") {
      const s = await getSettings();
      await sendMail(s.contactEmail, `New COD order #${order.id.slice(-8).toUpperCase()}`, [
        `Collect ${inr(order.total)} on delivery.`,
        "Open the admin panel to process it.",
      ]);
      const link = order.user.role === "guest" ? `${s.siteUrl}/track/${order.accessToken}` : `${s.siteUrl}/orders/${order.id}`;
      await sendMail(
        order.user.email,
        `${s.siteName}: We're preparing your order`,
        [
          `Hi ${order.user.name ?? "there"},`,
          "We are packing your order.",
          "Note: Order confirmed (Cash on Delivery)",
          `Order: #${order.id.slice(-8).toUpperCase()}`,
          `Total to pay on delivery: ${inr(order.total)}`,
        ],
        { text: "View your order", url: link }
      );
    }

    // Remember the address for next time (logged-in customers only)
    if (session && saveAddress) {
      try {
        const [count, same] = await Promise.all([
          prisma.address.count({ where: { userId } }),
          prisma.address.findFirst({ where: { userId, pincode: address.shippingPincode, address: address.shippingAddress } }),
        ]);
        if (!same && count < 10)
          await prisma.address.create({
            data: {
              userId,
              name: address.shippingName,
              phone: address.shippingPhone,
              pincode: address.shippingPincode,
              state: address.shippingState,
              address: address.shippingAddress,
              isDefault: count === 0,
            },
          });
      } catch (e) {
        console.error("Could not save address", e);
      }
    }

    if (crossed.length) {
      await enqueueJob("low_stock_alert", { variantIds: crossed }, { traceId: getLogContext().traceId }).catch(() =>
        alertLowStock(crossed)
      );
    }
    return ok({ orderId: order.id, accessToken: order.accessToken }, 201);
  } catch (e) {
    if (e instanceof UserError) return fail(e.message, 409);
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "CircuitOpenError")) throw e;
    await reportError(e, "POST /api/orders");
    return fail("Could not place order", 500);
  }
}, { timeoutMs: 18_000, idempotent: true, routeLabel: "/api/orders" });
