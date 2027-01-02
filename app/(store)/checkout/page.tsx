"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Script from "next/script";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCart } from "@/components/CartProvider";
import StateSelect from "@/components/StateSelect";
import { api, newIdempotencyKey } from "@/lib/fetcher";
import { inr } from "@/lib/format";
import { useForm, useAction } from "@/lib/hooks";
import EmptyState from "@/components/ui/EmptyState";
import { FormMessage, Section, TextField, CheckField, SubmitButton } from "@/components/ui/fields";
import { startNavigationFeedback } from "@/components/NavigationFeedback";
import TurnstileWidget, { captchaConfigured } from "@/components/TurnstileWidget";
import { toast } from "@/components/ToastProvider";

declare global { interface Window { Razorpay: any } }

type Saved = { id: string; label: string; name: string; phone: string; pincode: string; state: string; address: string; isDefault: boolean };
type PendingOrderRef = { sig: string; id: string; token: string; idemKey: string };

export default function Checkout() {
  const router = useRouter();
  const { status } = useSession();
  const loggedIn = status === "authenticated";
  const { items, total, clear, ready } = useCart();
  const pending = useRef<PendingOrderRef | null>(null);
  const { values: v, setValues, field } = useForm({
    guestEmail: "", shippingName: "", shippingPhone: "", shippingPincode: "", shippingState: "", shippingAddress: "",
  });
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const { run, loading, msg, status: actionStatus } = useAction();

  const [saved, setSaved] = useState<Saved[]>([]);
  const [saveAddress, setSaveAddress] = useState(true);
  const filled = useRef(false);

  const [codeInput, setCodeInput] = useState("");
  const [coupon, setCoupon] = useState("");
  const [couponMsg, setCouponMsg] = useState("");
  const [couponStatus, setCouponStatus] = useState<"" | "ok" | "error">("");
  const [couponTick, setCouponTick] = useState(0);
  const pendingCouponRef = useRef<string | null>(null);
  const [choice, setChoice] = useState<"online" | "cod">("online");
  const [gateway, setGateway] = useState<"razorpay" | "phonepe">("razorpay");
  const [quote, setQuote] = useState<any>(null);
  const [quoteErr, setQuoteErr] = useState("");
  const [quoting, setQuoting] = useState(false);

  const itemsKey = JSON.stringify(items.map((i) => [i.variantId, i.qty]));
  const pin = /^[1-9]\d{5}$/.test(v.shippingPincode) ? v.shippingPincode : "";
  const method = choice === "cod" && quote?.codAvailable ? "cod" : "online";

  const fill = (a: Saved) =>
    setValues((p) => ({ ...p, shippingName: a.name, shippingPhone: a.phone, shippingPincode: a.pincode, shippingState: a.state, shippingAddress: a.address }));

  useEffect(() => {
    if (!loggedIn) return;
    api("/api/account/addresses")
      .then((rows: Saved[]) => {
        setSaved(rows);
        const d = rows.find((r) => r.isDefault) ?? rows[0];
        if (d && !filled.current) { filled.current = true; fill(d); }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn]);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("pendingOrder");
      if (raw) pending.current = JSON.parse(raw);
    } catch {}
  }, []);

  useEffect(() => {
    if (!ready || status === "loading" || !items.length) return;
    let live = true;
    setQuoting(true);
    setQuoteErr("");
    api("/api/checkout/quote", "POST", {
      items: items.map((i) => ({ variantId: i.variantId, qty: i.qty })),
      couponCode: coupon,
      pincode: pin,
      method: choice,
    })
      .then((q) => {
        if (!live) return;
        setQuote(q);
        setQuoteErr("");
        if (coupon && q.couponError) {
          setCouponMsg(q.couponError);
          setCouponStatus("error");
          setCoupon("");
          if (pendingCouponRef.current === coupon) {
            pendingCouponRef.current = null;
            toast.error("Coupon unavailable", q.couponError, { dedupeKey: "checkout-coupon" });
          }
        } else if (coupon) {
          setCouponMsg(`Coupon ${q.couponCode} applied`);
          setCouponStatus("ok");
          if (pendingCouponRef.current === coupon) {
            pendingCouponRef.current = null;
            toast.success(
              `Coupon ${q.couponCode} applied`,
              q.discount > 0 ? `Saved ${inr(q.discount)} on this order` : undefined,
              { dedupeKey: "checkout-coupon" }
            );
          }
        }
      })
      .catch((e) => {
        if (!live) return;
        setQuote(null);
        const err = e instanceof Error ? e.message : "Could not calculate total";
        setQuoteErr(err);
        pendingCouponRef.current = null;
        toast.error("Quote failed", err, { dedupeKey: "checkout-quote" });
      })
      .finally(() => {
        if (live) setQuoting(false);
      });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, status, itemsKey, coupon, couponTick, pin, choice]);

  if (!ready || status === "loading")
    return (
      <main className="container-x max-w-5xl py-6 space-y-4" aria-busy="true" aria-live="polite">
        <span className="sr-only" role="status">Loading checkout...</span>
        <div className="skeleton h-8 w-36" />
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7 surface p-4 space-y-3">
            <div className="skeleton h-10 w-full" />
            <div className="skeleton h-10 w-full" />
            <div className="skeleton h-20 w-full" />
          </div>
          <div className="lg:col-span-5 surface p-4 space-y-2">
            <div className="skeleton h-4 w-full" />
            <div className="skeleton h-4 w-4/5" />
            <div className="skeleton h-6 w-32 mt-2" />
          </div>
        </div>
      </main>
    );

  if (!items.length)
    return (
      <main className="container-x max-w-xl py-10">
        <EmptyState
          icon="bag"
          title="Your cart is empty"
          description="Add items to your cart before proceeding to checkout."
          actionLabel="Browse products"
          actionHref="/products"
        />
      </main>
    );

  const blocked = !!pin && !!quote && !quote.deliverable;
  const grand = quote?.total ?? total;

  const pay = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (blocked) throw new Error("Sorry, we do not deliver to this pincode yet");
      if (!quote) throw new Error(quoteErr || "Still calculating your total. Please try again in a moment.");
      if (!v.shippingState) throw new Error("Please choose your state");
      if (method === "online" && gateway === "razorpay" && !window.Razorpay)
        throw new Error("Payment window is still loading. Try again in a moment.");

      const sig = JSON.stringify([v, itemsKey, coupon, method]);
      if (pending.current?.sig !== sig) {
        if (!loggedIn && captchaConfigured && !captchaToken) {
          throw new Error("Please complete the verification check.");
        }
        const idemKey = newIdempotencyKey();
        const { guestEmail, ...address } = v;
        try {
          const r = await api(
            "/api/orders",
            "POST",
            {
              ...address,
              ...(loggedIn ? { saveAddress } : { guestEmail, captchaToken }),
              couponCode: coupon,
              paymentMethod: method,
              items: items.map((i) => ({ variantId: i.variantId, qty: i.qty })),
            },
            { idempotencyKey: idemKey, timeoutMs: 18_000 }
          );
          pending.current = { sig, id: r.orderId, token: r.accessToken, idemKey };
          try { sessionStorage.setItem("pendingOrder", JSON.stringify(pending.current)); } catch {}
        } finally {
          if (!loggedIn) setResetKey((k) => k + 1);
        }
      }
      const { id: orderId, token } = pending.current!;
      const clearPending = () => {
        pending.current = null;
        try { sessionStorage.removeItem("pendingOrder"); } catch {}
      };
      const finish = () => {
        clearPending();
        clear();
        toast.success(
          method === "cod" ? "Order placed!" : "Payment confirmed!",
          "Opening your order details...",
          { dedupeKey: "checkout-order" }
        );
        const dest = loggedIn ? `/orders/${orderId}` : `/track/${token}`;
        startNavigationFeedback(dest);
        router.push(dest);
      };

      if (method === "cod") return finish();

      if (gateway === "phonepe") {
        const pp = await api(
          "/api/payment/phonepe/create",
          "POST",
          { orderId, accessToken: token },
          { idempotencyKey: `pp-init-${orderId}`, timeoutMs: 12_000 }
        );
        if (typeof pp.redirectUrl !== "string" || !/^https:\/\//i.test(pp.redirectUrl))
          throw new Error("Received an invalid payment link from PhonePe.");
        toast.info("Redirecting to PhonePe", "Complete payment securely on PhonePe...", { dedupeKey: "phonepe-redir" });
        window.location.href = pp.redirectUrl;
        await new Promise(() => {});
        return;
      }

      const rp = await api(
        "/api/payment/create-order",
        "POST",
        { orderId, accessToken: token },
        { idempotencyKey: `rp-init-${orderId}`, timeoutMs: 12_000 }
      );
      await new Promise<void>((resolve, reject) => {
        const checkout = new window.Razorpay({
          key: rp.keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
          amount: rp.amount,
          currency: "INR",
          order_id: rp.razorpayOrderId,
          name: rp.storeName,
          prefill: { name: v.shippingName, email: rp.email, contact: v.shippingPhone },
          handler: async (res: any) => {
            try {
              await api("/api/payment/verify", "POST", res, {
                idempotencyKey: `rp-verify-${res.razorpay_payment_id || orderId}`,
                timeoutMs: 12_000,
              });
              finish();
              resolve();
            } catch (err) { reject(err); }
          },
          modal: { ondismiss: () => reject(new Error("Payment cancelled. You can try again.")) },
        });
        checkout.on("payment.failed", () => {});
        checkout.open();
      });
    }, "");
  };

  const row = "flex justify-between gap-2";
  return (
    <main className="container-x max-w-5xl py-6 space-y-5">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />
      <h1 className="font-serif text-3xl font-semibold tracking-tight">Checkout</h1>

      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-5 lg:order-2 space-y-4 lg:sticky lg:top-24 min-w-0">
          <div className="surface p-4 text-sm space-y-1">
            {items.map((i) => (
              <p key={i.variantId} className={row}>
                <span className="text-[var(--ink-soft)] truncate">{i.name} ({i.color}, {i.size}) × {i.qty}</span>
                <span className="shrink-0 tabular-nums">{inr(i.price * i.qty)}</span>
              </p>
            ))}
            <div className="border-t border-[var(--line)] pt-2 mt-2 space-y-1">
              <p className={row}><span className="text-[var(--ink-soft)]">Subtotal</span><span className="tabular-nums">{inr(quote?.subtotal ?? total)}</span></p>
              {quote?.discount > 0 && (
                <p className={`${row} text-[var(--ok)]`}><span>Discount ({quote.couponCode})</span><span className="tabular-nums">-{inr(quote.discount)}</span></p>
              )}
              {quote && <p className={row}><span className="text-[var(--ink-soft)]">Shipping</span><span className="tabular-nums">{quote.shipping ? inr(quote.shipping) : "Free"}</span></p>}
              {quote?.codFee > 0 && <p className={row}><span className="text-[var(--ink-soft)]">Cash on Delivery fee</span><span className="tabular-nums">{inr(quote.codFee)}</span></p>}
              {quote && quote.shipping > 0 && quote.freeShippingAbove > 0 && (
                <p className="text-xs text-[var(--accent)]">Add {inr(Math.max(quote.freeShippingAbove - quote.subtotal, 0))} more for free shipping</p>
              )}
              <p className={`${row} mt-1 border-t border-[var(--line)] pt-2 font-semibold text-base`}>
                <span>Total</span>
                <span className="tabular-nums">{quoting ? "Calculating..." : inr(grand)}</span>
              </p>
            </div>
            {quoteErr && <FormMessage msg={quoteErr} status="error" />}
          </div>

          <div className="surface p-4 space-y-1.5">
            <label htmlFor="coupon-code" className="block text-sm font-medium text-[var(--ink)]">Coupon code</label>
            <div className="flex gap-2">
              <input id="coupon-code" className="input flex-1 text-sm uppercase min-w-0"
                value={codeInput} onChange={(e) => setCodeInput(e.target.value)} disabled={loading} />
              <button type="button" className="btn btn-outline btn-sm shrink-0" disabled={quoting || loading || !codeInput.trim()}
                onClick={() => {
                  const next = codeInput.trim().toUpperCase();
                  setCouponMsg("");
                  setCouponStatus("");
                  pendingCouponRef.current = next;
                  setCoupon(next);
                  setCouponTick((n) => n + 1);
                }}>{quoting ? "Applying..." : "Apply"}</button>
              {coupon && (
                <button type="button" className="btn btn-link btn-sm shrink-0" disabled={quoting || loading}
                  onClick={() => {
                    pendingCouponRef.current = null;
                    setCoupon("");
                    setCodeInput("");
                    setCouponMsg("");
                    setCouponStatus("");
                    toast.info("Coupon removed", undefined, { dedupeKey: "checkout-coupon" });
                  }}>Remove</button>
              )}
            </div>
            <FormMessage msg={couponMsg} status={couponStatus} />
          </div>
        </div>

        <form onSubmit={pay} className="lg:col-span-7 lg:order-1 space-y-4 min-w-0">
          {!loggedIn && (
            <Section title="Your email">
              <TextField label="Email (we send your order updates here)" type="email" required {...field("guestEmail")} />
              <p className="text-xs text-[var(--ink-soft)]">
                Checking out as a guest. Have an account?{" "}
                <Link href="/login?next=/checkout" className="link-underline">Log in</Link> to use your saved addresses.
              </p>
            </Section>
          )}

          <Section title="Delivery details">
            {loggedIn && saved.length > 0 && (
              <label className="block text-sm">Saved address
                <select className="input mt-1" defaultValue={(saved.find((a) => a.isDefault) ?? saved[0]).id}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) {
                      setValues((p) => ({ ...p, shippingName: "", shippingPhone: "", shippingPincode: "", shippingState: "", shippingAddress: "" }));
                      return;
                    }
                    const a = saved.find((x) => x.id === id);
                    if (a) {
                      fill(a);
                      toast.info("Address applied", a.label || a.name, { dedupeKey: "checkout-addr" });
                    }
                  }}>
                  {saved.map((a) => <option key={a.id} value={a.id}>{a.label || a.name}: {a.address.slice(0, 40)}</option>)}
                  <option value="">Use a different address</option>
                </select>
              </label>
            )}
            <TextField label="Full name" required {...field("shippingName")} />
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Mobile number (10 digits)" type="tel" required {...field("shippingPhone")} />
              <TextField label="Pincode (6 digits)" type="tel" required {...field("shippingPincode")} />
            </div>
            <div className="min-h-4">
              {pin && quote && (
                quote.deliverable
                  ? <p className="text-xs font-medium text-[var(--ok)]">Delivery available to {pin}</p>
                  : <p className="text-xs font-medium text-[var(--danger)]">Sorry, we do not deliver to {pin} yet</p>
              )}
            </div>
            <StateSelect value={v.shippingState} onChange={(s) => setValues((p) => ({ ...p, shippingState: s }))} />
            <TextField label="Full address" rows={3} required {...field("shippingAddress")} />
            {loggedIn && <CheckField label="Save this address for next time" value={saveAddress} onChange={setSaveAddress} />}
          </Section>

          {quote?.codEnabled && (
            <Section title="Payment method">
              <label className={`flex items-center gap-2.5 rounded-[var(--radius-sm)] border p-3 text-sm cursor-pointer transition ${method === "online" ? "border-[var(--accent)] bg-[color-mix(in_oklab,var(--accent)_8%,transparent)]" : "border-[var(--line-strong)] hover:border-[var(--muted)]"}`}>
                <input type="radio" name="paymentMethod" checked={method === "online"} onChange={() => setChoice("online")} />
                Pay online (UPI, cards, netbanking)
              </label>
              <label className={`flex items-center gap-2.5 rounded-[var(--radius-sm)] border p-3 text-sm transition ${!quote.codAvailable ? "opacity-50 cursor-not-allowed border-[var(--line-strong)]" : method === "cod" ? "border-[var(--accent)] bg-[color-mix(in_oklab,var(--accent)_8%,transparent)] cursor-pointer" : "border-[var(--line-strong)] hover:border-[var(--muted)] cursor-pointer"}`}>
                <input type="radio" name="paymentMethod" disabled={!quote.codAvailable} checked={method === "cod"} onChange={() => setChoice("cod")} />
                Cash on Delivery{quote.codCharge > 0 && ` (+${inr(quote.codCharge)} fee)`}
              </label>
              {!quote.codAvailable && (
                <p className="text-xs text-[var(--ink-soft)]">
                  {quote.codBlocked?.length
                    ? `Cash on Delivery is not available for: ${quote.codBlocked.join(", ")}`
                    : pin
                    ? "Cash on Delivery is not available for this pincode or order value."
                    : "Enter your pincode to check Cash on Delivery."}
                </p>
              )}
            </Section>
          )}

          {method === "online" && (
            <Section title="Pay with">
              <label className={`flex items-center gap-2.5 rounded-[var(--radius-sm)] border p-3 text-sm cursor-pointer transition ${gateway === "razorpay" ? "border-[var(--accent)] bg-[color-mix(in_oklab,var(--accent)_8%,transparent)]" : "border-[var(--line-strong)] hover:border-[var(--muted)]"}`}>
                <input type="radio" name="gateway" checked={gateway === "razorpay"} onChange={() => setGateway("razorpay")} />
                Razorpay (UPI, cards, netbanking)
              </label>
              <label className={`flex items-center gap-2.5 rounded-[var(--radius-sm)] border p-3 text-sm cursor-pointer transition ${gateway === "phonepe" ? "border-[var(--accent)] bg-[color-mix(in_oklab,var(--accent)_8%,transparent)]" : "border-[var(--line-strong)] hover:border-[var(--muted)]"}`}>
                <input type="radio" name="gateway" checked={gateway === "phonepe"} onChange={() => setGateway("phonepe")} />
                PhonePe (UPI, cards, wallet)
              </label>
            </Section>
          )}

          {!loggedIn && <TurnstileWidget onToken={setCaptchaToken} resetKey={resetKey} />}
          <FormMessage msg={msg} status={actionStatus} />
          <SubmitButton loading={loading} disabled={!quote || blocked || quoting}>
            {method === "cod" ? `Place order (pay ${inr(grand)} on delivery)` : `Pay ${inr(grand)}`}
          </SubmitButton>
        </form>
      </div>
    </main>
  );
}
