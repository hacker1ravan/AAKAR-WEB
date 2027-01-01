import { prisma } from "@/lib/prisma";
import { getInvoice } from "@/lib/invoice";
import { invoicePdf } from "@/lib/invoicePdf";
import { canAccessOrder } from "@/lib/orderAccess";
import { reportError } from "@/lib/monitor";
import { rateLimit, clientIp } from "@/lib/rateLimit";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await rateLimit(`pdf:${clientIp(req)}`, 30, 600)))
    return new Response("Too many requests", { status: 429 });

  const { id } = await ctx.params;
  const t = new URL(req.url).searchParams.get("t");

  const base = await prisma.order.findUnique({ where: { id }, select: { userId: true, accessToken: true } });
  if (!base || !(await canAccessOrder(base, t))) return new Response("Not found", { status: 404 });
  const d = await getInvoice(id);
  if (!d) return new Response("Not found", { status: 404 });

  try {
    const pdf = await invoicePdf(d);
    const safeNo = d.no.replace(/[^A-Za-z0-9._-]/g, "-");
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="invoice-${safeNo}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    await reportError(e, `GET /invoice/${id}/pdf`);
    return new Response("Could not create the PDF", { status: 500 });
  }
}
