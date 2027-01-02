import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { revalidateCatalog } from "@/lib/catalog";

export const PUT = adminRoute(
  async (_, { params, body }) => {
    const r = await prisma.review.update({ where: { id: params.id }, data: { status: body.status } });
    revalidateCatalog({ reviewProductId: r.productId });
    return ok(r);
  },
  { schema: z.object({ status: z.enum(["approved", "rejected"]) }), permission: "reviews:moderate" }
);

export const DELETE = adminRoute(async (_, { params }) => {
  const r = await prisma.review.delete({ where: { id: params.id } });
  revalidateCatalog({ reviewProductId: r.productId });
  return ok();
}, { permission: "reviews:moderate" });
