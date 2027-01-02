import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { inr } from "@/lib/format";
import Photo from "./Photo";
import ReturnForm from "./ReturnForm";
import OrderActions from "./OrderActions";
import { fmtDateTime } from "@/lib/format";
import StatusBadge from "./admin/StatusBadge";

type Order = Prisma.OrderGetPayload<{ include: { items: true; events: true; returns: true } }>;

// The order page, shared by logged-in customers (/orders/[id]) and guests (/track/[token]).
export default function OrderView({
  order, returnWindowDays, invoiceHref, guestEmail, guestToken,
}: { order: Order; returnWindowDays: number; invoiceHref: string; guestEmail?: string; guestToken?: string }) {
  const canPay = order.status === "pending" && order.paymentMethod === "online";
  const canCancel = canPay || (order.status === "processing" && order.paymentMethod === "cod");
  const days = order.deliveredAt ? (Date.now() - order.deliveredAt.getTime()) / 86400000 : null;
  const canReturn =
    order.status === "delivered" && days !== null && days <= returnWindowDays && !order.returns.length;
  const ret = order.returns[0];

  return (
    <main className="container-x max-w-3xl py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">Order #{order.id.slice(-8).toUpperCase()}</h1>
          <p className="text-sm text-[var(--ink-soft)] mt-1 tabular-nums">
            Total <b className="text-[var(--ink)]">{inr(order.total)}</b> · {fmtDateTime(order.createdAt)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={order.status} />
          {!["pending", "cancelled"].includes(order.status) && (
            <Link href={invoiceHref} target="_blank" className="btn btn-outline btn-sm">Download invoice</Link>
          )}
        </div>
      </div>

      {canCancel && (
        <OrderActions orderId={order.id} accessToken={guestToken} canPay={canPay} amountLabel={inr(order.total)} />
      )}

      <div className="grid gap-5 md:grid-cols-2 items-start">
        <section className="surface p-4 space-y-3 min-w-0">
          <h2 className="font-serif text-lg font-semibold">Items</h2>
          <ul className="space-y-3">
            {order.items.map((i) => (
              <li key={i.id} className="flex gap-3 text-sm">
                <Photo src={i.image} alt="" width={96} height={112} className="w-12 h-14 object-cover rounded-[var(--radius-sm)] shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{i.name}</p>
                  <p className="text-[var(--ink-soft)]">{i.color} · {i.size} · Qty {i.quantity}</p>
                </div>
              </li>
            ))}
          </ul>

          {order.subtotal > 0 && (
            <div className="border-t border-[var(--line)] pt-3 text-sm space-y-1">
              <p className="flex justify-between"><span className="text-[var(--ink-soft)]">Subtotal</span><span className="tabular-nums">{inr(order.subtotal)}</span></p>
              {order.discount > 0 && (
                <p className="flex justify-between text-[var(--ok)]"><span>Discount ({order.couponCode})</span><span className="tabular-nums">-{inr(order.discount)}</span></p>
              )}
              <p className="flex justify-between"><span className="text-[var(--ink-soft)]">Shipping</span><span className="tabular-nums">{order.shipping ? inr(order.shipping) : "Free"}</span></p>
              {order.codFee > 0 && <p className="flex justify-between"><span className="text-[var(--ink-soft)]">COD fee</span><span className="tabular-nums">{inr(order.codFee)}</span></p>}
              <p className="flex justify-between font-semibold pt-1 border-t border-[var(--line)]"><span>Total</span><span className="tabular-nums">{inr(order.total)}</span></p>
            </div>
          )}
          {order.paymentMethod === "cod" && order.status !== "cancelled" && (
            <p className="text-xs text-[var(--ink-soft)]">Cash on Delivery: please pay {inr(order.total)} when your order arrives.</p>
          )}
        </section>

        <div className="space-y-4 min-w-0">
          {order.trackingNumber && (
            <div className="surface p-4 text-sm space-y-1 break-words">
              <h2 className="font-serif text-lg font-semibold mb-1">Tracking</h2>
              <p>Courier: <span className="font-medium">{order.courier || "-"}</span></p>
              <p className="font-mono text-xs">Tracking no: {order.trackingNumber}</p>
              {order.trackingUrl && /^https?:\/\//.test(order.trackingUrl) && (
                <a className="btn-link text-sm inline-block mt-1" href={order.trackingUrl} target="_blank" rel="noopener noreferrer">
                  Track on courier site →
                </a>
              )}
            </div>
          )}

          <section className="surface p-4 space-y-3">
            <h2 className="font-serif text-lg font-semibold">Timeline</h2>
            <ol className="border-l-2 border-[var(--line-strong)] pl-4 space-y-3">
              {order.events.map((e) => (
                <li key={e.id}>
                  <p className="font-medium capitalize text-sm">{e.status}</p>
                  <p className="text-xs text-[var(--ink-soft)]">{fmtDateTime(e.createdAt)}</p>
                  {e.note && <p className="text-sm text-[var(--ink-soft)] mt-0.5 break-words">{e.note}</p>}
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>

      {ret && (
        <p className="surface p-4 text-sm">
          Return status: <b className="capitalize">{ret.status}</b>
          {ret.adminNote && ` · ${ret.adminNote}`}
        </p>
      )}
      {canReturn && !guestEmail && <ReturnForm orderId={order.id} />}
      {canReturn && guestEmail && (
        <p className="surface p-4 text-sm">
          To request a return,{" "}
          <Link href={`/register?email=${encodeURIComponent(guestEmail)}`} className="link-underline">create an account</Link>{" "}
          with {guestEmail}. This order will appear in it once you confirm your email.
        </p>
      )}
      <div>
        <Link href="/return-policy" className="btn-link text-sm">Return policy</Link>
      </div>
    </main>
  );
}
