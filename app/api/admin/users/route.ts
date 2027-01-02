import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { ASSIGNABLE_ROLES } from "@/lib/rbac";

const PAGE_SIZE = 25;

// Paginated user & staff role listing for RBAC management (admin only).
export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams;
  const term = (sp.get("q") ?? "").trim().slice(0, 80);
  const roleFilter = (sp.get("role") ?? "").trim();
  const limit = Math.min(100, Math.max(1, Math.floor(Number(sp.get("limit"))) || PAGE_SIZE));

  const where: Prisma.UserWhereInput = {
    role: (ASSIGNABLE_ROLES as readonly string[]).includes(roleFilter)
      ? roleFilter
      : { in: [...ASSIGNABLE_ROLES] },
    ...(term
      ? {
          OR: [
            { email: { contains: term, mode: "insensitive" } },
            { name: { contains: term, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const total = await prisma.user.count({ where });
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(1, Math.floor(Number(sp.get("page"))) || 1), pages);

  const users = await prisma.user.findMany({
    where,
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      emailVerified: true,
      totpEnabled: true,
      createdAt: true,
    },
    orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    skip: (page - 1) * limit,
    take: limit,
  });

  return ok({ users, total, page, pages });
}, { permission: "users:manage" });
