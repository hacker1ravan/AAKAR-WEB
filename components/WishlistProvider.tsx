"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { api } from "@/lib/fetcher";
import { startNavigationFeedback } from "./NavigationFeedback";
import { toast } from "./ToastProvider";

type Ctx = {
  has: (id: string) => boolean;
  isPending: (id: string) => boolean;
  toggle: (id: string, name?: string) => Promise<void>;
};
const W = createContext<Ctx>(null as unknown as Ctx);
export const useWishlist = () => useContext(W);

export function WishlistProvider({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  const router = useRouter();
  const [ids, setIds] = useState<Set<string>>(new Set());
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const pendingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (status === "authenticated")
      api("/api/wishlist").then((r: string[]) => setIds(new Set(r))).catch(() => {});
    else if (status === "unauthenticated") setIds(new Set());
  }, [status]);

  const toggle = async (id: string, name?: string) => {
    if (pendingRef.current.has(id)) return;
    if (status !== "authenticated") {
      pendingRef.current.add(id);
      setPendingIds(new Set(pendingRef.current));
      toast.info("Sign in to save items", "Redirecting you to login...", { dedupeKey: "wishlist-auth" });
      startNavigationFeedback("/login");
      router.push("/login");
      window.setTimeout(() => {
        pendingRef.current.delete(id);
        setPendingIds(new Set(pendingRef.current));
      }, 2500);
      return;
    }

    const wasSaved = ids.has(id);
    pendingRef.current.add(id);
    setPendingIds(new Set(pendingRef.current));

    // Optimistic UI: reflect saved state immediately while request persists in background.
    setIds((prev) => {
      const n = new Set(prev);
      if (wasSaved) n.delete(id);
      else n.add(id);
      return n;
    });

    toast.success(wasSaved ? "Removed from wishlist" : "Saved to wishlist", name, {
      dedupeKey: `wish-${id}`,
      action: wasSaved
        ? { label: "Undo", onClick: () => void toggle(id, name) }
        : { label: "View wishlist →", href: "/wishlist" },
    });

    try {
      const r = await api<{ saved: boolean }>("/api/wishlist", "POST", { productId: id });
      setIds((prev) => {
        const n = new Set(prev);
        if (r.saved) n.add(id);
        else n.delete(id);
        return n;
      });
    } catch {
      // Roll back optimistic state cleanly on network/server failure.
      setIds((prev) => {
        const n = new Set(prev);
        if (wasSaved) n.add(id);
        else n.delete(id);
        return n;
      });
      toast.error("Could not update wishlist", "Reverted change — please try again.", {
        dedupeKey: `wish-${id}`,
      });
    } finally {
      pendingRef.current.delete(id);
      setPendingIds(new Set(pendingRef.current));
    }
  };

  return (
    <W.Provider
      value={{
        has: (id) => ids.has(id),
        isPending: (id) => pendingIds.has(id),
        toggle,
      }}
    >
      {children}
    </W.Provider>
  );
}
