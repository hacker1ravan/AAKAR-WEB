import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { ASSIGNABLE_ROLES } from "@/lib/rbac";

const schema = z.object({
  role: z.enum(ASSIGNABLE_ROLES),
});

// Assign an RBAC role to a verified user. Bumps sessionVersion so role changes take effect immediately.
export const PATCH = adminRoute(async (_, { params, body, session }) => {
  const me = session.user as { id?: string };
  if (params.id === me.id && body.role !== "admin") {
    return fail("You cannot remove your own admin role while signed in.", 409);
  }

  const target = await prisma.user.findUnique({
    where: { id: params.id },
    select: { id: true, email: true, role: true, emailVerified: true },
  });
  if (!target || target.role === "guest" || target.role === "deleted") {
    return fail("User not found", 404);
  }
  if (!target.emailVerified && body.role !== "customer") {
    return fail("Only email-verified users can be granted staff roles.", 409);
  }
  if (target.role === "admin" && body.role !== "admin") {
    const adminCount = await prisma.user.count({ where: { role: "admin" } });
    if (adminCount <= 1) {
      return fail("Cannot demote the last remaining admin.", 409);
    }
  }

  const updated = await prisma.user.update({
    where: { id: params.id },
    data: {
      role: body.role,
      sessionVersion: { increment: 1 },
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      emailVerified: true,
      totpEnabled: true,
      createdAt: true,
    },
  });

  return ok(updated);
}, { schema, permission: "users:manage" });
