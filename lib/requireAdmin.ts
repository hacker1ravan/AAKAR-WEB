import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "./auth";
import { canAccessAdminPanel, hasPermission, type Permission } from "./rbac";

// Any logged-in staff user (used by the two-factor setup pages themselves and admin shell)
export async function requireAdminAny(permission?: Permission) {
  const session = await getServerSession(authOptions);
  const role = (session?.user as { role?: string } | undefined)?.role;
  if (!canAccessAdminPanel(role)) return null;
  if (permission && !hasPermission(role, permission)) return null;
  return session;
}

// Staff user allowed to access the panel / perform an RBAC-protected action.
// If ADMIN_REQUIRE_2FA=1, requires two-factor login. Fail-closed: if no permission is given, requires full "admin".
export async function requireAdmin(permission?: Permission) {
  const session = await requireAdminAny();
  if (!session) return null;
  const user = session.user as { role?: string; tf?: boolean };
  if (process.env.ADMIN_REQUIRE_2FA === "1" && !user.tf) return null;
  if (permission) {
    return hasPermission(user.role, permission) ? session : null;
  }
  return user.role === "admin" ? session : null;
}

// Defense-in-depth guard for Server Component admin pages (blocks middleware bypass or parallel RSC data leaks).
export async function requireAdminPage(nextPath = "/admin", permission: Permission = "dashboard:view") {
  const session = await requireAdminAny();
  if (!session) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  const user = session.user as { role?: string; tf?: boolean };
  if (process.env.ADMIN_REQUIRE_2FA === "1" && !user.tf) {
    redirect("/admin/security");
  }
  if (!hasPermission(user.role, permission)) {
    redirect("/admin");
  }
  return session;
}
