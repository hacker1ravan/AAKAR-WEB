"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { api } from "@/lib/fetcher";
import { toast } from "./ToastProvider";

export type CartItem = {
  variantId: string; productId: string; name: string; image: string;
  size: string; color: string; price: number; qty: number; max: number;
};
type Ctx = {
  items: CartItem[]; ready: boolean; validating: boolean; count: number; total: number;
  add: (i: Omit<CartItem, "qty">, qty?: number) => void;
  setQty: (id: string, q: number) => void;
  remove: (id: string) => void;
  clear: () => void;
};

const Cart = createContext<Ctx>(null as unknown as Ctx);
export const useCart = () => useContext(Cart);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [ready, setReady] = useState(false);
  const [validating, setValidating] = useState(false);
  const itemsRef = useRef<CartItem[]>([]);
  itemsRef.current = items;

  useEffect(() => {
    let stored: CartItem[] = [];
    try {
      const parsed = JSON.parse(localStorage.getItem("cart") || "[]");
      if (Array.isArray(parsed)) {
        stored = parsed.filter(
          (i): i is CartItem =>
            !!i &&
            typeof i === "object" &&
            typeof i.variantId === "string" &&
            Number.isFinite(i.qty) &&
            i.qty > 0 &&
            Number.isFinite(i.price) &&
            Number.isFinite(i.max)
        );
      }
    } catch {}
    setItems(stored);
    itemsRef.current = stored;
    setReady(true);
    if (!stored.length) return;

    // Prices and stock are cached in the browser at add-time; refresh them from the server so
    // the cart reflects current price/availability. Charged totals are re-priced at checkout
    // regardless, so this is only to keep what the customer sees accurate.
    let live = true;
    setValidating(true);
    const asked = new Set(stored.map((i) => i.variantId));
    api<{ items: { variantId: string; name: string; image: string; size: string; color: string; price: number; stock: number }[] }>(
      "/api/cart/validate", "POST", { variantIds: stored.map((i) => i.variantId) }
    )
      .then(({ items: fresh }) => {
        if (!live) return;
        const by = new Map(fresh.map((f) => [f.variantId, f]));
        let adjusted = false;
        setItems((cur) =>
          cur
            .map((i) => {
              const f = by.get(i.variantId);
              // A validated item the server did not return is gone or hidden: drop it.
              // An item we never asked about (added after mount) is left untouched.
              if (!f) {
                if (asked.has(i.variantId)) adjusted = true;
                return asked.has(i.variantId) ? null : i;
              }
              if (f.stock < 1) {
                adjusted = true;
                return null;
              }
              const nextQty = Math.min(i.qty, f.stock);
              if (nextQty !== i.qty || f.price !== i.price) adjusted = true;
              return { ...i, name: f.name, image: f.image, price: f.price, max: f.stock, qty: nextQty };
            })
            .filter((i): i is CartItem => i !== null)
        );
        if (adjusted) {
          toast.warn("Cart updated", "Availability or prices changed for items in your bag.", {
            dedupeKey: "cart-reconcile",
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (live) setValidating(false);
      });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (ready) try { localStorage.setItem("cart", JSON.stringify(items)); } catch {}
  }, [items, ready]);

  const add: Ctx["add"] = (i, qty = 1) =>
    setItems((p) =>
      p.some((x) => x.variantId === i.variantId)
        ? p.map((x) => (x.variantId === i.variantId ? { ...x, qty: Math.min(x.qty + qty, i.max) } : x))
        : [...p, { ...i, qty: Math.min(qty, i.max) }]
    );

  const remove = (id: string) => {
    const target = itemsRef.current.find((x) => x.variantId === id);
    setItems((p) => p.filter((x) => x.variantId !== id));
    if (target) {
      const { qty, ...rest } = target;
      toast.info(`Removed ${target.name}`, `${target.color} · ${target.size}`, {
        dedupeKey: `cart-rm-${id}`,
        image: target.image,
        action: {
          label: "Undo",
          onClick: () => {
            add(rest, qty);
            toast.cart({
              dedupeKey: `cart-add-${id}`,
              title: "Restored to cart",
              message: `${target.name} · ${target.color}, ${target.size}`,
              image: target.image,
              action: { label: "View cart →", href: "/cart" },
            });
          },
        },
      });
    }
  };

  const setQty = (id: string, q: number) => {
    if (q < 1) {
      remove(id);
      return;
    }
    const target = itemsRef.current.find((x) => x.variantId === id);
    setItems((p) => p.map((x) => (x.variantId === id ? { ...x, qty: Math.min(q, x.max) } : x)));
    if (target && q >= target.max && target.qty < target.max) {
      toast.info("Maximum stock selected", `Only ${target.max} left in stock for ${target.name}`, {
        dedupeKey: `cart-max-${id}`,
      });
    }
  };

  return (
    <Cart.Provider value={{
      items, ready, validating, add, setQty, remove, clear: () => setItems([]),
      count: items.reduce((n, i) => n + i.qty, 0),
      total: items.reduce((n, i) => n + i.qty * i.price, 0),
    }}>
      {children}
    </Cart.Provider>
  );
}
