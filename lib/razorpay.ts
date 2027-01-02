import Razorpay from "razorpay";
import { withCircuitBreaker } from "./circuitBreaker";
import { withSpan } from "./telemetry";

let client: Razorpay | null = null;

// Created on first use, so the site still starts (and builds) before you add your Razorpay keys.
export function razorpay() {
  if (!client) {
    const key_id = process.env.RAZORPAY_KEY_ID;
    const key_secret = process.env.RAZORPAY_KEY_SECRET;
    if (!key_id || !key_secret)
      throw new Error("Razorpay keys are missing. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to .env");
    client = new Razorpay({ key_id, key_secret });
  }
  return client;
}

export async function createRazorpayOrderWithBreaker(opts: {
  amount: number;
  currency: string;
  receipt: string;
}) {
  return withSpan("razorpay.orders.create", { kind: "CLIENT", attributes: { "net.peer.name": "api.razorpay.com" } }, () =>
    withCircuitBreaker(
      "razorpay",
      () => razorpay().orders.create(opts),
      { failureThreshold: 5, cooldownMs: 30_000, timeoutMs: 8_000 }
    )
  );
}
