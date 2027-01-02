import { expireStaleOrders, cleanupOldData } from "@/lib/expiry";
import { reportError } from "@/lib/monitor";
import { sameToken } from "@/lib/token";
import { withApiHandler } from "@/lib/apiHandler";
import { processDueJobs } from "@/lib/jobQueue";

export const maxDuration = 30;

export const GET = withApiHandler(
  async (req: Request) => {
    const secret = process.env.CRON_SECRET;
    const auth = req.headers.get("authorization") ?? "";
    const match = auth.match(/^Bearer\s+(.+)$/i);
    const given = match ? match[1].trim() : "";
    if (!secret || !given || !sameToken(given, secret)) return new Response("Unauthorized", { status: 401 });

    let expired = 0;
    try {
      expired = await expireStaleOrders();
    } catch (e) {
      await reportError(e, "cron expireStaleOrders");
    }
    try {
      await cleanupOldData();
    } catch (e) {
      await reportError(e, "cron cleanupOldData");
    }
    const jobs = await processDueJobs(25).catch(() => ({ promoted: 0, processed: 0, failed: 0 }));
    return Response.json({ expired, jobs });
  },
  { timeoutMs: 25_000, routeLabel: "/api/cron/expire-orders" }
);
