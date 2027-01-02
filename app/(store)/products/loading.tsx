export default function ProductsLoading() {
  return (
    <main className="max-w-6xl mx-auto p-4 space-y-6" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading products...</span>
      <div className="grid grid-cols-2 md:grid-cols-8 gap-2">
        <div className="skeleton h-10 col-span-2" />
        <div className="skeleton h-10" />
        <div className="skeleton h-10" />
        <div className="skeleton h-10" />
        <div className="skeleton h-10" />
        <div className="skeleton h-10" />
        <div className="skeleton h-10" />
        <div className="skeleton h-10 col-span-2 md:col-span-8" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)]">
            <div className="skeleton aspect-[3/4] rounded-none" />
            <div className="p-3 space-y-2">
              <div className="skeleton h-3 w-16" />
              <div className="skeleton h-4 w-4/5" />
              <div className="skeleton h-4 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
