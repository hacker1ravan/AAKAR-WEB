import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fail, ok } from "@/lib/api";
import { audit } from "@/lib/audit";
import { backupPayloadSchema, MAX_BACKUP_BYTES, restoreBackupPayload } from "@/lib/backup";
import { revalidateCatalog } from "@/lib/catalog";
import { revalidatePage } from "@/lib/pages";
import { prisma } from "@/lib/prisma";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { requireAdmin } from "@/lib/requireAdmin";
import { revalidateSettings } from "@/lib/settings";
import { verifyPassword } from "@/lib/password";

export const dynamic = "force-dynamic";

const restoreRequestSchema = z.object({
  password: z.string().min(1).max(200),
  confirm: z.literal("RESTORE"),
  mode: z.enum(["merge", "replace"]),
  backup: z.unknown(),
});

export async function POST(req: Request) {
  const session = await requireAdmin("backups:manage");
  if (!session) return fail("Forbidden", 403);

  const me = session.user as { id?: string; email?: string | null };
  const ip = clientIp(req);

  if (!(await rateLimit(`backup-restore:${me.id ?? ip}`, 5, 900))) {
    return fail("Too many restore attempts. Try again in 15 minutes.", 429);
  }

  const contentLength = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BACKUP_BYTES) {
    return fail("Backup file is too large (max 25 MB).", 413);
  }

  const rawText = await req.text();
  if (Buffer.byteLength(rawText, "utf8") > MAX_BACKUP_BYTES) {
    return fail("Backup file is too large (max 25 MB).", 413);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return fail("Invalid JSON payload", 400);
  }

  const reqCheck = restoreRequestSchema.safeParse(parsedJson);
  if (!reqCheck.success) {
    return fail(reqCheck.error.issues[0]?.message || "Enter your password and type RESTORE to confirm.", 400);
  }

  const user = me.id
    ? await prisma.user.findUnique({ where: { id: me.id }, select: { id: true, email: true, password: true } })
    : null;
  if (!user || !(await verifyPassword(reqCheck.data.password, user.password))) {
    await audit({ actor: me, action: "database restore failed (wrong password)", target: reqCheck.data.mode, ip });
    return fail("Your password is not correct", 403);
  }

  const backupCheck = backupPayloadSchema.safeParse(reqCheck.data.backup);
  if (!backupCheck.success) {
    return fail(
      `Invalid backup file: ${backupCheck.error.issues[0]?.message || "schema check failed"}`,
      400
    );
  }

  if (reqCheck.data.mode === "replace" && backupCheck.data.scope !== "full") {
    return fail("Full database replace mode requires a full backup snapshot.", 400);
  }

  try {
    const result = await restoreBackupPayload(prisma, backupCheck.data, reqCheck.data.mode);

    revalidateSettings();
    revalidateCatalog({ products: true, categories: true, banners: true });
    for (const page of backupCheck.data.data.pages) {
      revalidatePage(page.slug);
    }
    revalidatePath("/", "layout");

    await audit({
      actor: user,
      action: "database restored from backup",
      target: `${result.scope}:${result.mode}`,
      details: JSON.stringify(result.restored),
      ip,
    });

    return ok(result);
  } catch (e: unknown) {
    const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code?: unknown }).code) : "";
    if (code === "P2002" || code === "P2003") {
      return fail(
        "Database record conflict during merge restore (duplicate email/slug/invoice or missing parent record). Use 'replace' mode with a full backup on clean recovery.",
        409
      );
    }
    throw e;
  }
}
