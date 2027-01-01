import { expireStaleOrders, cleanupOldData } from "@/lib/expiry";
import { reportError } from "@/lib/monitor";
import { sameToken } from "@/lib/token";

// Optional scheduler hook. The store also releases unpaid orders by itself as it is used,
// so this only makes it happen on a fixed timetable.
export async function GET(req: Request) {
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
  return Response.json({ expired });
}
