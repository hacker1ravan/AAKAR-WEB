// Only allow redirects to pages on this site (never to another website)
export function safeNext(n: unknown) {
  if (
    typeof n !== "string" ||
    !n.startsWith("/") ||
    n.startsWith("//") ||
    n.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(n)
  ) {
    return "/";
  }
  try {
    const u = new URL(n, "http://localhost");
    return u.origin === "http://localhost" ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}
