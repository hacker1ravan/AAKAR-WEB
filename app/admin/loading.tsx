export default function Loading() {
  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading admin view...</span>
      <div className="space-y-2">
        <div className="skeleton h-3 w-20" />
        <div className="skeleton h-8 w-48" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="stat-card space-y-2">
            <div className="skeleton h-3 w-20" />
            <div className="skeleton h-7 w-24" />
          </div>
        ))}
      </div>
      <div className="surface p-5 space-y-3">
        <div className="skeleton h-5 w-40" />
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="skeleton h-10 w-full" />
        ))}
      </div>
    </div>
  );
}
