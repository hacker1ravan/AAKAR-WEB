export default function CheckoutLoading() {
  return (
    <main className="container-x max-w-5xl py-6 space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading checkout...</span>
      <div className="skeleton h-8 w-36" />
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-3">
          <div className="surface p-4 space-y-3">
            <div className="skeleton h-5 w-40" />
            <div className="skeleton h-10 w-full" />
            <div className="skeleton h-10 w-full" />
            <div className="skeleton h-20 w-full" />
          </div>
        </div>
        <div className="lg:col-span-5 space-y-3">
          <div className="surface p-4 space-y-2">
            <div className="skeleton h-4 w-full" />
            <div className="skeleton h-4 w-4/5" />
            <div className="skeleton h-6 w-32 mt-2" />
          </div>
          <div className="skeleton h-12 w-full" />
        </div>
      </div>
    </main>
  );
}
