"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useCart } from "./CartProvider";
import Button from "./ui/Button";
import { toast } from "./ToastProvider";

type V = { id: string; size: string; color: string; stock: number };
type Props = { product: { id: string; name: string; price: number; image: string; variants: V[] } };

export default function AddToCart({ product }: Props) {
  const { add, items } = useCart();
  const colors = [...new Set(product.variants.map((v) => v.color))];
  const [color, setColor] = useState(colors[0] ?? "");
  const [size, setSize] = useState("");
  const [added, setAdded] = useState(false);
  const [cooling, setCooling] = useState(false);
  const lockRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const options = product.variants.filter((v) => v.color === color);
  const variant = options.find((v) => v.size === size);
  const inCartQty = variant ? items.find((i) => i.variantId === variant.id)?.qty ?? 0 : 0;
  const maxed = !!variant && inCartQty >= variant.stock;

  function handleAdd() {
    if (!variant || lockRef.current || maxed) return;
    lockRef.current = true;
    setCooling(true);
    const nextQty = Math.min(inCartQty + 1, variant.stock);
    add({
      variantId: variant.id, productId: product.id, name: product.name, image: product.image,
      size: variant.size, color: variant.color, price: product.price, max: variant.stock,
    });
    toast.cart({
      dedupeKey: `cart-add-${variant.id}`,
      title: nextQty >= variant.stock && variant.stock <= 3 ? "Added to cart (last available)" : "Added to cart",
      message: `${product.name} · ${variant.color}, ${variant.size} (${nextQty} in bag)`,
      image: product.image,
      action: { label: "View cart →", href: "/cart" },
    });
    setAdded(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      lockRef.current = false;
      setCooling(false);
    }, 650);
  }

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Colour">
        <p className="text-sm mb-1.5 text-[var(--ink-soft)]">Colour: <span className="font-medium text-[var(--ink)]">{color}</span></p>
        <div className="flex gap-2 flex-wrap">
          {colors.map((c) => (
            <button key={c} type="button" className="chip" data-active={c === color} aria-pressed={c === color}
              onClick={() => { setColor(c); setSize(""); setAdded(false); }}>{c}</button>
          ))}
        </div>
      </div>
      <div role="group" aria-label="Size">
        <p className="text-sm mb-1.5 text-[var(--ink-soft)]">Size</p>
        <div className="flex gap-2 flex-wrap">
          {options.map((v) => (
            <button key={v.id} type="button" disabled={v.stock < 1} data-active={v.size === size} aria-pressed={v.size === size}
              className={`chip ${v.stock < 1 ? "opacity-40 line-through cursor-not-allowed" : ""}`}
              onClick={() => { setSize(v.size); setAdded(false); }}>{v.size}</button>
          ))}
        </div>
        <p className="mt-1.5 min-h-4 text-xs font-medium text-[var(--danger)]" role="status" aria-live="polite">
          {variant && variant.stock <= 5 ? `Only ${variant.stock} left` : ""}
        </p>
      </div>
      <Button
        variant="dark"
        size="lg"
        block
        disabled={!variant || cooling || maxed}
        aria-busy={cooling}
        onClick={handleAdd}
      >
        {!variant
          ? "Select a size"
          : cooling
          ? "Added to cart ✓"
          : maxed
          ? `Maximum available in cart (${variant.stock})`
          : "Add to cart"}
      </Button>
      <p className="min-h-5 text-sm" role="status" aria-live="polite">
        {added && (
          <>
            Added!{" "}
            <Link href="/cart" className="link-underline font-medium">
              View cart{inCartQty > 0 ? ` (${inCartQty})` : ""} →
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
