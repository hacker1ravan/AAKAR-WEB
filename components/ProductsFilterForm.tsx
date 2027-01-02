"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { startNavigationFeedback } from "./NavigationFeedback";

type Props = {
  initial: Record<string, string | undefined>;
  categories: { id: string; name: string }[];
  sizes: readonly string[];
};

const box = "input";

export default function ProductsFilterForm({ initial, categories, sizes }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [key, value] of fd.entries()) {
      const s = String(value).trim();
      if (s) params.set(key, s);
    }
    const qs = params.toString();
    const target = qs ? `/products?${qs}` : "/products";
    startNavigationFeedback(target);
    startTransition(() => {
      router.push(target);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-2 md:grid-cols-8 gap-2 mb-6 text-sm" aria-busy={isPending}>
      <input name="q" defaultValue={initial.q ?? ""} placeholder="Search" aria-label="Search" className={`${box} col-span-2`} />
      <select name="category" defaultValue={initial.category ?? ""} aria-label="Category" className={box}>
        <option value="">All categories</option>
        {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
      </select>
      <select name="size" defaultValue={initial.size ?? ""} aria-label="Size" className={box}>
        <option value="">Any size</option>
        {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <input name="color" defaultValue={initial.color ?? ""} placeholder="Colour" aria-label="Colour" className={box} />
      <input name="min" type="number" defaultValue={initial.min ?? ""} placeholder="Min ₹" aria-label="Minimum price" className={box} />
      <input name="max" type="number" defaultValue={initial.max ?? ""} placeholder="Max ₹" aria-label="Maximum price" className={box} />
      <select name="sort" defaultValue={initial.sort ?? ""} aria-label="Sort" className={box}>
        <option value="">Newest</option>
        <option value="price_asc">Price: low to high</option>
        <option value="price_desc">Price: high to low</option>
      </select>
      <label className="col-span-2 flex items-center gap-2">
        <input type="checkbox" name="sale" value="1" defaultChecked={!!initial.sale} /> On sale only
      </label>
      <button type="submit" disabled={isPending} className="btn btn-dark col-span-2 md:col-span-8">
        {isPending ? "Loading products..." : "Apply filters"}
      </button>
    </form>
  );
}
