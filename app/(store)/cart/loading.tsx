export default function CartLoading() {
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
}
