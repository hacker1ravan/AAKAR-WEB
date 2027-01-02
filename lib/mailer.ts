import nodemailer from "nodemailer";
import { getSettings } from "./settings";
import { cld } from "./img";
import { withCircuitBreaker } from "./circuitBreaker";
import { getLogContext, logger } from "./logger";
import { enqueueJob } from "./jobQueue";

// ── Transport layer ──────────────────────────────────────────────────────────
// Supports two SMTP providers behind EMAIL_PROVIDER (defaults to "brevo").
// Both synchronous delivery (`sendMailNow`) and queued delivery (`sendMail`) are supported.
type Provider = { name: "brevo" | "zoho"; transport: nodemailer.Transporter; from: string };

const built: Partial<Record<"brevo" | "zoho", Provider | null>> = {};

function buildProvider(name: "brevo" | "zoho"): Provider | null {
  if (name === "zoho") {
    const user = process.env.ZOHO_EMAIL;
    const pass = process.env.ZOHO_APP_PASSWORD;
    if (!user || !pass) return null;
    const rawPort = Number(process.env.ZOHO_SMTP_PORT?.trim() || 465);
    const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 465;
    return {
      name: "zoho",
      transport: nodemailer.createTransport({
        host: process.env.ZOHO_SMTP_HOST || "smtp.zoho.in",
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 8_000,
        greetingTimeout: 8_000,
        socketTimeout: 15_000,
      }),
      from: user,
    };
  }
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  const rawPort = Number(process.env.SMTP_PORT?.trim() || 587);
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 587;
  return {
    name: "brevo",
    transport: nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 15_000,
    }),
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
  };
}

function provider(name: "brevo" | "zoho"): Provider | null {
  if (!(name in built)) built[name] = buildProvider(name);
  return built[name]!;
}

function mailProviders(): Provider[] {
  const order: ("brevo" | "zoho")[] =
    process.env.EMAIL_PROVIDER?.trim().toLowerCase() === "zoho" ? ["zoho", "brevo"] : ["brevo", "zoho"];
  return order.map(provider).filter((p): p is Provider => p !== null);
}

async function deliver(
  providers: Provider[],
  mail: { to: string; subject: string; html: string; attachments?: { filename: string; content: Buffer; contentType: string }[] },
  siteName: string
) {
  let lastErr: unknown;
  for (const p of providers) {
    try {
      await withCircuitBreaker(
        `smtp-${p.name}`,
        () =>
          p.transport.sendMail({
            from: `"${siteName.replace(/["\\\r\n]/g, "")}" <${p.from}>`,
            ...mail,
          }),
        { failureThreshold: 4, cooldownMs: 60_000, timeoutMs: 16_000 }
      );
      return;
    } catch (e) {
      lastErr = e;
      logger.warn("SMTP provider send failed", { provider: p.name, error: e });
    }
  }
  throw lastErr;
}

export const esc = (s: string) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

type Button = { text: string; url: string };
type Settings = Awaited<ReturnType<typeof getSettings>>;

export type MailOpts = {
  heading?: string;
  badge?: string;
  accent?: string;
  preheader?: string;
  bodyHtml?: string;
};

