// Creates your first admin login and the store settings row.
// Run with: npx prisma db seed   (development only: use prisma/set-admin.ts for a live site)
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../lib/password";

const prisma = new PrismaClient();

async function main() {
  const email = (process.env.ADMIN_EMAIL ?? "admin@yourstore.com").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? (process.env.NODE_ENV === "production" ? "" : "ChangeThisPassword123");
  if (!password || (process.env.NODE_ENV === "production" && password.length < 12))
    throw new Error("Set ADMIN_PASSWORD (12+ characters) when seeding in production");

  await prisma.user.upsert({
    where: { email },
    update: { emailVerified: new Date() },
    create: { email, name: "Admin", password: await hashPassword(password), role: "admin", emailVerified: new Date() },
  });

  // Settings need a contact email before they can be saved, so start with the admin's.
  await prisma.siteSettings.upsert({
    where: { id: "main" },
    update: {},
    create: { id: "main", contactEmail: email },
  });

  console.log("Admin ready:", email, "(development only: do not use this password on a live site)");
}

main().finally(() => prisma.$disconnect());
