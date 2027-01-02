export default function ProductDetailLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading product details...</span>
      <div className="container-x pt-6">
        <div className="skeleton h-4 w-52" />
      </div>
      <main className="container-x grid gap-8 pb-8 pt-6 md:grid-cols-2 md:gap-12">
        <div className="skeleton aspect-[3/4] w-full rounded-[var(--radius-lg)]" />
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="skeleton h-3 w-24" />
            <div className="skeleton h-9 w-3/4" />
            <div className="skeleton h-6 w-32" />
          </div>
          <div className="space-y-2 pt-2">
            <div className="skeleton h-4 w-20" />
            <div className="flex gap-2">
              <div className="skeleton h-9 w-16 rounded-full" />
              <div className="skeleton h-9 w-16 rounded-full" />
            </div>
          </div>
          <div className="space-y-2">
            <div className="skeleton h-4 w-16" />
            <div className="flex gap-2">
              <div className="skeleton h-9 w-12 rounded-full" />
              <div className="skeleton h-9 w-12 rounded-full" />
              <div className="skeleton h-9 w-12 rounded-full" />
            </div>
          </div>
          <div className="skeleton h-12 w-full" />
          <div className="space-y-2 pt-2">
            <div className="skeleton h-4 w-full" />
            <div className="skeleton h-4 w-5/6" />
            <div className="skeleton h-4 w-2/3" />
          </div>
        </div>
      </main>
    </div>
  );
}
