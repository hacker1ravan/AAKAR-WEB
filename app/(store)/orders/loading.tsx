export default function OrdersLoading() {
  return (
    <main className="max-w-xl mx-auto p-4 space-y-3" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading orders...</span>
      <div className="skeleton h-8 w-40" />
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="surface p-4 space-y-2">
          <div className="flex justify-between">
            <div className="skeleton h-4 w-24" />
            <div className="skeleton h-4 w-20" />
          </div>
          <div className="skeleton h-4 w-40" />
        </div>
      ))}
    </main>
  );
}
