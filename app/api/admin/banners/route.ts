import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { bannerSchema, bannerData } from "@/lib/schemas";
import { revalidateCatalog } from "@/lib/catalog";

const PAGE_SIZE = 20;

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(100, Math.max(1, Math.floor(Number(sp.get("limit"))) || PAGE_SIZE));
  const total = await prisma.banner.count();
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(1, Math.floor(Number(sp.get("page"))) || 1), pages);

  const banners = await prisma.banner.findMany({
    orderBy: [{ position: "asc" }, { id: "desc" }],
    skip: (page - 1) * limit,
    take: limit,
  });
  return ok({ banners, total, page, pages });
}, { permission: "banners:write" });

export const POST = adminRoute(async (_, { body }) => {
  const b = await prisma.banner.create({ data: bannerData(body) });
  revalidateCatalog({ banners: true });
  revalidatePath("/");
  return ok(b, 201);
}, { schema: bannerSchema, permission: "banners:write" });
