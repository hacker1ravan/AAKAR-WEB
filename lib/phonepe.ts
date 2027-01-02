import { StandardCheckoutClient, Env } from "pg-sdk-node";
import { withCircuitBreaker } from "./circuitBreaker";
import { withSpan } from "./telemetry";

let client: StandardCheckoutClient | null = null;

// Created on first use, so the site still starts (and builds) before you add your PhonePe keys.
// Uses the Standard Checkout v2 OAuth credentials (client id/secret/version), NOT the old salt key.
export function phonepe() {
  if (!client) {
    const clientId = process.env.PHONEPE_CLIENT_ID;
    const clientSecret = process.env.PHONEPE_CLIENT_SECRET;
    const clientVersion = Number(process.env.PHONEPE_CLIENT_VERSION?.trim() || "1");
    if (!Number.isInteger(clientVersion) || clientVersion <= 0)
      throw new Error("PHONEPE_CLIENT_VERSION must be a positive integer");
    if (!clientId || !clientSecret)
      throw new Error(
        "PhonePe keys are missing. Add PHONEPE_CLIENT_ID and PHONEPE_CLIENT_SECRET to .env"
      );
    // Default to the sandbox so test keys are used until PHONEPE_ENV is set to "production".
    const env = process.env.PHONEPE_ENV === "production" ? Env.PRODUCTION : Env.SANDBOX;
    client = StandardCheckoutClient.getInstance(clientId, clientSecret, clientVersion, env);
  }
  return client;
}

export async function phonepePayWithBreaker(request: Parameters<StandardCheckoutClient["pay"]>[0]) {
  return withSpan("phonepe.pay", { kind: "CLIENT", attributes: { "net.peer.name": "api.phonepe.com" } }, () =>
    withCircuitBreaker(
      "phonepe",
      () => phonepe().pay(request),
      { failureThreshold: 5, cooldownMs: 30_000, timeoutMs: 8_000 }
    )
  );
}

export async function phonepeStatusWithBreaker(merchantOrderId: string) {
  return withSpan(
    "phonepe.getOrderStatus",
    { kind: "CLIENT", attributes: { "net.peer.name": "api.phonepe.com" } },
    () =>
      withCircuitBreaker(
        "phonepe",
        () => phonepe().getOrderStatus(merchantOrderId),
        { failureThreshold: 5, cooldownMs: 30_000, timeoutMs: 8_000 }
      )
  );
}
