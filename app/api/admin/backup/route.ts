import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, fail } from "@/lib/api";
import { audit } from "@/lib/audit";
import {
  createBackupPayload,
  getAutomatedBackupHistory,
  getDatabaseCounts,
  MAX_BACKUP_BYTES,
  runAutomatedBackup,
} from "@/lib/backup";
import { prisma } from "@/lib/prisma";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { verifyPassword } from "@/lib/password";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const exportSchema = z.object({
  action: z.enum(["export", "automated"]).optional().default("export"),
  scope: z.enum(["full", "catalog"]),
  password: z.string().min(1).max(200).optional(),
});

export const GET = adminRoute(async () => {
  const [counts, auto] = await Promise.all([
    getDatabaseCounts(prisma),
    getAutomatedBackupHistory(8),
  ]);
  return NextResponse.json(
    { counts, maxBytes: MAX_BACKUP_BYTES, automated: auto },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}, { permission: "backups:read" });

export const POST = adminRoute(async (req, { body, session }) => {
  const me = session.user as { id?: string; email?: string | null };
  const ip = clientIp(req);
  if (!(await rateLimit(`backup-export:${me.id ?? ip}`, 10, 900))) {
    return fail("Too many backup requests. Try again in 15 minutes.", 429);
  }

  if (body.action === "automated") {
    const summary = await runAutomatedBackup(body.scope, "admin-ui");
    return NextResponse.json({ ok: true, summary }, { headers: { "Cache-Control": "private, no-store" } });
  }

  if (!body.password) {
    return fail("Enter your password to export a full backup.", 400);
  }

  const user = me.id
    ? await prisma.user.findUnique({ where: { id: me.id }, select: { id: true, email: true, password: true } })
    : null;
  if (!user || !(await verifyPassword(body.password, user.password))) {
    await audit({ actor: me, action: "database backup export failed (wrong password)", target: body.scope, ip });
    return fail("Your password is not correct", 403);
  }

  const payload = await createBackupPayload(prisma, body.scope);
  await audit({
    actor: user,
    action: "database backup exported",
    target: body.scope,
    details: JSON.stringify(payload.counts),
    ip,
  });

  const stamp = payload.exportedAt.replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  const filename = `aakar-backup-${body.scope}-${stamp}Z.json`;

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}, { schema: exportSchema, permission: "backups:manage", timeoutMs: 28_000 });
