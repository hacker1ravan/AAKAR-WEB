export default function OrderDetailLoading() {
  return (
    <main className="container-x max-w-3xl py-6 space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading order details...</span>
      <div className="skeleton h-8 w-44" />
      <div className="skeleton h-4 w-56" />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="surface p-4 space-y-3">
          <div className="skeleton h-5 w-28" />
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-14 w-full" />
        </div>
        <div className="surface p-4 space-y-3">
          <div className="skeleton h-5 w-28" />
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-3/4" />
          <div className="skeleton h-4 w-2/3" />
        </div>
      </div>
    </main>
  );
}
