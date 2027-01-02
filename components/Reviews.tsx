import Link from "next/link";
import ReviewForm from "./ReviewForm";
import { fmtDate } from "@/lib/format";
import EmptyState from "./ui/EmptyState";

type R = { id: string; userName: string; rating: number; comment: string; createdAt: Date | string };
const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);

export default function Reviews({
  productId, reviews, canReview, loggedIn, mine,
}: {
  productId: string; reviews: R[]; canReview: boolean; loggedIn: boolean;
  mine: { rating: number; comment: string; status: string } | null;
}) {
  const avg = reviews.length ? reviews.reduce((n, r) => n + r.rating, 0) / reviews.length : 0;
  return (
    <section className="container-x max-w-5xl py-6 space-y-4">
      <h2 className="font-serif text-2xl font-semibold tracking-tight">
        Reviews {reviews.length > 0 && (
          <span className="text-base font-sans font-normal text-[var(--ink-soft)] tabular-nums">
            · <span aria-hidden="true" className="text-[var(--accent)]">★</span> {avg.toFixed(1)} ({reviews.length})
          </span>
        )}
      </h2>
      <div className="grid gap-3 md:grid-cols-2">
        {reviews.map((r) => (
          <div key={r.id} className="surface p-4 text-sm space-y-1.5">
            <p className="text-[var(--star)]" aria-label={`Rated ${r.rating} out of 5`}>
              <span aria-hidden="true">{stars(r.rating)}</span>
            </p>
            <p className="whitespace-pre-line break-words">{r.comment}</p>
            <p className="text-xs text-[var(--ink-soft)]">{r.userName} · {fmtDate(r.createdAt)}</p>
          </div>
        ))}
      </div>
      {!reviews.length && (
        <EmptyState
          compact
          icon="star"
          title="No reviews yet"
          description="Verified customers who receive this product can leave the first review."
        />
      )}
      {canReview && <ReviewForm productId={productId} mine={mine} />}
      {!loggedIn && (
        <p className="text-sm text-[var(--ink-soft)]">
          <Link href="/login" className="link-underline">Log in</Link> to review products you bought.
        </p>
      )}
    </section>
  );
}
