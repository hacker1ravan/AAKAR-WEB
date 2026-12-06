import { prisma } from "@/lib/prisma";
import { phonepe } from "@/lib/phonepe";
import { canAccessOrder } from "@/lib/orderAccess";
import { markOrderPaidPhonePe } from "@/lib/orders";
import { reportError } from "@/lib/monitor";
import { ok, fail } from "@/lib/api";

// Called by the return page after PhonePe redirects the customer back. Asks PhonePe for the
// authoritative order status and marks the order paid if it completed. The webhook is the backstop.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const order = await prisma.order.findUnique({ where: { id: String(body.orderId) } });
  const token = typeof body.accessToken === "string" ? body.accessToken : null;
  if (!order || !(await canAccessOrder(order, token))) return fail("Order not found", 404);

  // Already handled (e.g. the webhook got there first). "cancelled" means it was never paid.
  if (order.status !== "pending")
    return ok({ paid: order.status !== "cancelled", status: order.status });
  if (!order.phonepeMerchantOrderId) return ok({ paid: false, status: "pending" });

  try {
    const res = await phonepe().getOrderStatus(order.phonepeMerchantOrderId);
    if (res.state === "COMPLETED") {
      const txnId =
        res.paymentDetails?.find((p) => p.state === "COMPLETED")?.transactionId ??
        res.paymentDetails?.[0]?.transactionId ??
        order.phonepeMerchantOrderId;
      await markOrderPaidPhonePe(order.phonepeMerchantOrderId, String(txnId));
      return ok({ paid: true, status: "paid" });
    }
    return ok({ paid: false, status: res.state });
  } catch (e) {
    await reportError(e, "PhonePe status check");
    return fail("Could not confirm the payment. Please check your orders in a moment.", 502);
  }
}
