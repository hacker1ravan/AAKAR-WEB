"use client";
import { useState } from "react";
import Link from "next/link";
import { useCart } from "@/components/CartProvider";
import { inr } from "@/lib/format";
import Photo from "@/components/Photo";
import { ButtonLink } from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";

export default function CartPage() {
  const { items, setQty, remove, total, count, ready, validating } = useCart();
  const [goingCheckout, setGoingCheckout] = useState(false);

  if (!ready)
    return (
      <main className="container-x max-w-4xl py-6 space-y-4" aria-busy="true" aria-live="polite">
        <span className="sr-only" role="status">Loading cart...</span>
        <div className="skeleton h-8 w-28" />
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8 space-y-3">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="surface p-3 flex gap-3">
                <div className="skeleton w-20 h-24 rounded-[var(--radius-sm)] shrink-0" />
                <div className="flex-1 space-y-2 py-1">
                  <div className="skeleton h-4 w-48" />
                  <div className="skeleton h-3 w-28" />
                  <div className="skeleton h-4 w-20" />
                </div>
              </div>
            ))}
          </div>
          <div className="lg:col-span-4 surface p-4 space-y-3 h-40">
            <div className="skeleton h-5 w-32" />
            <div className="skeleton h-4 w-full" />
            <div className="skeleton h-11 w-full" />
          </div>
        </div>
      </main>
    );

  if (!items.length)
    return (
      <main className="container-x max-w-xl py-10">
        <EmptyState
          icon="bag"
          title="Your cart is empty"
          description="Explore our latest pieces and add your favourite styles to the bag."
          actionLabel="Continue shopping"
          actionHref="/products"
        />
      </main>
    );

  const qtyBtn = "grid h-10 w-10 place-items-center rounded-[var(--radius-sm)] border border-[var(--line-strong)] text-[var(--ink)] hover:bg-[var(--surface-2)] disabled:opacity-40";

  return (
    <main className="container-x max-w-4xl py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Cart ({count})</h1>
        {validating && (
          <span className="text-xs text-[var(--ink-soft)]" role="status" aria-live="polite">
            Refreshing latest stock &amp; prices...
          </span>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 space-y-3 min-w-0">
          {items.map((i) => (
            <div key={i.variantId} className="flex gap-3 sm:gap-4 surface p-3.5">
              <Photo src={i.image} alt="" width={160} height={213} className="w-20 h-24 sm:w-24 sm:h-28 object-cover rounded-[var(--radius-sm)] shrink-0" />
              <div className="flex-1 text-sm min-w-0">
                <Link href={`/products/${i.productId}`} className="font-medium hover:text-[var(--accent)] transition line-clamp-1">{i.name}</Link>
                <p className="text-[var(--ink-soft)]">{i.color} · {i.size}</p>
                <p className="mt-0.5 font-medium tabular-nums">{inr(i.price)}</p>
                <div className="flex items-center gap-2 mt-2.5">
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
        </div>

        <aside className="lg:col-span-4 surface p-4 space-y-3 lg:sticky lg:top-24">
          <h2 className="font-serif text-lg font-semibold">Order summary</h2>
          <div className="flex justify-between font-semibold text-lg pt-1 border-t border-[var(--line)]">
            <span>Total</span>
            <span className="tabular-nums">{inr(total)}</span>
          </div>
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
        </aside>
      </div>
    </main>
  );
}
