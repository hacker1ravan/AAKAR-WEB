// Standalone CLI disaster-recovery restore script.
// Usage:
//   npx tsx prisma/restore.ts --file=backups/aakar-backup-full-....json --mode=merge
//   npx tsx prisma/restore.ts --file=backups/aakar-backup-full-....json --mode=replace --yes
import "dotenv/config";
import fs from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { backupPayloadSchema, restoreBackupPayload, type RestoreMode } from "../lib/backup";

function parseArgs() {
  const args = process.argv.slice(2);
  let file = "";
  let mode: RestoreMode = "merge";
  let yes = false;

  for (const a of args) {
    if (a.startsWith("--file=")) file = a.slice("--file=".length).trim();
    else if (a.startsWith("--mode=")) {
      const m = a.slice("--mode=".length);
      if (m === "merge" || m === "replace") mode = m;
      else throw new Error(`Invalid --mode=${m}. Use "merge" or "replace".`);
    } else if (a === "--yes" || a === "-y") {
      yes = true;
    } else if (!a.startsWith("-") && !file) {
      file = a;
    }
  }

  if (!file) {
    throw new Error("Specify a backup file with --file=backups/your-backup.json");
  }
  if (mode === "replace" && !yes) {
    throw new Error("Refusing to wipe existing data in --mode=replace without --yes flag.");
  }
  return { file, mode };
}

async function main() {
  const { file, mode } = parseArgs();
  const raw = await fs.readFile(file, "utf8");
  const json = JSON.parse(raw);
  const parsed = backupPayloadSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`Invalid backup file: ${parsed.error.issues[0]?.message || "schema validation failed"}`);
  }
  if (mode === "replace" && parsed.data.scope !== "full") {
    throw new Error("--mode=replace requires a full backup snapshot.");
  }

  const prisma = new PrismaClient();
  try {
    console.log(`Restoring ${parsed.data.scope} backup (${parsed.data.exportedAt}) using mode="${mode}"...`);
    const result = await restoreBackupPayload(prisma, parsed.data, mode);
    console.log("Restore complete:", JSON.stringify(result));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Restore failed:", err);
  process.exit(1);
});
