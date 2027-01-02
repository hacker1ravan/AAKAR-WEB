"use client";
import { useState } from "react";
import Link from "next/link";
import { useCart } from "@/components/CartProvider";
import { inr } from "@/lib/format";
import Photo from "@/components/Photo";
import { ButtonLink } from "@/components/ui/Button";

export default function CartPage() {
  const { items, setQty, remove, total, ready, validating } = useCart();
  const [goingCheckout, setGoingCheckout] = useState(false);

  if (!ready)
    return (
      <main className="max-w-2xl mx-auto p-4 space-y-3" aria-busy="true" aria-live="polite">
        <span className="sr-only" role="status">Loading cart...</span>
        <div className="skeleton h-8 w-24" />
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="surface p-3 flex gap-3">
            <div className="skeleton w-20 h-24 rounded-[var(--radius-sm)] shrink-0" />
            <div className="flex-1 space-y-2 py-1">
              <div className="skeleton h-4 w-48" />
              <div className="skeleton h-3 w-24" />
              <div className="skeleton h-4 w-16" />
            </div>
          </div>
        ))}
      </main>
    );

  if (!items.length)
    return (
      <main className="p-6 text-center space-y-3">
        <p className="text-[var(--ink-soft)]">Your cart is empty.</p>
        <ButtonLink href="/products" variant="dark">Continue shopping</ButtonLink>
      </main>
    );

  const qtyBtn = "grid h-10 w-10 place-items-center rounded-[var(--radius-sm)] border border-[var(--line-strong)] text-[var(--ink)] hover:bg-[var(--surface-2)] disabled:opacity-40";

  return (
    <main className="max-w-2xl mx-auto p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Cart</h1>
        {validating && (
          <span className="text-xs text-[var(--ink-soft)]" role="status" aria-live="polite">
            Refreshing latest stock &amp; prices...
          </span>
        )}
      </div>
      {items.map((i) => (
        <div key={i.variantId} className="flex gap-3 surface p-3">
          <Photo src={i.image} alt="" width={160} className="w-20 h-24 object-cover rounded-[var(--radius-sm)]" />
          <div className="flex-1 text-sm">
            <Link href={`/products/${i.productId}`} className="font-medium hover:text-[var(--accent)] transition">{i.name}</Link>
            <p className="text-[var(--ink-soft)]">{i.color} · {i.size}</p>
            <p className="mt-0.5">{inr(i.price)}</p>
            <div className="flex items-center gap-2 mt-2">
              <button
                type="button"
                className={qtyBtn}
                aria-label="Decrease quantity"
                disabled={goingCheckout}
                onClick={() => setQty(i.variantId, i.qty - 1)}
              >
                −
              </button>
              <span className="w-6 text-center tabular-nums">{i.qty}</span>
              <button
                type="button"
                className={qtyBtn}
                aria-label="Increase quantity"
                disabled={goingCheckout || i.qty >= i.max}
                onClick={() => setQty(i.variantId, i.qty + 1)}
              >
                +
              </button>
              <button
                type="button"
                className="btn btn-link btn-sm ml-auto"
                disabled={goingCheckout}
                onClick={() => remove(i.variantId)}
              >
                Remove
              </button>
            </div>
          </div>
        </div>
      ))}
      <div className="flex justify-between font-semibold text-lg pt-2"><span>Total</span><span>{inr(total)}</span></div>
      <p className="text-xs text-[var(--muted)]">Shipping and coupons are applied at checkout.</p>
      {validating ? (
        <button type="button" disabled className="btn btn-dark btn-lg btn-block">
          Updating cart...
        </button>
      ) : (
        <ButtonLink
          href="/checkout"
          variant="dark"
          size="lg"
          block
          aria-disabled={goingCheckout}
          onClick={(e) => {
            if (goingCheckout) {
              e.preventDefault();
              return;
            }
            setGoingCheckout(true);
          }}
        >
          {goingCheckout ? "Opening checkout..." : "Checkout"}
        </ButtonLink>
      )}
    </main>
  );
}
