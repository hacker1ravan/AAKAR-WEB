import { prisma } from "@/lib/prisma";
import { phonepeStatusWithBreaker } from "@/lib/phonepe";
import { canAccessOrder } from "@/lib/orderAccess";
import { markOrderPaidPhonePe } from "@/lib/orders";
import { reportError } from "@/lib/monitor";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";
import { CircuitOpenError } from "@/lib/circuitBreaker";

export const POST = withApiHandler(
  async (req: Request) => {
    if (!(await rateLimit(`ppstatus:${clientIp(req)}`, 40, 600)))
      return fail("Too many requests. Please wait a moment.", 429);

    const rawBody = await req.json().catch(() => null);
    const body = rawBody && typeof rawBody === "object" ? (rawBody as Record<string, unknown>) : {};
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    if (!orderId || orderId.length > 100) return fail("Order not found", 404);
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    const token = typeof body.accessToken === "string" ? body.accessToken : null;
    if (!order || !(await canAccessOrder(order, token))) return fail("Order not found", 404);

    const checkLateCancelled =
      order.status === "cancelled" && !!order.phonepeMerchantOrderId && !order.phonepeTransactionId;
    if (order.status !== "pending" && !checkLateCancelled)
      return ok({ paid: order.status !== "cancelled", status: order.status });
    if (!order.phonepeMerchantOrderId) return ok({ paid: false, status: "pending" });

    try {
      const res = await phonepeStatusWithBreaker(order.phonepeMerchantOrderId);
      if (res.state === "COMPLETED") {
        const txnId =
          res.paymentDetails?.find((p) => p.state === "COMPLETED")?.transactionId ??
          res.paymentDetails?.[0]?.transactionId ??
          order.phonepeMerchantOrderId;
        const amount = typeof res.amount === "number" ? res.amount : undefined;
        const outcome = await markOrderPaidPhonePe(order.phonepeMerchantOrderId, String(txnId), amount);
        if (outcome === "paid" || outcome === "already_paid") {
          return ok({ paid: true, status: "paid" });
        }
        if (outcome === "cancelled_refund_needed") {
          return ok({ paid: false, status: "cancelled" });
        }
        return ok({ paid: false, status: outcome });
      }
      if (checkLateCancelled) return ok({ paid: false, status: "cancelled" });
      return ok({ paid: false, status: res.state });
    } catch (e) {
      if (e instanceof CircuitOpenError) throw e;
      await reportError(e, "PhonePe status check");
      return fail("Could not confirm the payment. Please check your orders in a moment.", 502);
    }
  },
  { timeoutMs: 12_000, idempotent: true, routeLabel: "/api/payment/phonepe/status" }
);
