export default function TrackOrderLoading() {
  return (
    <main className="container-x max-w-3xl py-6 space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only" role="status">Loading tracking status...</span>
      <div className="skeleton h-8 w-48" />
      <div className="surface p-4 space-y-3">
        <div className="skeleton h-5 w-36" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-2/3" />
      </div>
    </main>
  );
}
