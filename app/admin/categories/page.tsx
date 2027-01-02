"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/fetcher";
import { useForm, useAction } from "@/lib/hooks";
import { DataTable } from "@/components/admin/DataTable";
import { FormMessage, Section, TextField, CheckField, ImageField, SubmitButton } from "@/components/ui/fields";
import { cld } from "@/lib/img";

const empty = { name: "", imageUrl: "", position: "0", active: true, codAvailable: true, sizeChart: "" };

export default function AdminCategories() {
  const [data, setData] = useState<{ categories: any[]; total: number; page: number; pages: number }>({
    categories: [], total: 0, page: 1, pages: 1,
  });
  const [page, setPage] = useState(1);
  const [editId, setEditId] = useState<string | null>(null);
  const { values: v, setValues, field } = useForm(empty);
  const { run, loading, msg, status } = useAction();
  const load = (p = page) =>
    api(`/api/admin/categories?page=${p}`).then((d) => {
      setData(d);
      setPage(d.page);
    });
  useEffect(() => { load(1); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => { setEditId(null); setValues(empty); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      name: v.name.trim(),
      imageUrl: v.imageUrl,
      position: Math.max(0, Math.round(Number(v.position)) || 0),
      active: v.active,
      codAvailable: v.codAvailable,
      sizeChart: v.sizeChart,
    };
    run(async () => {
      if (editId) await api(`/api/admin/categories/${editId}`, "PUT", body);
      else await api("/api/admin/categories", "POST", body);
      reset();
      await load();
    }, editId ? "Updated!" : "Category added!");
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-3xl mx-auto">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">Categories</h1>

      <form onSubmit={submit} className="space-y-3">
        <Section title={editId ? "Edit category" : "Add category"}>
          <TextField label="Name (e.g. Clothes, Jewellery)" required {...field("name")} />
          <ImageField label="Category image (shown on home page)" {...field("imageUrl")} />
          <TextField label="Display order (0 shows first)" type="number" {...field("position")} />
          <CheckField label="Show on website menu and home page" {...field("active")} />
          <CheckField label="Cash on Delivery available for products in this category" {...field("codAvailable")} />
          <TextField label="Size chart (one row per line, columns separated by |)" rows={6} {...field("sizeChart")} />
          <p className="text-xs">Example: first line "Size | Chest (in) | Waist (in)", next line "M | 38 | 32"</p>
        </Section>
        <FormMessage msg={msg} status={status} />
        <SubmitButton loading={loading}>{editId ? "Save changes" : "Add category"}</SubmitButton>
        {editId && <button type="button" className="btn btn-link btn-sm" onClick={reset}>Cancel edit</button>}
      </form>

      <DataTable
        rows={data.categories}
        cols={[
          { header: "", render: (c) => c.imageUrl ? <img src={cld(c.imageUrl, 96)} alt="" loading="lazy" decoding="async" className="h-10 w-10 object-cover rounded" /> : null },
          { header: "Name", render: (c) => c.name },
          { header: "Products", render: (c) => <Link href={`/admin/products?category=${encodeURIComponent(c.name)}`} className="btn btn-link btn-sm">{c.products}</Link> },
          { header: "Order", render: (c) => c.position },
          { header: "Visible", render: (c) => (c.active ? "Yes" : "Hidden") },
          { header: "COD", render: (c) => (c.codAvailable ? "Yes" : "No") },
        ]}
        actions={(c) => (
          <>
            <button className="btn btn-link btn-sm" disabled={loading} onClick={() => {
              setEditId(c.id);
              setValues({
                name: c.name, imageUrl: c.imageUrl, position: String(c.position),
                active: c.active, codAvailable: c.codAvailable, sizeChart: c.sizeChart,
              });
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}>Edit</button>
            <button className="btn btn-danger btn-sm" disabled={loading} onClick={() => {
              if (!confirm(`Delete "${c.name}"?`)) return;
              run(async () => {
                try {
                  await api(`/api/admin/categories/${c.id}`, "DELETE");
                } catch (e: any) {
                  if (!c.products) throw e;
                  const all = await api("/api/admin/categories?all=1");
                  const others = (all.categories ?? []).filter((r: any) => r.id !== c.id).map((r: any) => r.name);
                  const to = prompt(`${c.products} product(s) are in "${c.name}". Move them to which category?\n${others.join(", ")}`);
                  if (!to) throw new Error("Delete cancelled");
                  await api(`/api/admin/categories/${c.id}?moveTo=${encodeURIComponent(to.trim())}`, "DELETE");
                }
                await load();
              }, "Deleted");
            }}>Delete</button>
          </>
        )}
      />

      {data.pages > 1 && (
        <div className="flex items-center gap-4 text-sm">
          <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => load(page - 1)}>Previous</button>
          <span className="text-[var(--ink-soft)]">Page {data.page} of {data.pages}</span>
          <button className="btn btn-outline btn-sm" disabled={page >= data.pages} onClick={() => load(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
