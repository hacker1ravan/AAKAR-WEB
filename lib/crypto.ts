import crypto from "crypto";

// Encrypts small secrets (such as two-factor keys) before they are stored in the database.
// The key comes from TWO_FACTOR_KEY, or from NEXTAUTH_SECRET if that is not set. Changing it makes
// existing two-factor setups unreadable (reset them with prisma/reset-2fa.ts).
function key() {
  const s = process.env.TWO_FACTOR_KEY || process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("NEXTAUTH_SECRET is not set");
  return crypto.createHash("sha256").update(s).digest();
}

export function encrypt(text: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}

export function decrypt(payload: string) {
  const parts = payload.split(".");
  if (parts.length !== 3) throw new Error("Invalid encrypted payload");
  const [iv, tag, enc] = parts.map((p) => Buffer.from(p, "base64"));
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Invalid encrypted payload");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), iv, { authTagLength: 16 });
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
