export default function ContentPageLoading() {
  return (
    <main className="container-x max-w-3xl py-8 space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading page...</span>
      <div className="skeleton h-9 w-56" />
      <div className="space-y-2.5 pt-2">
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-11/12" />
        <div className="skeleton h-4 w-4/5" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-2/3" />
      </div>
    </main>
  );
}