export function renderEmail(
  s: Settings,
  subject: string,
  lines: string[],
  button?: Button,
  opts: MailOpts = {}
) {
  const brand = esc(s.primaryColor || "#111111");
  const onBrand = esc(s.secondaryColor || "#ffffff");
  const accent = esc(opts.accent || s.accentColor || "#e11d48");
  const siteName = esc(s.siteName || "Our Store");
  const siteUrl = /^https?:\/\//.test(s.siteUrl) ? esc(s.siteUrl) : "";
  const preheader = esc(opts.preheader || lines.find(Boolean) || subject);

  const header = s.logoUrl && /^https?:\/\//i.test(s.logoUrl)
    ? `<img src="${esc(cld(s.logoUrl, 400))}" alt="${siteName}" height="40" style="display:block;height:40px;width:auto;border:0;outline:none">`
    : `<span style="font-size:20px;font-weight:700;letter-spacing:.5px;color:${onBrand};text-decoration:none">${siteName}</span>`;

  const heading = opts.heading
    ? `<h1 style="margin:0 0 6px;font-size:22px;line-height:1.3;color:#1c1917;font-weight:700">${esc(opts.heading)}</h1>`
    : "";

  const badge = opts.badge
    ? `<span style="display:inline-block;margin:0 0 14px;padding:5px 12px;border-radius:999px;background:${accent};color:#ffffff;font-size:12px;font-weight:700;letter-spacing:.4px;text-transform:uppercase">${esc(opts.badge)}</span><br>`
    : "";

  const intro = lines
    .filter(Boolean)
    .map((l) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.65;color:#44403c">${esc(l)}</p>`)
    .join("");

  const body = opts.bodyHtml || "";

  const btnUrl = button && /^https?:\/\//i.test(button.url) ? button.url : "";
  const btn = button && btnUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 6px">
         <tr><td style="border-radius:8px;background:${brand}">
           <a href="${esc(btnUrl)}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:${onBrand};text-decoration:none;border-radius:8px">${esc(button.text)}</a>
         </td></tr>
       </table>`
    : "";

  const social = [
    s.instagramUrl && /^https?:\/\//.test(s.instagramUrl) ? `<a href="${esc(s.instagramUrl)}" style="color:#78716c;text-decoration:underline">Instagram</a>` : "",
    s.facebookUrl && /^https?:\/\//.test(s.facebookUrl) ? `<a href="${esc(s.facebookUrl)}" style="color:#78716c;text-decoration:underline">Facebook</a>` : "",
  ].filter(Boolean).join(" &nbsp;·&nbsp; ");

  const contactBits = [
    s.contactEmail ? esc(s.contactEmail) : "",
    s.contactPhone ? esc(s.contactPhone) : "",
  ].filter(Boolean).join(" &nbsp;·&nbsp; ");

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${esc(subject)}</title>
<style>
  body{margin:0;padding:0;background:#f4f3f1;-webkit-text-size-adjust:100%}
  img{border:0;line-height:100%;outline:none;text-decoration:none}
  a{color:inherit}
  .wrap{width:100%;background:#f4f3f1}
  .card{width:600px;max-width:600px}
  @media only screen and (max-width:620px){
    .card{width:100% !important}
    .px{padding-left:20px !important;padding-right:20px !important}
    .hide-sm{display:none !important}
  }
</style>
</head>
<body>
<span style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f4f3f1">${preheader}</span>
<table role="presentation" class="wrap" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" style="padding:28px 12px">
  <table role="presentation" class="card" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #ebe7e1">
    <tr><td style="background:${brand};padding:22px 32px" class="px" align="left">
      ${siteUrl ? `<a href="${siteUrl}" style="text-decoration:none">${header}</a>` : header}
    </td></tr>
    <tr><td class="px" style="padding:30px 32px 10px">
      ${badge}${heading}${intro}
    </td></tr>
    ${body ? `<tr><td class="px" style="padding:4px 32px 0">${body}</td></tr>` : ""}
    ${btn ? `<tr><td class="px" style="padding:0 32px 10px">${btn}</td></tr>` : ""}
    <tr><td class="px" style="padding:22px 32px 30px">
      <div style="height:1px;background:#ebe7e1;margin:0 0 18px"></div>
      <p style="margin:0 0 6px;font-size:13px;line-height:1.6;color:#78716c">
        ${siteUrl ? `<a href="${siteUrl}" style="color:#44403c;font-weight:600;text-decoration:none">${siteName}</a>` : `<strong style="color:#44403c">${siteName}</strong>`}
        ${s.tagline ? ` — ${esc(s.tagline)}` : ""}
      </p>
      ${contactBits ? `<p style="margin:0 0 4px;font-size:12px;line-height:1.6;color:#a8a29e">${contactBits}</p>` : ""}
      ${s.address ? `<p style="margin:0 0 4px;font-size:12px;line-height:1.6;color:#a8a29e">${esc(s.address)}</p>` : ""}
      ${social ? `<p style="margin:8px 0 0;font-size:12px;color:#a8a29e">${social}</p>` : ""}
      <p style="margin:12px 0 0;font-size:11px;line-height:1.5;color:#c4bfb8">You are receiving this email because you placed an order or created an account with us.</p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

export async function sendMailNow(
  to: string,
  subject: string,
  lines: string[],
  button?: Button,
  attachments?: { filename: string; content: Buffer; contentType: string }[],
  opts: MailOpts = {}
): Promise<boolean> {
  try {
    if (!to) return false;
    subject = subject.replace(/[\r\n]+/g, " ").trim();
    if (process.env.E2E_MAIL_LOG) {
      const { appendFileSync } = await import("fs");
      appendFileSync(
        process.env.E2E_MAIL_LOG,
        `\n[email not sent: test mode]\nTo: ${to}\nSubject: ${subject}\n${lines.join("\n")}${button ? `\n${button.text}: ${button.url}` : ""}${attachments?.length ? `\n[attachments: ${attachments.map((a) => `${a.filename} (${a.content.length} bytes)`).join(", ")}]` : ""}\n`
      );
      return true;
    }
    const providers = mailProviders();
    if (providers.length === 0) {
      logger.warn("Email skipped: SMTP not configured", { subject });
      return true;
    }
    const s = await getSettings();
    const html = renderEmail(s, subject, lines, button, opts);
    await deliver(providers, { to, subject, html, attachments }, s.siteName);
    return true;
  } catch (e) {
    logger.error("Mail delivery failed", { subject, error: e });
    return false;
  }
}

export async function sendRenderedMailNow(
  to: string,
  subject: string,
  html: string,
  opts: {
    attachments?: { filename: string; content: Buffer; contentType: string }[];
    textLines?: string[];
  } = {}
): Promise<boolean> {
  const { attachments, textLines = [] } = opts;
  try {
    if (!to) return false;
    subject = subject.replace(/[\r\n]+/g, " ").trim();
    const preview = () =>
      `To: ${to}\nSubject: ${subject}\n${textLines.join("\n")}${attachments?.length ? `\n[attachments: ${attachments.map((a) => `${a.filename} (${a.content.length} bytes)`).join(", ")}]` : ""}`;
    if (process.env.E2E_MAIL_LOG) {
      const { appendFileSync } = await import("fs");
      appendFileSync(process.env.E2E_MAIL_LOG, `\n[email not sent: test mode]\n${preview()}\n`);
      return true;
    }
    const providers = mailProviders();
    if (providers.length === 0) {
      logger.warn("Rendered email skipped: SMTP not configured", { subject });
      return true;
    }
    const s = await getSettings();
    await deliver(providers, { to, subject, html, attachments }, s.siteName);
    return true;
  } catch (e) {
    logger.error("Rendered mail delivery failed", { subject, error: e });
    return false;
  }
}

// Asynchronous queue-backed wrappers: offloads SMTP from HTTP response latency while keeping E2E test mode deterministic.
export async function sendMail(
  to: string,
  subject: string,
  lines: string[],
  button?: Button,
  attachments?: { filename: string; content: Buffer; contentType: string }[],
  opts: MailOpts = {}
): Promise<boolean> {
  if (!to) return false;
  if (process.env.E2E_MAIL_LOG) {
    return sendMailNow(to, subject, lines, button, attachments, opts);
  }
  try {
    await enqueueJob(
      "send_mail",
      {
        to,
        subject,
        lines,
        button,
        attachments: attachments?.map((a) => ({
          filename: a.filename,
          contentBase64: a.content.toString("base64"),
          contentType: a.contentType,
        })),
        opts,
      },
      { traceId: getLogContext().traceId }
    );
    return true;
  } catch (e) {
    logger.warn("Mail enqueue failed; delivering inline fallback", { error: e });
    return sendMailNow(to, subject, lines, button, attachments, opts);
  }
}

export async function sendRenderedMail(
  to: string,
  subject: string,
  html: string,
  opts: {
    attachments?: { filename: string; content: Buffer; contentType: string }[];
    textLines?: string[];
  } = {}
) {
  if (!to) return;
  if (process.env.E2E_MAIL_LOG) {
    await sendRenderedMailNow(to, subject, html, opts);
    return;
  }
  try {
    await enqueueJob(
      "send_rendered_mail",
      {
        to,
        subject,
        html,
        textLines: opts.textLines,
        attachments: opts.attachments?.map((a) => ({
          filename: a.filename,
          contentBase64: a.content.toString("base64"),
          contentType: a.contentType,
        })),
      },
      { traceId: getLogContext().traceId }
    );
  } catch (e) {
    logger.warn("Rendered mail enqueue failed; delivering inline fallback", { error: e });
    await sendRenderedMailNow(to, subject, html, opts);
  }
}
