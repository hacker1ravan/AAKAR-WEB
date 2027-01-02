// Input sanitization and safe-URL helpers.

// Strips ASCII C0 control characters (keeping \t, \n, \r for multi-line fields) and DEL.
export function stripControlChars(input: string, allowNewlines = true): string {
  const cleaned = allowNewlines
    ? input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    : input.replace(/[\u0000-\u001F\u007F]+/g, " ");
  return cleaned.trim();
}

// Single-line user text (names, titles, subjects): removes all control chars & newlines and trims.
export function cleanSingleLine(input: string): string {
  return stripControlChars(input, false);
}

// Allows only relative paths starting with "/" (never "//") or explicit http(s):// URLs.
export function safeHref(url: unknown): string {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/^(\/(?!\/)|https?:\/\/)/i.test(trimmed)) return trimmed;
  return "";
}

// Allows only explicit https:// (or http://) URLs for external links and images.
export function safeHttpUrl(url: unknown): string {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
}
