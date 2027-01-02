import { getServerSession } from "next-auth";
import { authOptions } from "./auth";
import { sameToken } from "./token";
import { hasPermission } from "./rbac";

// An order can be opened by its owner, by authorized staff, or by anyone holding its private link (guest orders).
export async function canAccessOrder(
  order: { userId: string; accessToken: string },
  token?: string | null
) {
  if (token && sameToken(token, order.accessToken)) return true;
  const user = (await getServerSession(authOptions))?.user as { id?: string; role?: string; tf?: boolean } | undefined;
  const isAuthorizedStaff =
    hasPermission(user?.role, "orders:read") && (process.env.ADMIN_REQUIRE_2FA !== "1" || !!user?.tf);
  return !!user && (user.id === order.userId || isAuthorizedStaff);
}
