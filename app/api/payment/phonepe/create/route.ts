import { prisma } from "@/lib/prisma";
import { phonepe } from "@/lib/phonepe";
import { getSettings } from "@/lib/settings";
import { canAccessOrder } from "@/lib/orderAccess";
import { reportError } from "@/lib/monitor";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { StandardCheckoutPayRequest } from "pg-sdk-node";

export async function POST(req: Request) {
  // Same checkout rate limit as the Razorpay create-order route.
  if (!(await rateLimit(`payinit:${clientIp(req)}`, 30, 600)))
    return fail("Too many attempts. Please wait a moment and try again.", 429);

  const body = await req.json().catch(() => ({}));
  const order = await prisma.order.findUnique({ where: { id: String(body.orderId) } });
  const token = typeof body.accessToken === "string" ? body.accessToken : null;
  // The owner, or a guest holding the order's private token
  if (!order || !(await canAccessOrder(order, token))) return fail("Order not found", 404);
  if (order.status !== "pending") return fail("This order is already processed", 409);
  if (order.paymentMethod === "cod") return fail("This is a Cash on Delivery order", 400);

  const s = await getSettings();
  // The order's own id is unique and maps 1:1 to the order, so we use it as the PhonePe
  // merchant order id. Retrying payment for the same order reuses it.
  const merchantOrderId = order.phonepeMerchantOrderId ?? order.id;
  const redirectUrl =
    `${s.siteUrl}/checkout/phonepe-return?order=${order.id}` +
    (token ? `&token=${encodeURIComponent(token)}` : "");

  try {
    const request = StandardCheckoutPayRequest.builder()
      .merchantOrderId(merchantOrderId)
      .amount(order.total) // paise, same unit as Razorpay
      .redirectUrl(redirectUrl)
      .build();
    const res = await phonepe().pay(request);
    if (!order.phonepeMerchantOrderId)
      await prisma.order.update({
        where: { id: order.id },
        data: { phonepeMerchantOrderId: merchantOrderId },
      });
    return ok({ redirectUrl: res.redirectUrl });
  } catch (e) {
    await reportError(e, "PhonePe order creation");
    return fail("Could not start the payment. Please try again in a moment.", 502);
  }
}
