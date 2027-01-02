"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

// Adds subtle GPU-only route entrance transition when pathname changes without unmounting children
// or disturbing query-param filter inputs.
export default function PageTransition({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const pathname = usePathname();
  const prevPath = useRef(pathname);
  const elRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (prevPath.current === pathname) return;
    prevPath.current = pathname;
    const el = elRef.current;
    if (!el) return;
    el.classList.remove("page-enter-active");
    // Force single frame reflow cleanly before re-adding enter animation
    void el.offsetWidth;
    el.classList.add("page-enter-active");
  }, [pathname]);

  return (
    <div ref={elRef} className={className}>
      {children}
    </div>
  );
}
