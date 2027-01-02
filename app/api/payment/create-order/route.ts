import { prisma } from "@/lib/prisma";
import { createRazorpayOrderWithBreaker } from "@/lib/razorpay";
import { getSettings } from "@/lib/settings";
import { canAccessOrder } from "@/lib/orderAccess";
import { reportError } from "@/lib/monitor";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";
import { CircuitOpenError } from "@/lib/circuitBreaker";

export const POST = withApiHandler(
  async (req: Request) => {
    if (!(await rateLimit(`payinit:${clientIp(req)}`, 30, 600)))
      return fail("Too many attempts. Please wait a moment and try again.", 429);
    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === "object" ? (rawBody as Record<string, unknown>) : {};
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    if (!orderId || orderId.length > 100) return fail("Order not found", 404);
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: { select: { email: true } } },
    });
    if (!order || !(await canAccessOrder(order, typeof body.accessToken === "string" ? body.accessToken : null)))
      return fail("Order not found", 404);
    if (order.status !== "pending") return fail("This order is already processed", 409);
    if (order.paymentMethod === "cod") return fail("This is a Cash on Delivery order", 400);
    if (order.phonepeMerchantOrderId)
      return fail("Payment was already started with PhonePe. Please complete it with PhonePe or place a new order.", 409);

    const s = await getSettings();
    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "";
    const reply = (razorpayOrderId: string, amount: number) =>
      ok({ razorpayOrderId, amount, keyId, storeName: s.siteName, email: order.user.email });

    if (order.razorpayOrderId) return reply(order.razorpayOrderId, order.total);

    try {
      const rp = await createRazorpayOrderWithBreaker({ amount: order.total, currency: "INR", receipt: order.id });
      await prisma.order.update({ where: { id: order.id }, data: { razorpayOrderId: rp.id } });
      return reply(rp.id, Number(rp.amount));
    } catch (e) {
      if (e instanceof CircuitOpenError) throw e;
      await reportError(e, "Razorpay order creation");
      return fail("Could not start the payment. Please try again in a moment.", 502);
    }
  },
  { timeoutMs: 12_000, idempotent: true, routeLabel: "/api/payment/create-order" }
);
