import { AsyncLocalStorage } from "node:async_hooks";

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogContext = {
  requestId?: string;
  traceId?: string;
  spanId?: string;
  method?: string;
  route?: string;
  userId?: string;
  role?: string;
  ip?: string;
  idempotencyKey?: string;
};

const SENSITIVE_KEY_RE =
  /pass|secret|token|recoverycode|verificationcode|totp|apikey|api_key|signature|authorization|cookie|credential|private|database_url|redis_url|dsn|webhook/i;

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const storage = new AsyncLocalStorage<LogContext>();

function minLevel(): number {
  const env = (process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug"))
    .trim()
    .toLowerCase();
  if (env === "debug" || env === "info" || env === "warn" || env === "error") {
    return LEVEL_WEIGHT[env];
  }
  return LEVEL_WEIGHT.info;
}

export function getLogContext(): LogContext {
  return storage.getStore() ?? {};
}

export function runWithLogContext<T>(ctx: LogContext, fn: () => T): T {
  const parent = storage.getStore();
  return storage.run(parent ? { ...parent, ...ctx } : { ...ctx }, fn);
}

export function patchLogContext(patch: Partial<LogContext>) {
  const store = storage.getStore();
  if (store) Object.assign(store, patch);
}

export function redactLogValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return "[truncated]";
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message.slice(0, 500),
      stack: (value.stack ?? "").split("\n").slice(0, 6).join("\n"),
    };
  }
  if (typeof value === "string") {
    return value.length > 600 ? value.slice(0, 600) + "...[truncated]" : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 25).map((item) => redactLogValue(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? "[REDACTED]" : redactLogValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function emit(level: LogLevel, msg: string, fields?: Record<string, unknown>) {
  if (LEVEL_WEIGHT[level] < minLevel()) return;
  const ctx = storage.getStore();
  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    service: "aakar-web",
    env: process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
    msg,
  };
  if (ctx?.requestId) entry.requestId = ctx.requestId;
  if (ctx?.traceId) entry.traceId = ctx.traceId;
  if (ctx?.spanId) entry.spanId = ctx.spanId;
  if (ctx?.method) entry.method = ctx.method;
  if (ctx?.route) entry.route = ctx.route;
  if (ctx?.userId) entry.userId = ctx.userId;
  if (ctx?.role) entry.role = ctx.role;
  if (fields) {
    const safe = redactLogValue(fields);
    if (safe && typeof safe === "object" && !Array.isArray(safe)) {
      Object.assign(entry, safe);
    }
  }
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>) => emit("debug", msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => emit("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => emit("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => emit("error", msg, fields),
};
