import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { bannerSchema, bannerData } from "@/lib/schemas";
import { revalidateCatalog } from "@/lib/catalog";

export const PUT = adminRoute(async (_, { params, body }) => {
  const b = await prisma.banner.update({ where: { id: params.id }, data: bannerData(body) });
  revalidateCatalog({ banners: true });
  revalidatePath("/");
  return ok(b);
}, { schema: bannerSchema, permission: "banners:write" });

export const DELETE = adminRoute(async (_, { params }) => {
  await prisma.banner.delete({ where: { id: params.id } });
  revalidateCatalog({ banners: true });
  revalidatePath("/");
  return ok();
}, { permission: "banners:write" });
