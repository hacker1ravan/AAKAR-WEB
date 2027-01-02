import { adminRoute, fail } from "@/lib/api";
import { loadCustomers } from "@/lib/customers";
import { csvResponse } from "@/lib/csv";
import { clientIp, rateLimit } from "@/lib/rateLimit";

export const GET = adminRoute(async (req, { session }) => {
  const me = session.user as { id?: string };
  if (!(await rateLimit(`export-cust:${me.id ?? clientIp(req)}`, 15, 900))) {
    return fail("Too many export requests. Try again shortly.", 429);
  }
  const list = await loadCustomers();
  const date = (d: Date | null) => (d ? d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "");
  return csvResponse("customers.csv", [
    ["Name", "Email", "Phone", "Orders", "Total spent (INR)", "Last order", "Joined"],
    ...list.map((c) => [c.name, c.email, c.phone, c.orders, c.spent / 100, date(c.lastOrder), date(c.joined)]),
  ]);
}, { permission: "customers:export" });
