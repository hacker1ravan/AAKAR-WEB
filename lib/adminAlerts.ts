import { prisma } from "./prisma";
import { getSettings } from "./settings";

export type AdminQueueCounts = {
  lowStock: number;
  outOfStock: number;
  toShip: number;
  ordersPaid: number;
  ordersProcessing: number;
  returnsPending: number;
  returnsRequested: number;
  returnsApproved: number;
  returnsReceived: number;
  reviewsPending: number;
  overdueShip: number;
  alerts: number;
};

export async function getAdminQueueCounts(lowStockThreshold?: number): Promise<AdminQueueCounts> {
  const threshold = lowStockThreshold ?? (await getSettings()).lowStockThreshold;
  const overdueCutoff = new Date(Date.now() - 48 * 3600_000);

  const [
    lowStock,
    outOfStock,
    ordersPaid,
    ordersProcessing,
    returnsRequested,
    returnsApproved,
    returnsReceived,
    reviewsPending,
    overdueShip,
  ] = await Promise.all([
    prisma.variant.count({ where: { stock: { lte: threshold } } }),
    prisma.variant.count({ where: { stock: 0 } }),
    prisma.order.count({ where: { status: "paid" } }),
    prisma.order.count({ where: { status: "processing" } }),
    prisma.returnRequest.count({ where: { status: "requested" } }),
    prisma.returnRequest.count({ where: { status: "approved" } }),
    prisma.returnRequest.count({ where: { status: "received" } }),
    prisma.review.count({ where: { status: "pending" } }),
    prisma.order.count({
      where: {
        status: { in: ["paid", "processing"] },
        createdAt: { lt: overdueCutoff },
      },
    }),
  ]);

  const toShip = ordersPaid + ordersProcessing;
  const returnsPending = returnsRequested + returnsReceived;
  const alerts = toShip + returnsPending + reviewsPending + lowStock;

  return {
    lowStock,
    outOfStock,
    toShip,
    ordersPaid,
    ordersProcessing,
    returnsPending,
    returnsRequested,
    returnsApproved,
    returnsReceived,
    reviewsPending,
    overdueShip,
    alerts,
  };
}

export type SystemNotice = {
  tone: "danger" | "warn";
  title: string;
  detail: string;
  href: string;
  actionLabel: string;
};

export async function getAdminAlertsData() {
  const settings = await getSettings();
  const threshold = settings.lowStockThreshold;
  const counts = await getAdminQueueCounts(threshold);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000);

  const [shipQueue, returnQueue, reviewQueue, lowStockVariants, cancelledPaidOrders] = await Promise.all([
    prisma.order.findMany({
      where: { status: { in: ["paid", "processing"] } },
      orderBy: { createdAt: "asc" },
      take: 40,
      select: {
        id: true,
        invoiceNo: true,
        status: true,
        paymentMethod: true,
        total: true,
        shippingName: true,
        shippingPhone: true,
        shippingState: true,
        shippingPincode: true,
        createdAt: true,
        user: { select: { email: true, name: true } },
        _count: { select: { items: true } },
      },
    }),
    prisma.returnRequest.findMany({
      where: { status: { in: ["requested", "received", "approved"] } },
      orderBy: { createdAt: "asc" },
      take: 40,
      select: {
        id: true,
        status: true,
        reason: true,
        details: true,
        adminNote: true,
        createdAt: true,
        orderId: true,
        order: {
          select: {
            invoiceNo: true,
            total: true,
            paymentMethod: true,
            razorpayPaymentId: true,
            phonepeTransactionId: true,
            shippingName: true,
            shippingPhone: true,
            user: { select: { email: true, name: true } },
          },
        },
      },
    }),
    prisma.review.findMany({
      where: { status: "pending" },
      orderBy: { createdAt: "asc" },
      take: 40,
      select: {
        id: true,
        rating: true,
        comment: true,
        userName: true,
        createdAt: true,
        product: { select: { id: true, name: true, category: true } },
      },
    }),
    prisma.variant.findMany({
      where: { stock: { lte: threshold } },
      orderBy: [{ stock: "asc" }, { id: "asc" }],
      take: 40,
      select: {
        id: true,
        color: true,
        size: true,
        stock: true,
        product: { select: { id: true, name: true, category: true, active: true } },
      },
    }),
    prisma.order.findMany({
      where: {
        status: "cancelled",
        createdAt: { gte: thirtyDaysAgo },
        OR: [{ razorpayPaymentId: { not: null } }, { phonepeTransactionId: { not: null } }],
      },
      orderBy: { createdAt: "desc" },
      take: 15,
      select: {
        id: true,
        invoiceNo: true,
        total: true,
        razorpayPaymentId: true,
        phonepeTransactionId: true,
        shippingName: true,
        createdAt: true,
      },
    }),
  ]);

  const systemNotices: SystemNotice[] = [];
  if (settings.maintenanceMode) {
    systemNotices.push({
      tone: "danger",
      title: "Maintenance mode is turned ON",
      detail: "Customers currently see the maintenance screen instead of the storefront.",
      href: "/admin/settings",
      actionLabel: "Open settings",
    });
  }
  if (!settings.contactEmail) {
    systemNotices.push({
      tone: "warn",
      title: "Store contact email is missing",
      detail: "Customer order emails and support replies need a contact email configured in Settings.",
      href: "/admin/settings",
      actionLabel: "Add email",
    });
  }
  if (counts.overdueShip > 0) {
    systemNotices.push({
      tone: "danger",
      title: `${counts.overdueShip} order${counts.overdueShip === 1 ? "" : "s"} waiting over 48 hours to ship`,
      detail: "Customers paid or placed COD orders over 2 days ago and are still waiting for dispatch.",
      href: "#ship-queue",
      actionLabel: "Jump to orders",
    });
  }
  if (counts.outOfStock > 0) {
    systemNotices.push({
      tone: "warn",
      title: `${counts.outOfStock} product variant${counts.outOfStock === 1 ? " is" : "s are"} completely out of stock`,
      detail: "Restock sold-out sizes/colors or deactivate finished products.",
      href: "#stock-queue",
      actionLabel: "Review stock",
    });
  }

  return {
    settings,
    counts,
    shipQueue,
    returnQueue,
    reviewQueue,
    lowStockVariants,
    cancelledPaidOrders,
    systemNotices,
  };
}
