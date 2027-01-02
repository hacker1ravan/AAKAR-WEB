export default function StoreLoading() {
  return (
    <main className="container-x py-8 space-y-10" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading page...</span>
      <div className="skeleton h-56 md:h-80 w-full rounded-[var(--radius-lg)]" />
      <div className="space-y-4">
        <div className="skeleton h-7 w-48" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton aspect-square rounded-[var(--radius-lg)]" />
          ))}
        </div>
      </div>
      <div className="space-y-4">
        <div className="skeleton h-7 w-40" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-2.5">
              <div className="skeleton aspect-[3/4] rounded-[var(--radius-lg)]" />
              <div className="skeleton h-4 w-3/4" />
              <div className="skeleton h-4 w-1/3" />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
