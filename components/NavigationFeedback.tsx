"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const NAV_START_EVENT = "aakar:nav-start";

/** Allows programmatic router.push callers to show the top progress indicator immediately. */
export function startNavigationFeedback(targetUrl?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(NAV_START_EVENT, { detail: targetUrl ?? "" }));
}

function NavigationFeedbackInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentKey = `${pathname}${searchParams?.toString() ? `?${searchParams.toString()}` : ""}`;

  const [navigating, setNavigating] = useState(false);
  const currentKeyRef = useRef(currentKey);
  const pendingUrlRef = useRef<string | null>(null);
  const activeAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const timerRef = useRef<number | null>(null);

  currentKeyRef.current = currentKey;

  const clearPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (activeAnchorRef.current) {
      activeAnchorRef.current.removeAttribute("data-navigating");
      activeAnchorRef.current = null;
    }
    pendingUrlRef.current = null;
    setNavigating(false);
  }, []);

  const beginNavigation = useCallback(
    (targetKey: string, anchor?: HTMLAnchorElement | null) => {
      if (activeAnchorRef.current && activeAnchorRef.current !== anchor) {
        activeAnchorRef.current.removeAttribute("data-navigating");
      }
      if (anchor) {
        anchor.setAttribute("data-navigating", "true");
        activeAnchorRef.current = anchor;
      }
      pendingUrlRef.current = targetKey;
      setNavigating(true);

      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      // Safety reset in case navigation aborts or targets a file download/redirect outside App Router.
      timerRef.current = window.setTimeout(clearPending, 10000);
    },
    [clearPending]
  );

  // Clear indicator whenever the resolved URL changes.
  useEffect(() => {
    clearPending();
  }, [currentKey, clearPending]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname.startsWith("/api/") || url.pathname.endsWith("/pdf")) return;

      const nextKey = `${url.pathname}${url.search}`;

      // Block repeat clicks while already navigating to this exact destination.
      if (pendingUrlRef.current && nextKey === pendingUrlRef.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Same-URL clicks won't change pathname/search in Next Router, so don't start an infinite spinner.
      if (nextKey === currentKeyRef.current) return;

      beginNavigation(nextKey, anchor);
    };

    const onProgrammaticStart = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail || "";
      if (detail && detail === currentKeyRef.current) return;
      beginNavigation(detail || "__programmatic__");
    };

    document.addEventListener("click", onDocClick, true);
    window.addEventListener(NAV_START_EVENT, onProgrammaticStart);
    window.addEventListener("popstate", clearPending);

    return () => {
      document.removeEventListener("click", onDocClick, true);
      window.removeEventListener(NAV_START_EVENT, onProgrammaticStart);
      window.removeEventListener("popstate", clearPending);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [beginNavigation, clearPending]);

  if (!navigating) return null;

  return (
    <>
      <div className="nav-progress-track" aria-hidden="true">
        <div className="nav-progress-bar" />
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        Loading page...
      </span>
    </>
  );
}

export default function NavigationFeedback() {
  return (
    <Suspense fallback={null}>
      <NavigationFeedbackInner />
    </Suspense>
  );
}
