export default function WishlistLoading() {
  return (
    <main className="max-w-6xl mx-auto p-4 space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading wishlist...</span>
      <div className="skeleton h-8 w-36" />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)]">
            <div className="skeleton aspect-[3/4] rounded-none" />
            <div className="p-3 space-y-2">
              <div className="skeleton h-4 w-3/4" />
              <div className="skeleton h-4 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
