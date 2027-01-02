import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok } from "@/lib/api";
import { revalidateCatalog } from "@/lib/catalog";

export const PUT = adminRoute(
  async (_, { params, body }) => {
    const updated = await prisma.variant.update({ where: { id: params.id }, data: { stock: body.stock } });
    revalidateCatalog({ products: true, productIds: [updated.productId] });
    return ok(updated);
  },
  { schema: z.object({ stock: z.number().int().min(0).max(100000) }), permission: "products:write" }
);
