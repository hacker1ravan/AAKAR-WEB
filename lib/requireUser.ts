import { getServerSession } from "next-auth";
import { authOptions } from "./auth";
import { hasPermission } from "./rbac";

export type SessionUser = { id: string; email: string; role: string; name?: string | null; tf?: boolean };

// The logged-in customer or staff user (excludes guest/deleted roles), or null
export async function requireUser(): Promise<SessionUser | null> {
  const u = (await getServerSession(authOptions))?.user as SessionUser | undefined;
  if (!u?.id || !hasPermission(u.role, "account:self")) return null;
  return u;
}
