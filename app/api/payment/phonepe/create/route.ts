import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { phonepePayWithBreaker } from "@/lib/phonepe";
import { getSettings } from "@/lib/settings";
import { canAccessOrder } from "@/lib/orderAccess";
import { reportError } from "@/lib/monitor";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";
import { CircuitOpenError } from "@/lib/circuitBreaker";
import { StandardCheckoutPayRequest } from "pg-sdk-node";

export const POST = withApiHandler(
  async (req: Request) => {
    if (!(await rateLimit(`payinit:${clientIp(req)}`, 30, 600)))
      return fail("Too many attempts. Please wait a moment and try again.", 429);

    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === "object" ? (rawBody as Record<string, unknown>) : {};
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    if (!orderId || orderId.length > 100) return fail("Order not found", 404);
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    const token = typeof body.accessToken === "string" ? body.accessToken : null;
    if (!order || !(await canAccessOrder(order, token))) return fail("Order not found", 404);
    if (order.status !== "pending") return fail("This order is already processed", 409);
    if (order.paymentMethod === "cod") return fail("This is a Cash on Delivery order", 400);
    if (order.razorpayOrderId)
      return fail("Payment was already started with Razorpay. Please complete it with Razorpay or place a new order.", 409);

    const session = await getServerSession(authOptions);
    const s = await getSettings();
    const merchantOrderId = order.phonepeMerchantOrderId ?? order.id;
    if (!order.phonepeMerchantOrderId) {
      const claimed = await prisma.order.updateMany({
        where: { id: order.id, status: "pending", phonepeMerchantOrderId: null },
        data: { phonepeMerchantOrderId: merchantOrderId },
      });
      if (claimed.count === 0) {
        const latest = await prisma.order.findUnique({ where: { id: order.id } });
        if (!latest || latest.status !== "pending") return fail("This order is already processed", 409);
      }
    }

    const redirectUrl =
      `${s.siteUrl}/checkout/phonepe-return?order=${order.id}` +
      (!session && token ? `&token=${encodeURIComponent(token)}` : "");

    try {
      const request = StandardCheckoutPayRequest.builder()
        .merchantOrderId(merchantOrderId)
        .amount(order.total)
        .redirectUrl(redirectUrl)
        .build();
      const res = await phonepePayWithBreaker(request);
      return ok({ redirectUrl: res.redirectUrl });
    } catch (e) {
      if (e instanceof CircuitOpenError) throw e;
      await reportError(e, "PhonePe order creation");
      return fail("Could not start the payment. Please try again in a moment.", 502);
    }
  },
  { timeoutMs: 12_000, idempotent: true, routeLabel: "/api/payment/phonepe/create" }
);
