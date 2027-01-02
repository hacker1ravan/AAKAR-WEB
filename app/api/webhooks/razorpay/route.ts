import crypto from "crypto";
import { markOrderPaid } from "@/lib/orders";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { withApiHandler } from "@/lib/apiHandler";

const MAX_WEBHOOK_BYTES = 256 * 1024;

// backup confirmation: still works if the customer pays and closes the tab
export const POST = withApiHandler(
  async (req: Request) => {
    if (!(await rateLimit(`wh-rp:${clientIp(req)}`, 300, 60)))
      return new Response("Too many requests", { status: 429 });
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return new Response("Webhook not configured", { status: 500 });

    const sigHeader = (req.headers.get("x-razorpay-signature") ?? "").trim();
    if (!sigHeader || sigHeader.length > 256) return new Response("Bad signature", { status: 400 });

    const raw = await req.text();
    if (raw.length > MAX_WEBHOOK_BYTES) return new Response("Payload too large", { status: 413 });

    const sig = Buffer.from(sigHeader);
    const expected = Buffer.from(
      crypto.createHmac("sha256", secret).update(raw).digest("hex")
    );
    if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected))
      return new Response("Bad signature", { status: 400 });

    let event: any;
    try {
      event = JSON.parse(raw);
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }
    if (event?.event === "payment.captured" || event?.event === "order.paid") {
      const pay = event?.payload?.payment?.entity;
      if (typeof pay?.order_id === "string" && typeof pay?.id === "string") {
        const amount = typeof pay.amount === "number" ? pay.amount : undefined;
        const currency = typeof pay.currency === "string" ? pay.currency : undefined;
        await markOrderPaid(pay.order_id, pay.id, amount, currency);
      }
    }
    return new Response("ok");
  },
  { timeoutMs: 12_000, routeLabel: "/api/webhooks/razorpay" }
);
