export default function AccountLoading() {
  return (
    <main className="max-w-xl mx-auto p-4 space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading account...</span>
      <div className="skeleton h-8 w-40" />
      <div className="surface p-4 space-y-3">
        <div className="skeleton h-5 w-32" />
        <div className="skeleton h-10 w-full" />
        <div className="skeleton h-10 w-full" />
      </div>
      <div className="surface p-4 space-y-3">
        <div className="skeleton h-5 w-36" />
        <div className="skeleton h-20 w-full" />
      </div>
    </main>
  );
}
