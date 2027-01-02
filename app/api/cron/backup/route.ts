import { prisma } from "@/lib/prisma";
import { runAutomatedBackup } from "@/lib/backup";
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
  const session = await requireAdmin("backups:manage");
  return Boolean(session);
}

// Automated scheduled backup endpoint: generates compressed SHA-256 snapshot,
// optionally pushes to BACKUP_WEBHOOK_URL, stores ring snapshot in Redis, and audits the run.
export const GET = withApiHandler(
  async (req) => {
    if (!(await isAuthorized(req))) {
      return new Response("Unauthorized", { status: 401 });
    }
    const sp = new URL(req.url).searchParams;
    const scope = sp.get("scope") === "catalog" ? "catalog" : "full";
    const summary = await runAutomatedBackup(scope, "cron");
    return Response.json({ ok: true, backup: summary, dbConnected: Boolean(prisma) });
  },
  { timeoutMs: 28_000, routeLabel: "/api/cron/backup" }
);

export const POST = GET;
