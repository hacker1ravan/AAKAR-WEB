import { StandardCheckoutClient, Env } from "pg-sdk-node";

let client: StandardCheckoutClient | null = null;

// Created on first use, so the site still starts (and builds) before you add your PhonePe keys.
// Uses the Standard Checkout v2 OAuth credentials (client id/secret/version), NOT the old salt key.
export function phonepe() {
  if (!client) {
    const clientId = process.env.PHONEPE_CLIENT_ID;
    const clientSecret = process.env.PHONEPE_CLIENT_SECRET;
    const clientVersion = Number(process.env.PHONEPE_CLIENT_VERSION ?? "1");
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
