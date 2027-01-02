"use client";
import { useWishlist } from "./WishlistProvider";

export default function HeartButton({ id, name }: { id: string; name?: string }) {
  const { has, isPending, toggle } = useWishlist();
  const on = has(id);
  const busy = isPending(id);
  return (
    <button
      type="button"
      disabled={busy}
      aria-busy={busy}
      aria-label={busy ? "Updating wishlist..." : on ? "Remove from wishlist" : "Add to wishlist"}
      aria-pressed={on}
      onClick={() => toggle(id, name)}
      className={`grid place-items-center w-11 h-11 rounded-full bg-white/90 backdrop-blur border border-black/5
        shadow-sm transition hover:scale-110 active:scale-95 disabled:opacity-60 disabled:cursor-wait disabled:hover:scale-100
        ${on ? "text-[var(--accent)]" : "text-[var(--ink-soft)] hover:text-[var(--accent)]"}`}
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill={on ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={busy ? "animate-pulse" : undefined}
      >
        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
      </svg>
    </button>
  );
}
