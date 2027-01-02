import { prisma } from "./prisma";
import { sendMail, sendRenderedMail } from "./mailer";
import { getSettings } from "./settings";
import { getInvoice } from "./invoice";
import { invoicePdf } from "./invoicePdf";
import { orderSummaryHtml, reviewPromptHtml } from "./emailTemplates";
import { renderOrderEmail } from "./orderEmail";
import { revalidateCatalog } from "./catalog";
import { enqueueJob } from "./jobQueue";
import { getLogContext, logger } from "./logger";

// Errors safe to show to the admin
export class OrderError extends Error {}

export const STATUSES = ["pending", "paid", "processing", "shipped", "delivered", "cancelled"] as const;

const TEXT: Record<string, string> = {
  paid: "Thank you! Your order is confirmed and we are getting it ready.",
  processing: "We are packing your order.",
  shipped: "Good news, your order has been shipped.",
  delivered: "Your order has been delivered. We hope you love it!",
  cancelled: "Your order has been cancelled.",
};

// Presentational dressing for each status email (subject line + header title, status
// pill, accent colour and inbox preview text). Changes only how the email looks/reads.
const SUBJECTS: Record<string, string> = {
  paid: "Your order is confirmed",
  processing: "We're preparing your order",
  shipped: "Your order has shipped",
  delivered: "Your order has been delivered",
  cancelled: "Your order has been cancelled",
};

const EMAIL_META: Record<string, { heading: string; badge: string; accent: string; preheader: string }> = {
  paid: { heading: "Order confirmed", badge: "Payment received", accent: "#16a34a", preheader: "Thanks! Your payment was received and your order is confirmed." },
  processing: { heading: "We're preparing your order", badge: "In progress", accent: "#2563eb", preheader: "Your order is confirmed and we're getting it ready to ship." },
  shipped: { heading: "Your order is on its way", badge: "Shipped", accent: "#7c3aed", preheader: "Good news — your order has shipped." },
  delivered: { heading: "Delivered — we hope you love it!", badge: "Delivered", accent: "#16a34a", preheader: "Your order has been delivered." },
  cancelled: { heading: "Order cancelled", badge: "Cancelled", accent: "#dc2626", preheader: "Your order has been cancelled." },
};

type Opts = {
  note?: string;
  courier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  notify?: boolean;
  onlyFrom?: string[]; // refuse unless the order is currently in one of these statuses
};

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending: ["paid", "processing", "cancelled"],
  paid: ["processing", "shipped", "cancelled"],
  processing: ["shipped", "delivered", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
};

