export type Role = "admin" | "manager" | "support" | "editor" | "customer" | "guest" | "deleted";

export const STAFF_ROLES = ["admin", "manager", "support", "editor"] as const;
export const ASSIGNABLE_ROLES = ["customer", "editor", "support", "manager", "admin"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export type Permission =
  | "dashboard:view"
  | "analytics:view"
  | "products:read"
  | "products:write"
  | "categories:write"
  | "banners:write"
  | "coupons:write"
  | "orders:read"
  | "orders:write"
  | "orders:export"
  | "returns:read"
  | "returns:resolve"
  | "reviews:moderate"
  | "customers:read"
  | "customers:export"
  | "pages:write"
  | "settings:read"
  | "settings:write"
  | "activity:view"
  | "backups:read"
  | "backups:manage"
  | "users:manage"
  | "security:manage"
  | "account:self";

const ALL_PERMISSIONS: Permission[] = [
  "dashboard:view",
  "analytics:view",
  "products:read",
  "products:write",
  "categories:write",
  "banners:write",
  "coupons:write",
  "orders:read",
  "orders:write",
  "orders:export",
  "returns:read",
  "returns:resolve",
  "reviews:moderate",
  "customers:read",
  "customers:export",
  "pages:write",
  "settings:read",
  "settings:write",
  "activity:view",
  "backups:read",
  "backups:manage",
  "users:manage",
  "security:manage",
  "account:self",
];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  admin: new Set<Permission>(ALL_PERMISSIONS),
  manager: new Set<Permission>([
    "dashboard:view",
    "analytics:view",
    "products:read",
    "products:write",
    "categories:write",
    "banners:write",
    "coupons:write",
    "orders:read",
    "orders:write",
    "orders:export",
    "returns:read",
    "returns:resolve",
    "reviews:moderate",
    "customers:read",
    "customers:export",
    "pages:write",
    "settings:read",
    "activity:view",
    "security:manage",
    "account:self",
  ]),
  support: new Set<Permission>([
    "dashboard:view",
    "orders:read",
    "orders:write",
    "returns:read",
    "returns:resolve",
    "reviews:moderate",
    "customers:read",
    "security:manage",
    "account:self",
  ]),
  editor: new Set<Permission>([
    "dashboard:view",
    "products:read",
    "products:write",
    "categories:write",
    "banners:write",
    "pages:write",
    "security:manage",
    "account:self",
  ]),
  customer: new Set<Permission>(["account:self"]),
  guest: new Set<Permission>(),
  deleted: new Set<Permission>(),
};

export const ROLE_DESCRIPTIONS: Record<AssignableRole, { label: string; summary: string }> = {
  admin: { label: "Admin", summary: "Full store control including settings, backups, and staff roles" },
  manager: { label: "Manager", summary: "Catalog, orders, returns, customers, coupons, and analytics" },
  support: { label: "Support", summary: "Manage orders, returns, reviews, and view customers" },
  editor: { label: "Editor", summary: "Manage products, categories, banners, and CMS pages" },
  customer: { label: "Customer", summary: "Standard storefront shopper account" },
};

export function isStaffRole(role?: string | null): role is StaffRole {
  return Boolean(role && (STAFF_ROLES as readonly string[]).includes(role));
}

export function canAccessAdminPanel(role?: string | null): boolean {
  return isStaffRole(role);
}

export function hasPermission(role: string | null | undefined, perm: Permission): boolean {
  if (!role || !Object.hasOwn(ROLE_PERMISSIONS, role)) return false;
  return ROLE_PERMISSIONS[role as Role].has(perm);
}

export function hasAnyPermission(role: string | null | undefined, perms: Permission[]): boolean {
  return perms.some((p) => hasPermission(role, p));
}

const ADMIN_ROUTE_PERMS: Array<{ prefix: string; perm: Permission }> = [
  { prefix: "/admin/users", perm: "users:manage" },
  { prefix: "/admin/backups", perm: "backups:manage" },
  { prefix: "/admin/settings", perm: "settings:write" },
  { prefix: "/admin/activity", perm: "activity:view" },
  { prefix: "/admin/observability", perm: "analytics:view" },
  { prefix: "/admin/sales", perm: "analytics:view" },
  { prefix: "/admin/alerts", perm: "dashboard:view" },
  { prefix: "/admin/products", perm: "products:read" },
  { prefix: "/admin/low-stock", perm: "products:read" },
  { prefix: "/admin/categories", perm: "categories:write" },
  { prefix: "/admin/banners", perm: "banners:write" },
  { prefix: "/admin/coupons", perm: "coupons:write" },
  { prefix: "/admin/orders", perm: "orders:read" },
  { prefix: "/admin/returns", perm: "returns:read" },
  { prefix: "/admin/reviews", perm: "reviews:moderate" },
  { prefix: "/admin/customers", perm: "customers:read" },
  { prefix: "/admin/pages", perm: "pages:write" },
  { prefix: "/admin/security", perm: "security:manage" },
  { prefix: "/admin", perm: "dashboard:view" },
];

export function requiredPermissionForAdminPath(pathname: string): Permission | null {
  for (const rule of ADMIN_ROUTE_PERMS) {
    if (pathname === rule.prefix || pathname.startsWith(rule.prefix + "/")) {
      return rule.perm;
    }
  }
  return null;
}
