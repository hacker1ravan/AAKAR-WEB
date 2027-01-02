import { getSettings } from "@/lib/settings";
import { pinInfo } from "@/lib/pricing";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { ok, fail } from "@/lib/api";
import { withApiHandler } from "@/lib/apiHandler";

export const GET = withApiHandler(async (req: Request) => {
  if (!(await rateLimit(`pincode:${clientIp(req)}`, 60, 600)))
    return fail("Too many requests. Try again shortly.", 429);
  const pin = new URL(req.url).searchParams.get("pin") ?? "";
  if (!/^[1-9]\d{5}$/.test(pin)) return fail("Enter a valid 6 digit pincode");
  const r = pinInfo(pin, await getSettings());
  return ok({ deliverable: r.deliverable, codAllowed: r.codAllowed });
}, { timeoutMs: 6_000, routeLabel: "/api/pincode" });
