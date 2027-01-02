import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, fail } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createBackupPayload, getDatabaseCounts, MAX_BACKUP_BYTES } from "@/lib/backup";
import { prisma } from "@/lib/prisma";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { verifyPassword } from "@/lib/password";

export const dynamic = "force-dynamic";

const exportSchema = z.object({
  scope: z.enum(["full", "catalog"]),
  password: z.string().min(1).max(200),
});

export const GET = adminRoute(async () => {
  const counts = await getDatabaseCounts(prisma);
  return NextResponse.json(
    { counts, maxBytes: MAX_BACKUP_BYTES },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}, { permission: "backups:read" });

export const POST = adminRoute(async (req, { body, session }) => {
  const me = session.user as { id?: string; email?: string | null };
  const ip = clientIp(req);
  if (!(await rateLimit(`backup-export:${me.id ?? ip}`, 10, 900))) {
    return fail("Too many backup requests. Try again in 15 minutes.", 429);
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
}, { schema: exportSchema, permission: "backups:manage" });
