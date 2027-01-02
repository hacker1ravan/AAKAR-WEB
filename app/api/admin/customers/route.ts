import { adminRoute, ok } from "@/lib/api";
import { loadCustomersPage } from "@/lib/customers";

const PAGE_SIZE = 25;

// Customers with order stats. Filters: ?q= (name/email/phone) &sort=new|spent|orders &page=
export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim().slice(0, 80);
  const rawSort = sp.get("sort") ?? "new";
  const sort = rawSort === "spent" || rawSort === "orders" ? rawSort : "new";
  const page = Math.max(1, Math.floor(Number(sp.get("page"))) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(Number(sp.get("limit"))) || PAGE_SIZE));

  const res = await loadCustomersPage({ q, sort, page, pageSize: limit });
  return ok(res);
}, { permission: "customers:read" });
