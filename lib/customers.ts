import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { PAID_STATUSES } from "./constants";

export type CustomerRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  joined: Date;
  orders: number;
  spent: number;
  lastOrder: Date | null;
};

export async function loadCustomers(): Promise<CustomerRow[]> {
  const [users, stats, phones] = await Promise.all([
    prisma.user.findMany({
      where: { role: "customer" },
      select: { id: true, name: true, email: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.order.groupBy({
      by: ["userId"],
      where: { status: { in: PAID_STATUSES } },
      _sum: { total: true },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.order.findMany({
      distinct: ["userId"],
      orderBy: { createdAt: "desc" },
      select: { userId: true, shippingPhone: true },
    }),
  ]);
  const s = new Map(stats.map((x) => [x.userId, x]));
  const p = new Map(phones.map((x) => [x.userId, x.shippingPhone]));
  return users.map((u) => ({
    id: u.id,
    name: u.name ?? "",
    email: u.email,
    phone: p.get(u.id) ?? "",
    joined: u.createdAt,
    orders: s.get(u.id)?._count._all ?? 0,
    spent: s.get(u.id)?._sum.total ?? 0,
    lastOrder: s.get(u.id)?._max.createdAt ?? null,
  }));
}

// Paginated DB-level customer lookup (avoids scanning every user + order row into memory).
export async function loadCustomersPage(opts: {
  q?: string;
  sort?: "new" | "spent" | "orders";
  page: number;
  pageSize: number;
}): Promise<{ customers: CustomerRow[]; total: number; page: number; pages: number }> {
  const term = (opts.q ?? "").trim();
  const sort = opts.sort === "spent" || opts.sort === "orders" ? opts.sort : "new";
  const pageSize = Math.max(1, Math.min(100, opts.pageSize));

  const where: Prisma.UserWhereInput = {
    role: "customer",
    ...(term
      ? {
          OR: [
            { name: { contains: term, mode: "insensitive" } },
            { email: { contains: term, mode: "insensitive" } },
            { orders: { some: { shippingPhone: { contains: term } } } },
          ],
        }
      : {}),
  };

  if (sort === "new") {
    const total = await prisma.user.count({ where });
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, opts.page), pages);
    const users = await prisma.user.findMany({
      where,
      select: { id: true, name: true, email: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const ids = users.map((u) => u.id);
    const [stats, phones] = ids.length
      ? await Promise.all([
          prisma.order.groupBy({
            by: ["userId"],
            where: { userId: { in: ids }, status: { in: PAID_STATUSES } },
            _sum: { total: true },
            _count: { _all: true },
            _max: { createdAt: true },
          }),
          prisma.order.findMany({
            where: { userId: { in: ids } },
            distinct: ["userId"],
            orderBy: { createdAt: "desc" },
            select: { userId: true, shippingPhone: true },
          }),
        ])
      : [[], []];
    const s = new Map(stats.map((x) => [x.userId, x]));
    const p = new Map(phones.map((x) => [x.userId, x.shippingPhone]));
    return {
      customers: users.map((u) => ({
        id: u.id,
        name: u.name ?? "",
        email: u.email,
        phone: p.get(u.id) ?? "",
        joined: u.createdAt,
        orders: s.get(u.id)?._count._all ?? 0,
        spent: s.get(u.id)?._sum.total ?? 0,
        lastOrder: s.get(u.id)?._max.createdAt ?? null,
      })),
      total,
      page,
      pages,
    };
  }

  // Sort by aggregated spend or order count directly in PostgreSQL
  const like = `%${term}%`;
  const searchSql = term
    ? Prisma.sql`AND (
        COALESCE(u."name", '') ILIKE ${like}
        OR u."email" ILIKE ${like}
        OR EXISTS (SELECT 1 FROM "Order" op WHERE op."userId" = u."id" AND op."shippingPhone" LIKE ${like})
      )`
    : Prisma.empty;
  const orderSql =
    sort === "spent"
      ? Prisma.sql`COALESCE(SUM(o."total"), 0) DESC, u."createdAt" DESC`
      : Prisma.sql`COUNT(o."id") DESC, u."createdAt" DESC`;

  const countRows = await prisma.$queryRaw<{ c: number }[]>`
    SELECT COUNT(*)::int AS c
    FROM "User" u
    WHERE u."role" = 'customer'
    ${searchSql}
  `;
  const total = countRows[0]?.c ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, opts.page), pages);
  const offset = (page - 1) * pageSize;

  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      name: string | null;
      email: string;
      joined: Date;
      orders: number;
      spent: number;
      lastOrder: Date | null;
      phone: string | null;
    }>
  >`
    SELECT
      u."id",
      u."name",
      u."email",
      u."createdAt" AS "joined",
      COUNT(o."id")::int AS "orders",
      COALESCE(SUM(o."total"), 0)::int AS "spent",
      MAX(o."createdAt") AS "lastOrder",
      (SELECT lp."shippingPhone" FROM "Order" lp WHERE lp."userId" = u."id" ORDER BY lp."createdAt" DESC LIMIT 1) AS "phone"
    FROM "User" u
    LEFT JOIN "Order" o
      ON o."userId" = u."id"
      AND o."status" IN (${Prisma.join(PAID_STATUSES)})
    WHERE u."role" = 'customer'
    ${searchSql}
    GROUP BY u."id", u."name", u."email", u."createdAt"
    ORDER BY ${orderSql}
    LIMIT ${pageSize} OFFSET ${offset}
  `;

  return {
    customers: rows.map((r) => ({
      id: r.id,
      name: r.name ?? "",
      email: r.email,
      phone: r.phone ?? "",
      joined: r.joined,
      orders: r.orders,
      spent: r.spent,
      lastOrder: r.lastOrder,
    })),
    total,
    page,
    pages,
  };
}
