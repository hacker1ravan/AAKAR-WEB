import { clientIp } from "./rateLimit";
import { withCircuitBreaker } from "./circuitBreaker";
import { logger } from "./logger";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function isCaptchaEnabled(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

// Verifies a Cloudflare Turnstile response token when TURNSTILE_SECRET_KEY is configured.
// Uses an explicit 5s timeout and circuit breaker to prevent outage pileups.
export async function verifyCaptcha(
  token: unknown,
  req?: { headers?: any }
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;
  if (typeof token !== "string") return false;
  const response = token.trim();
  if (!response || response.length > 4096) return false;

  try {
    return await withCircuitBreaker(
      "turnstile",
      async () => {
        const body = new URLSearchParams({ secret, response });
        const ip = clientIp(req);
        if (ip && ip !== "unknown") body.set("remoteip", ip);

        const res = await fetch(TURNSTILE_VERIFY_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: body.toString(),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) throw new Error(`Turnstile HTTP ${res.status}`);
        const data = (await res.json().catch(() => null)) as { success?: boolean } | null;
        return data?.success === true;
      },
      { failureThreshold: 5, cooldownMs: 30_000 }
    );
  } catch (err) {
    logger.warn("Turnstile verification failed or circuit open", { error: err });
    return process.env.TURNSTILE_FAIL_OPEN === "1";
  }
}
