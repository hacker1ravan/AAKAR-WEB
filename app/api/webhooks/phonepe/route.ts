import { phonepe } from "@/lib/phonepe";
import { markOrderPaidPhonePe } from "@/lib/orders";
import { reportError } from "@/lib/monitor";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { withApiHandler } from "@/lib/apiHandler";

const MAX_WEBHOOK_BYTES = 256 * 1024;

export const POST = withApiHandler(
  async (req: Request) => {
    if (!(await rateLimit(`wh-pp:${clientIp(req)}`, 300, 60)))
      return new Response("Too many requests", { status: 429 });
    const username = process.env.PHONEPE_WEBHOOK_USERNAME;
    const password = process.env.PHONEPE_WEBHOOK_PASSWORD;
    if (!username || !password) return new Response("Webhook not configured", { status: 500 });

    const authorization = (req.headers.get("authorization") ?? "").trim();
    if (!authorization || authorization.length > 512) return new Response("Unauthorized", { status: 401 });

    const raw = await req.text();
    if (raw.length > MAX_WEBHOOK_BYTES) return new Response("Payload too large", { status: 413 });

    try {
      const cb = phonepe().validateCallback(username, password, authorization, raw);
      const payload = cb.payload;
      if (payload?.state === "COMPLETED" && payload.merchantOrderId) {
        const txnId =
          payload.paymentDetails?.find((p) => p.state === "COMPLETED")?.transactionId ??
          payload.paymentDetails?.[0]?.transactionId ??
          payload.merchantOrderId;
        const amount = typeof payload.amount === "number" ? payload.amount : undefined;
        await markOrderPaidPhonePe(String(payload.merchantOrderId), String(txnId), amount);
      }
      return new Response("ok");
    } catch (e) {
      await reportError(e, "PhonePe webhook");
      return new Response("Bad callback", { status: 400 });
    }
  },
  { timeoutMs: 12_000, routeLabel: "/api/webhooks/phonepe" }
);
