"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCart } from "@/components/CartProvider";
import { api } from "@/lib/fetcher";

function Return() {
  const router = useRouter();
  const params = useSearchParams();
  const { status } = useSession();
  const { clear } = useCart();
  const [state, setState] = useState<"checking" | "paid" | "pending" | "error">("checking");
  const done = useRef(false);

  const orderId = params.get("order") ?? "";
  const token = params.get("token") ?? "";

  useEffect(() => {
    if (done.current || !orderId || status === "loading") return;
    done.current = true;
    api("/api/payment/phonepe/status", "POST", { orderId, accessToken: token })
      .then((r) => {
        if (r.paid) {
          clear();
          setState("paid");
          const dest = status === "authenticated" ? `/orders/${orderId}` : `/track/${token}`;
          setTimeout(() => router.replace(dest), 900);
        } else {
          setState("pending");
        }
      })
      .catch(() => setState("error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, status]);

  return (
    <main className="max-w-md mx-auto p-6 text-center space-y-4" role="status" aria-live="polite">
      {state === "checking" && <p>Confirming your payment…</p>}
      {state === "paid" && (
        <>
          <h1 className="font-serif text-2xl font-semibold text-[var(--ok)]">Payment received</h1>
          <p className="text-[var(--ink-soft)]">Taking you to your order…</p>
        </>
      )}
      {state === "pending" && (
        <>
          <h1 className="font-serif text-2xl font-semibold">Payment not completed</h1>
          <p className="text-[var(--ink-soft)]">
            We haven&apos;t received your payment yet. If money was deducted it will reflect shortly —
            check your order status or try again.
          </p>
          <Link href="/checkout" className="btn btn-primary">Back to checkout</Link>
        </>
      )}
      {state === "error" && (
        <>
          <h1 className="font-serif text-2xl font-semibold text-[var(--danger)]">Something went wrong</h1>
          <p className="text-[var(--ink-soft)]">
            We couldn&apos;t confirm your payment right now. Please check your orders in a moment.
          </p>
          <Link href="/orders" className="btn btn-primary">View my orders</Link>
        </>
      )}
    </main>
  );
}

export default function PhonePeReturnPage() {
  return (
    <Suspense fallback={<main className="p-6 text-center" role="status" aria-live="polite">Confirming your payment…</main>}>
      <Return />
    </Suspense>
  );
}
