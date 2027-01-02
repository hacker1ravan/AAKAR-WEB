"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/fetcher";
import { inr } from "@/lib/format";
import { DataTable } from "@/components/admin/DataTable";
import { AdminPageSkeleton } from "@/components/ui/Skeleton";
import { cld } from "@/lib/img";

function Restock({ v, t, onSaved }: { v: any; t: number; onSaved: () => void }) {
  const [val, setVal] = useState(String(v.stock));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const changed = (Math.max(0, Math.floor(Number(val))) || 0) !== v.stock;
  const tone =
    v.stock === 0 ? "border-[var(--danger)] bg-[color-mix(in_oklab,var(--danger)_8%,var(--surface))]" : v.stock <= t ? "border-[var(--warn)] bg-[color-mix(in_oklab,var(--warn)_10%,var(--surface))]" : "";

  return (
    <div className={`flex items-center gap-2 border rounded p-1 text-xs ${tone}`}>
      <span className="w-28 truncate">{v.color} · {v.size}</span>
      <input type="number" min={0} className="input w-16 !py-1 text-xs" aria-label="Stock" value={val}
        onChange={(e) => setVal(e.target.value)} />
      {v.stock === 0 && <b className="text-[var(--danger)]">Out</b>}
      {changed && (
        <button className="btn btn-dark btn-sm" disabled={busy}
          onClick={async () => {
            setBusy(true); setErr("");
            try {
              await api(`/api/admin/variants/${v.id}`, "PUT", { stock: Math.max(0, Math.floor(Number(val))) || 0 });
              onSaved();
            } catch (e: any) { setErr(e.message); }
            setBusy(false);
          }}>
          {busy ? "..." : "Save"}
        </button>
      )}
      {err && <span className="text-[var(--danger)]">{err}</span>}
    </div>
  );
}

export default function LowStock() {
  const [data, setData] = useState<{
    threshold: number;
    products: any[];
    total: number;
    page: number;
    pages: number;
    totalAll: number;
    categories: { name: string; products: number; out: number }[];
  } | null>(null);
  const [cat, setCat] = useState("");
  const [onlyOut, setOnlyOut] = useState(false);
  const [page, setPage] = useState(1);

  const load = (p = page, c = cat, o = onlyOut) => {
    const params = new URLSearchParams({ page: String(p) });
    if (c) params.set("category", c);
    if (o) params.set("onlyOut", "1");
    return api(`/api/admin/low-stock?${params}`).then((d) => {
      setData(d);
      setPage(d.page);
    });
  };
  useEffect(() => { load(1, "", false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <AdminPageSkeleton rows={5} />;
  const { threshold: t, products, categories, totalAll } = data;

  return (
    <div className="p-4 space-y-4 max-w-5xl mx-auto">
      <div>
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Low stock</h1>
        <p className="text-sm">
          Showing products with a size or colour at {t} or less.{" "}
          <Link href="/admin/settings" className="underline">Change this number</Link>
        </p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        <button className="chip" data-active={!cat} onClick={() => { setCat(""); load(1, "", onlyOut); }}>All ({totalAll})</button>
        {categories.map((c) => (
          <button key={c.name} className="chip" data-active={cat === c.name} onClick={() => { setCat(c.name); load(1, c.name, onlyOut); }}>
            {c.name} ({c.products}){c.out > 0 && <span className="text-[var(--danger)]"> · {c.out} out</span>}
          </button>
        ))}
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={onlyOut} onChange={(e) => { setOnlyOut(e.target.checked); load(1, cat, e.target.checked); }} />
        Show only products that are out of stock in some size
      </label>

      <DataTable
        rows={products}
        cols={[
          { header: "", render: (p) => p.image && <img src={cld(p.image, 96)} alt="" loading="lazy" decoding="async" className="h-14 w-11 object-cover rounded" /> },
          {
            header: "Product",
            render: (p) => (
              <div>
                <p className="font-medium">{p.name}</p>
                <p className="text-xs">{p.category} · {inr(p.price)}</p>
                <p className="text-xs">
                  Total left: <b>{p.totalStock}</b>
                  {p.outCount > 0 && <span className="text-[var(--danger)]"> · {p.outCount} out</span>}
                  {p.lowCount > 0 && <span className="text-[var(--warn)]"> · {p.lowCount} low</span>}
                </p>
              </div>
            ),
          },
          {
            header: "Stock by size and colour (edit and save to restock)",
            render: (p) => (
              <div className="grid gap-1">
                {p.variants.map((v: any) => <Restock key={v.id} v={v} t={t} onSaved={() => load(page, cat, onlyOut)} />)}
              </div>
            ),
          },
        ]}
        actions={(p) => <Link href={`/admin/products/${p.id}`} className="btn btn-link btn-sm">Edit product</Link>}
      />
      {!products.length && <p className="text-center text-sm">Nothing is low on stock. 🎉</p>}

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
