import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { adminRoute, ok, fail } from "@/lib/api";
import { getFreshPage, revalidatePage } from "@/lib/pages";

export const GET = adminRoute(async (_, { params }) => {
  const page = await getFreshPage(params.slug);
  return page ? ok(page) : fail("Not found", 404);
}, { permission: "pages:write" });

export const PUT = adminRoute(
  async (_, { params, body }) => {
    if (!(await getFreshPage(params.slug))) return fail("Not found", 404);
    const page = await prisma.page.update({ where: { slug: params.slug }, data: body });
    revalidatePage(params.slug);
    revalidatePath(`/${params.slug}`);
    return ok(page);
  },
  { schema: z.object({ title: z.string().trim().min(1).max(80), content: z.string().max(20000) }), permission: "pages:write" }
);
