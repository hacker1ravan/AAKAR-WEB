import { processDueJobs, getJobQueueStats } from "@/lib/jobQueue";
import { requireAdmin } from "@/lib/requireAdmin";
import { sameToken } from "@/lib/token";
import { withApiHandler } from "@/lib/apiHandler";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

async function isAuthorized(req: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const given = match ? match[1].trim() : "";
  if (secret && given && sameToken(given, secret)) return true;
  const session = await requireAdmin("analytics:view");
  return Boolean(session);
}

// Worker endpoint to drain pending/delayed background jobs (emails, PDFs, alerts, cleanups).
export const GET = withApiHandler(
  async (req) => {
    if (!(await isAuthorized(req))) {
      return new Response("Unauthorized", { status: 401 });
    }
    const maxJobs = Math.min(100, Math.max(1, Number(new URL(req.url).searchParams.get("limit")) || 25));
    const result = await processDueJobs(maxJobs);
    const stats = await getJobQueueStats();
    return Response.json({ ...result, stats });
  },
  { timeoutMs: 25_000, routeLabel: "/api/cron/jobs" }
);

export const POST = GET;
