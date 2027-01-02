"use client";
import { useEffect, useRef, useState, useTransition } from "react";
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

  const [q, setQ] = useState(initial.q ?? "");
  const [category, setCategory] = useState(initial.category ?? "");
  const [size, setSize] = useState(initial.size ?? "");
  const [color, setColor] = useState(initial.color ?? "");
  const [min, setMin] = useState(initial.min ?? "");
  const [max, setMax] = useState(initial.max ?? "");
  const [sort, setSort] = useState(initial.sort ?? "");
  const [sale, setSale] = useState(Boolean(initial.sale));

  const lastUrlFilters = useRef("");
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialSig = JSON.stringify([
    initial.q ?? "",
    initial.category ?? "",
    initial.size ?? "",
    initial.color ?? "",
    initial.min ?? "",
    initial.max ?? "",
    initial.sort ?? "",
    Boolean(initial.sale),
  ]);

  // Sync local inputs when the URL changes externally (e.g. clicking a header category chip or Back/Forward).
  useEffect(() => {
    if (lastUrlFilters.current === initialSig) return;
    lastUrlFilters.current = initialSig;
    setQ(initial.q ?? "");
    setCategory(initial.category ?? "");
    setSize(initial.size ?? "");
    setColor(initial.color ?? "");
    setMin(initial.min ?? "");
    setMax(initial.max ?? "");
    setSort(initial.sort ?? "");
    setSale(Boolean(initial.sale));
  }, [initialSig, initial]);

  function buildTarget(vals: {
    q: string;
    category: string;
    size: string;
    color: string;
    min: string;
    max: string;
    sort: string;
    sale: boolean;
  }) {
    const params = new URLSearchParams();
    if (vals.q.trim()) params.set("q", vals.q.trim());
    if (vals.category.trim()) params.set("category", vals.category.trim());
    if (vals.size.trim()) params.set("size", vals.size.trim());
    if (vals.color.trim()) params.set("color", vals.color.trim());
    if (vals.min.trim()) params.set("min", vals.min.trim());
    if (vals.max.trim()) params.set("max", vals.max.trim());
    if (vals.sort.trim()) params.set("sort", vals.sort.trim());
    if (vals.sale) params.set("sale", "1");
    const qs = params.toString();
    return qs ? `/products?${qs}` : "/products";
  }

  function navigate(target: string, replace = false) {
    startNavigationFeedback(target);
    startTransition(() => {
      if (replace) router.replace(target);
      else router.push(target);
    });
  }

  // Debounce text search inputs (`q` and `color`) so live typing triggers a single request after 350ms idle.
  useEffect(() => {
    const nextVals = { q, category, size, color, min, max, sort, sale };
    const nextSig = JSON.stringify([
      q.trim(),
      category,
      size,
      color.trim(),
      min,
      max,
      sort,
      sale,
    ]);
    const currentUrlSig = JSON.stringify([
      (initial.q ?? "").trim(),
      initial.category ?? "",
      initial.size ?? "",
      (initial.color ?? "").trim(),
      initial.min ?? "",
      initial.max ?? "",
      initial.sort ?? "",
      Boolean(initial.sale),
    ]);
    if (nextSig === currentUrlSig) return;
    if (q.trim() === (initial.q ?? "").trim() && color.trim() === (initial.color ?? "").trim()) return;

    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      lastUrlFilters.current = JSON.stringify([
        q.trim(),
        category,
        size,
        color.trim(),
        min,
        max,
        sort,
        sale,
      ]);
      navigate(buildTarget(nextVals), true);
    }, 350);

    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, color]);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    if (isPending) return;
    const vals = { q, category, size, color, min, max, sort, sale };
    lastUrlFilters.current = JSON.stringify([q, category, size, color, min, max, sort, sale]);
    navigate(buildTarget(vals), false);
  }

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-2 md:grid-cols-8 gap-2 mb-6 text-sm" aria-busy={isPending}>
      <input
        name="q"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search"
        aria-label="Search"
        className={`${box} col-span-2`}
      />
      <select name="category" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category" className={box}>
        <option value="">All categories</option>
        {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
      </select>
      <select name="size" value={size} onChange={(e) => setSize(e.target.value)} aria-label="Size" className={box}>
        <option value="">Any size</option>
        {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <input
        name="color"
        value={color}
        onChange={(e) => setColor(e.target.value)}
        placeholder="Colour"
        aria-label="Colour"
        className={box}
      />
      <input name="min" type="number" value={min} onChange={(e) => setMin(e.target.value)} placeholder="Min ₹" aria-label="Minimum price" className={box} />
      <input name="max" type="number" value={max} onChange={(e) => setMax(e.target.value)} placeholder="Max ₹" aria-label="Maximum price" className={box} />
      <select name="sort" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort" className={box}>
        <option value="">Newest</option>
        <option value="price_asc">Price: low to high</option>
        <option value="price_desc">Price: high to low</option>
      </select>
      <label className="col-span-2 flex items-center gap-2">
        <input type="checkbox" name="sale" value="1" checked={sale} onChange={(e) => setSale(e.target.checked)} /> On sale only
      </label>
      <button type="submit" disabled={isPending} className="btn btn-dark col-span-2 md:col-span-8">
        {isPending ? "Loading products..." : "Apply filters"}
      </button>
    </form>
  );
}
