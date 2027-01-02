import crypto from "crypto";
import { NextResponse } from "next/server";
import { markOrderPaid } from "@/lib/orders";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { withApiHandler } from "@/lib/apiHandler";

export const POST = withApiHandler(
  async (req: Request) => {
    if (!(await rateLimit(`payverify:${clientIp(req)}`, 30, 600)))
      return NextResponse.json({ error: "Too many attempts. Please wait a moment." }, { status: 429 });

    const body = await req.json().catch(() => null);
    const razorpay_order_id = body?.razorpay_order_id;
    const razorpay_payment_id = body?.razorpay_payment_id;
    const razorpay_signature = body?.razorpay_signature;
    if (
      typeof razorpay_order_id !== "string" ||
      typeof razorpay_payment_id !== "string" ||
      typeof razorpay_signature !== "string" ||
      !razorpay_order_id ||
      !razorpay_payment_id ||
      !razorpay_signature ||
      razorpay_order_id.length > 200 ||
      razorpay_payment_id.length > 200 ||
      razorpay_signature.length > 200
    )
      return NextResponse.json({ error: "Invalid payment details" }, { status: 400 });

    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) return NextResponse.json({ error: "Payments are not configured" }, { status: 500 });

    const expected = Buffer.from(
      crypto
        .createHmac("sha256", secret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest("hex")
    );
    const given = Buffer.from(razorpay_signature);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected))
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });

    const outcome = await markOrderPaid(razorpay_order_id, razorpay_payment_id);
    if (outcome === "paid" || outcome === "already_paid") {
      return NextResponse.json({ success: true, status: "paid" });
    }
    if (outcome === "cancelled_refund_needed") {
      return NextResponse.json({ error: "This order was cancelled before payment arrived. Our team will refund you." }, { status: 409 });
    }
    return NextResponse.json({ error: "Could not confirm this payment automatically. Please contact support." }, { status: 409 });
  },
  { timeoutMs: 12_000, idempotent: true, routeLabel: "/api/payment/verify" }
);
