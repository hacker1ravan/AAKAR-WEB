import { requireAdminPage } from "@/lib/requireAdmin";
import ProductForm from "../ProductForm";

export default async function NewProduct() {
  await requireAdminPage("/admin/products/new", "products:write");
  return <ProductForm />;
}
