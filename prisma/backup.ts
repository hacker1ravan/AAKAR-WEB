// Standalone CLI backup script for automated cron or disaster recovery.
// Usage:
//   npx tsx prisma/backup.ts
//   npx tsx prisma/backup.ts --scope=catalog --out=backups/catalog.json
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { createBackupPayload, type BackupScope } from "../lib/backup";

function parseArgs() {
  const args = process.argv.slice(2);
  let scope: BackupScope = "full";
  let outFile = "";
  for (const a of args) {
    if (a.startsWith("--scope=")) {
      const val = a.slice("--scope=".length);
      if (val === "catalog" || val === "full") scope = val;
      else throw new Error(`Invalid --scope=${val}. Use "full" or "catalog".`);
    } else if (a.startsWith("--out=")) {
      outFile = a.slice("--out=".length).trim();
    }
  }
  return { scope, outFile };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const { scope, outFile } = parseArgs();
    const payload = await createBackupPayload(prisma, scope);
    const stamp = payload.exportedAt.replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
    const target = outFile || path.join(process.cwd(), "backups", `aakar-backup-${scope}-${stamp}Z.json`);

    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify(payload, null, 2), { mode: 0o600 });

    console.log(`Backup written (${scope}):`, target);
    console.log("Row counts:", JSON.stringify(payload.counts));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Backup failed:", err);
  process.exit(1);
});
