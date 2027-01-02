"use client";
import { useRef, useState } from "react";
import { FormMessage } from "@/components/ui/fields";
import Script from "next/script";
import { useRouter } from "next/navigation";
import { api, newIdempotencyKey } from "@/lib/fetcher";
import { useAction } from "@/lib/hooks";
import { toast } from "./ToastProvider";

declare global { interface Window { Razorpay: any } }

// "Pay now" for an unpaid online order, and "Cancel order" while it can still be cancelled.
export default function OrderActions({
  orderId, accessToken, canPay, amountLabel,
}: { orderId: string; accessToken?: string; canPay: boolean; amountLabel: string }) {
  const router = useRouter();
  const { run, loading, msg, status } = useAction();
  const [active, setActive] = useState<"" | "razorpay" | "phonepe" | "cancel">("");
  const cancelKeyRef = useRef<string>("");

  const pay = () => {
    setActive("razorpay");
    run(async () => {
      if (!window.Razorpay) throw new Error("Payment window is still loading. Try again in a moment.");
      const rp = await api(
        "/api/payment/create-order",
        "POST",
        { orderId, accessToken },
        { idempotencyKey: `rp-init-${orderId}`, timeoutMs: 12_000 }
      );
      await new Promise<void>((resolve, reject) => {
        const checkout = new window.Razorpay({
          key: rp.keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
          amount: rp.amount,
          currency: "INR",
          order_id: rp.razorpayOrderId,
          name: rp.storeName,
          prefill: { email: rp.email },
          handler: async (res: any) => {
            try {
              await api("/api/payment/verify", "POST", res, {
                idempotencyKey: `rp-verify-${res.razorpay_payment_id || orderId}`,
                timeoutMs: 12_000,
              });
              router.refresh();
              resolve();
            } catch (err) { reject(err); }
          },
          modal: { ondismiss: () => reject(new Error("Payment cancelled. You can try again.")) },
        });
        checkout.on("payment.failed", () => {
          // Razorpay keeps the modal open for retries; only reject when dismissed.
        });
        checkout.open();
      });
    }, "Payment verified! Order confirmed.");
  };

  const payPhonePe = () => {
    setActive("phonepe");
    run(async () => {
      const pp = await api(
        "/api/payment/phonepe/create",
        "POST",
        { orderId, accessToken },
        { idempotencyKey: `pp-init-${orderId}`, timeoutMs: 12_000 }
      );
      if (typeof pp.redirectUrl !== "string" || !/^https:\/\//i.test(pp.redirectUrl))
        throw new Error("Received an invalid payment link from PhonePe.");
      toast.info("Redirecting to PhonePe", "Complete payment securely on PhonePe...", { dedupeKey: "phonepe-redir" });
      window.location.href = pp.redirectUrl;
      await new Promise(() => {});
    }, "");
  };

  const cancel = () => {
    if (!confirm("Cancel this order?")) return;
    if (!cancelKeyRef.current) cancelKeyRef.current = newIdempotencyKey();
    setActive("cancel");
    run(async () => {
      await api(
        `/api/orders/${orderId}/cancel`,
        "POST",
        { accessToken },
        { idempotencyKey: cancelKeyRef.current, timeoutMs: 12_000 }
      );
      router.refresh();
    }, "Order cancelled");
  };

  return (
    <div className="surface p-4 space-y-3 text-sm">
      {canPay && <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />}
      {canPay && (
        <p className="text-[var(--ink-soft)]">Payment is not complete yet. We hold your items for a short while, then release them.</p>
      )}
      <div className="flex gap-3 flex-wrap">
        {canPay && (
          <>
            <button disabled={loading} onClick={pay} className="btn btn-dark disabled:opacity-50">
              {loading && active === "razorpay" ? "Please wait..." : `Pay now (Razorpay) ${amountLabel}`}
            </button>
            <button disabled={loading} onClick={payPhonePe} className="btn btn-outline disabled:opacity-50">
              {loading && active === "phonepe" ? "Opening PhonePe..." : "Pay with PhonePe"}
            </button>
          </>
        )}
        <button disabled={loading} onClick={cancel} className="btn btn-outline">
          {loading && active === "cancel" ? "Cancelling..." : "Cancel order"}
        </button>
      </div>
      <FormMessage msg={msg} status={status} />
    </div>
  );
}