// Every status change goes through here so the timeline, stock and emails stay consistent.
export async function setOrderStatus(orderId: string, status: string, o: Opts = {}) {
  const { note = "", notify = true } = o;

  const { order, restockedProductIds } = await prisma.$transaction(async (tx) => {
    const prev = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!prev) throw new OrderError("Order not found");
    if (o.onlyFrom && !o.onlyFrom.includes(prev.status))
      throw new OrderError("This order has already moved on and can no longer be changed here.");
    if (prev.status === "cancelled" && status !== "cancelled")
      throw new OrderError("A cancelled order cannot be reopened. Ask the customer to place a new order.");
    if (prev.status === status)
      throw new OrderError(`This order is already ${status}.`);
    const allowed = ALLOWED_TRANSITIONS[prev.status] ?? [];
    if (!allowed.includes(status))
      throw new OrderError(`Cannot change an order from ${prev.status} to ${status}.`);

    // Atomically claim the status transition BEFORE touching stock or coupons, so two concurrent
    // cancellations (or a cancel racing a payment) can never double-restock or overwrite a paid order.
    const claim = await tx.order.updateMany({
      where: { id: orderId, status: prev.status },
      data: {
        status,
        ...(o.courier !== undefined && { courier: o.courier }),
        ...(o.trackingNumber !== undefined && { trackingNumber: o.trackingNumber }),
        ...(o.trackingUrl !== undefined && { trackingUrl: o.trackingUrl }),
        ...(status === "delivered" && !prev.deliveredAt && { deliveredAt: new Date() }),
      },
    });
    if (claim.count === 0)
      throw new OrderError("This order has already moved on and can no longer be changed here.");

    // Cancelling puts the stock (and the coupon use) back, exactly once in a single batched query.
    const restockedProductIds: string[] = [];
    if (status === "cancelled") {
      if (prev.items.length > 0) {
        const variantIds = prev.items.map((i) => i.variantId);
        const quantities = prev.items.map((i) => i.quantity);
        await tx.$executeRaw`
          UPDATE "Variant" AS v
          SET "stock" = v."stock" + agg.qty
          FROM (
            SELECT id, SUM(qty)::int AS qty
            FROM UNNEST(${variantIds}::text[], ${quantities}::int[]) AS t(id, qty)
            GROUP BY id
          ) AS agg
          WHERE v."id" = agg.id
        `;
        for (const i of prev.items) {
          if (i.productId) restockedProductIds.push(i.productId);
        }
      }
      if (prev.couponCode)
        await tx.coupon.updateMany({
          where: { code: prev.couponCode, usedCount: { gt: 0 } },
          data: { usedCount: { decrement: 1 } },
        });
    }

    await tx.orderEvent.create({ data: { orderId, status, note } });
    const updated = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      // never include the password hash
      include: { user: { select: { name: true, email: true, role: true } } },
    });
    return { order: updated, restockedProductIds };
  });

  if (restockedProductIds.length) {
    revalidateCatalog({ products: true, productIds: restockedProductIds });
  }

  if (notify && TEXT[status]) {
    await notifyOrderStatus(order, status, note);
  }
  return order;
}

async function notifyOrderStatus(
  order: {
    id: string;
    accessToken: string;
    courier: string;
    trackingNumber: string;
    trackingUrl: string;
    user: { name: string | null; email: string; role: string };
  },
  status: string,
  note: string
) {
  if (process.env.E2E_MAIL_LOG) {
    await executeOrderStatusNotify(order, status, note);
    return;
  }
  try {
    await enqueueJob(
      "order_status_notify",
      {
        order: {
          id: order.id,
          accessToken: order.accessToken,
          courier: order.courier,
          trackingNumber: order.trackingNumber,
          trackingUrl: order.trackingUrl,
          user: { name: order.user.name, email: order.user.email, role: order.user.role },
        },
        status,
        note,
      },
      { traceId: getLogContext().traceId }
    );
  } catch (e) {
    logger.warn("Failed to enqueue order status notification; running inline fallback", { orderId: order.id, error: e });
    await executeOrderStatusNotify(order, status, note);
  }
}

