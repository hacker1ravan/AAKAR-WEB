import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireAdminPage } from "@/lib/requireAdmin";
import ProductForm from "../ProductForm";

export default async function EditProduct({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireAdminPage(`/admin/products/${id}`, "products:write");
  const product = await prisma.product.findUnique({ where: { id }, include: { variants: true } });
  if (!product) notFound();
  return <ProductForm product={product} />;
}
