import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { couponSchema, couponData } from "@/lib/schemas";

const PAGE_SIZE = 25;

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(100, Math.max(1, Math.floor(Number(sp.get("limit"))) || PAGE_SIZE));
  const total = await prisma.coupon.count();
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(1, Math.floor(Number(sp.get("page"))) || 1), pages);

  const coupons = await prisma.coupon.findMany({
    orderBy: { id: "desc" },
    skip: (page - 1) * limit,
    take: limit,
  });
  return ok({ coupons, total, page, pages });
}, { permission: "coupons:write" });

export const POST = adminRoute(async (_, { body }) => {
  const data = couponData(body);
  if (await prisma.coupon.findUnique({ where: { code: data.code } }))
    return fail("Coupon code already exists", 409);
  return ok(await prisma.coupon.create({ data }), 201);
}, { schema: couponSchema, permission: "coupons:write" });