export async function executeOrderStatusNotify(
  order: {
    id: string;
    accessToken: string;
    courier: string;
    trackingNumber: string;
    trackingUrl: string;
    user: { name: string | null; email: string; role: string };
  },
  status: string,
  note: string
) {
  const s = await getSettings();

  // Load the full order (with items) for the summary block. Read-only and best-effort —
  // if it fails the email still goes out without the summary.
  let full: Awaited<ReturnType<typeof prisma.order.findUnique>> | null = null;
  try {
    full = await prisma.order.findUnique({ where: { id: order.id }, include: { items: true } });
  } catch (e) {
    console.error("Order email summary failed", e);
  }

  const lines = [`Hi ${order.user.name ?? "there"},`, TEXT[status]];
  if (note) lines.push(`Note: ${note}`);
  if (!full) lines.push(`Order: #${order.id.slice(-8).toUpperCase()}`);
  if (status === "shipped" && order.trackingNumber)
    lines.push(`Courier: ${order.courier || "-"}`, `Tracking number: ${order.trackingNumber}`);
  if (status === "shipped" && order.trackingUrl && /^https?:\/\//.test(order.trackingUrl))
    lines.push(`Track your parcel: ${order.trackingUrl}`);

  // The invoice goes out with the "shipped" email.
  let attachments: { filename: string; content: Buffer; contentType: string }[] | undefined;
  if (status === "shipped") {
    try {
      const inv = await getInvoice(order.id);
      if (inv) {
        const safeNo = inv.no.replace(/[^A-Za-z0-9._-]/g, "-");
        attachments = [{ filename: `invoice-${safeNo}.pdf`, content: await invoicePdf(inv), contentType: "application/pdf" }];
        lines.push("Your invoice is attached.");
      }
    } catch (e) {
      console.error("Invoice PDF failed", e);
    }
  }

  // Guests have no login, so their email link carries a private token instead.
  const link = order.user.role === "guest" ? `${s.siteUrl}/track/${order.accessToken}` : `${s.siteUrl}/orders/${order.id}`;
  const meta = EMAIL_META[status];
  const subject = `${s.siteName}: ${SUBJECTS[status] ?? `order ${status}`}`;
  const button = { text: status === "shipped" ? "Track your order" : "View your order", url: link };

  // Preferred path: render the modern react-email template. If rendering fails for any
  // reason we fall back to the original plain renderer so the customer is always emailed.
  let html: string | undefined;
  try {
    html = await renderOrderEmail({
      settings: s,
      subject,
      orderId: order.id,
      preheader: meta?.preheader,
      heading: meta?.heading,
      badge: meta?.badge,
      accent: meta?.accent,
      greeting: `Hi ${order.user.name ?? "there"},`,
      message: TEXT[status],
      note: note || undefined,
      tracking:
        status === "shipped"
          ? { courier: order.courier || undefined, number: order.trackingNumber || undefined, url: order.trackingUrl || undefined }
          : undefined,
      invoiceAttached: !!attachments?.length,
      button,
      order: full,
      showReview: status === "delivered",
    });
  } catch (e) {
    console.error("react-email render failed, using plain template", e);
  }

  if (html) {
    await sendRenderedMail(order.user.email, subject, html, { attachments, textLines: lines });
  } else {
    let bodyHtml: string | undefined;
    try {
      if (full) {
        bodyHtml = orderSummaryHtml(full);
        if (status === "delivered") bodyHtml += reviewPromptHtml(full, s.siteUrl);
      }
    } catch (e) {
      console.error("Order email summary failed", e);
    }
    await sendMail(
      order.user.email,
      subject,
      lines,
      button,
      attachments,
      meta ? { heading: meta.heading, badge: meta.badge, accent: meta.accent, preheader: meta.preheader, bodyHtml } : { bodyHtml }
    );
  }
}

export type MarkPaidOutcome =
  | "paid"
  | "already_paid"
  | "cancelled_refund_needed"
  | "duplicate_payment"
  | "amount_mismatch"
  | "not_found";

async function finalizePaidOrder(opts: {
  where: { razorpayOrderId: string } | { phonepeMerchantOrderId: string };
  gateway: "Razorpay" | "PhonePe";
  paymentField: "razorpayPaymentId" | "phonepeTransactionId";
  paymentId: string;
  paidAmount?: number;
  currency?: string;
}): Promise<MarkPaidOutcome> {
  const { where, gateway, paymentField, paymentId, paidAmount, currency } = opts;

  const existing = await prisma.order.findUnique({ where });
  if (!existing) return "not_found";

  if (
    (paidAmount !== undefined && Number(paidAmount) !== existing.total) ||
    (currency !== undefined && currency.toUpperCase() !== "INR")
  ) {
    const s = await getSettings();
    await sendMail(s.contactEmail, `URGENT: Payment amount mismatch #${existing.id.slice(-8).toUpperCase()}`, [
      `Order #${existing.id.slice(-8).toUpperCase()} expects ₹${(existing.total / 100).toFixed(2)} INR,`,
      `but ${gateway} reported ${paidAmount !== undefined ? `₹${(Number(paidAmount) / 100).toFixed(2)}` : "unknown"} ${currency ?? ""} (${paymentId}).`,
      "The order was NOT marked paid automatically. Please review and refund/fulfill manually.",
    ]);
    return "amount_mismatch";
  }

  // Single atomic transaction: transition pending -> paid, store payment ID, and create the OrderEvent.
  const txResult = await prisma.$transaction(async (tx) => {
    const claim = await tx.order.updateMany({
      where: { ...where, status: "pending" },
      data: { status: "paid", [paymentField]: paymentId },
    });
    if (claim.count === 1) {
      await tx.orderEvent.create({
        data: {
          orderId: existing.id,
          status: "paid",
          note: gateway === "PhonePe" ? "Payment received (PhonePe)" : "Payment received",
        },
      });
      const order = await tx.order.findUniqueOrThrow({
        where: { id: existing.id },
        include: { user: { select: { name: true, email: true, role: true } } },
      });
      return { outcome: "paid" as const, order };
    }

    const latest = await tx.order.findUnique({ where });
    if (!latest) return { outcome: "not_found" as const, order: null };

    if (latest.status === "cancelled" && !latest[paymentField]) {
      const rec = await tx.order.updateMany({
        where: { id: latest.id, status: "cancelled", [paymentField]: null },
        data: { [paymentField]: paymentId },
      });
      if (rec.count === 1) return { outcome: "cancelled_refund_needed" as const, order: latest };
      return { outcome: "already_paid" as const, order: latest };
    }

    const recordedId = latest[paymentField];
    const otherPaid = latest.razorpayPaymentId || latest.phonepeTransactionId;
    if ((recordedId && recordedId !== paymentId) || (!recordedId && otherPaid)) {
      return { outcome: "duplicate_payment" as const, order: latest };
    }

    return { outcome: "already_paid" as const, order: latest };
  });

  if (txResult.outcome === "paid" && txResult.order) {
    const order = txResult.order;
    const note = gateway === "PhonePe" ? "Payment received (PhonePe)" : "Payment received";
    await notifyOrderStatus(order, "paid", note).catch((e) => console.error("Order paid email failed", e));
    const s = await getSettings();
    await sendMail(s.contactEmail, `New order #${order.id.slice(-8).toUpperCase()}`, [
      `Total: ₹${(order.total / 100).toFixed(2)}`,
      "Open the admin panel to process it.",
    ]);
  } else if (txResult.outcome === "cancelled_refund_needed" && txResult.order) {
    const s = await getSettings();
    await sendMail(s.contactEmail, "Refund needed: paid for a cancelled order", [
      `Order #${txResult.order.id.slice(-8).toUpperCase()} was cancelled but the customer paid (${gateway}: ${paymentId}).`,
      `Please refund it from the ${gateway} dashboard.`,
    ]);
  } else if (txResult.outcome === "duplicate_payment" && txResult.order) {
    const s = await getSettings();
    await sendMail(s.contactEmail, `URGENT: Duplicate payment for order #${txResult.order.id.slice(-8).toUpperCase()}`, [
      `Order #${txResult.order.id.slice(-8).toUpperCase()} is already ${txResult.order.status},`,
      `and a second ${gateway} payment arrived (${paymentId}).`,
      `Please review and refund the duplicate from the ${gateway} dashboard.`,
    ]);
  }

  return txResult.outcome;
}

// Used by both the payment verify route and the Razorpay webhook. Safe to run twice.
export async function markOrderPaid(
  razorpayOrderId: string,
  paymentId: string,
  paidAmount?: number,
  currency?: string
) {
  return finalizePaidOrder({
    where: { razorpayOrderId },
    gateway: "Razorpay",
    paymentField: "razorpayPaymentId",
    paymentId,
    paidAmount,
    currency,
  });
}

// PhonePe equivalent of markOrderPaid. Used by both the PhonePe status route and its
// webhook, so it is keyed on the order's own phonepeMerchantOrderId and is safe to run twice.
export async function markOrderPaidPhonePe(
  merchantOrderId: string,
  transactionId: string,
  paidAmount?: number
) {
  return finalizePaidOrder({
    where: { phonepeMerchantOrderId: merchantOrderId },
    gateway: "PhonePe",
    paymentField: "phonepeTransactionId",
    paymentId: transactionId,
    paidAmount,
  });
}
