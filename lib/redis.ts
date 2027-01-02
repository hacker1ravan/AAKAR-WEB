import net from "net";
import tls from "tls";

type PipelineCmd = (string | number)[];

const REST_URL = () =>
  (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").trim().replace(/\/$/, "");
const REST_TOKEN = () =>
  (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "").trim();
const TCP_URL = () => (process.env.REDIS_URL || "").trim();

export function isRedisConfigured(): boolean {
  return Boolean((REST_URL() && REST_TOKEN()) || TCP_URL());
}

// --- Upstash / Vercel KV HTTP REST driver (zero connection limits on serverless) ---
async function restPipeline(commands: PipelineCmd[]): Promise<Array<{ result: unknown; error?: string }> | null> {
  const url = REST_URL();
  const token = REST_TOKEN();
  if (!url || !token) return null;
  const res = await fetch(`${url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
    cache: "no-store",
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) throw new Error(`Redis REST HTTP ${res.status}`);
  return (await res.json()) as Array<{ result: unknown; error?: string }>;
}

// --- Minimal RESP2 TCP/TLS driver for standard REDIS_URL (redis:// or rediss://) ---
type RespVal = string | number | null | RespVal[];

function encodeRespCommand(args: (string | number)[]): Buffer {
  const chunks: Buffer[] = [Buffer.from(`*${args.length}\r\n`, "utf8")];
  for (const a of args) {
    const b = Buffer.from(String(a), "utf8");
    chunks.push(Buffer.from(`$${b.length}\r\n`, "utf8"), b, Buffer.from("\r\n", "utf8"));
  }
  return Buffer.concat(chunks);
}

function parseRespValue(buf: Buffer, offset: number): { value: RespVal; next: number } | null {
  if (offset >= buf.length) return null;
  const prefix = buf[offset];
  const lineEnd = buf.indexOf("\r\n", offset);
  if (lineEnd === -1) return null;
  const line = buf.toString("utf8", offset + 1, lineEnd);

  if (prefix === 43 /* + */) return { value: line, next: lineEnd + 2 };
  if (prefix === 45 /* - */) throw new Error(line);
  if (prefix === 58 /* : */) return { value: Number(line), next: lineEnd + 2 };
  if (prefix === 36 /* $ */) {
    const len = Number(line);
    if (len === -1) return { value: null, next: lineEnd + 2 };
    const start = lineEnd + 2;
    const end = start + len;
    if (end + 2 > buf.length) return null;
    return { value: buf.toString("utf8", start, end), next: end + 2 };
  }
  if (prefix === 42 /* * */) {
    const count = Number(line);
    if (count === -1) return { value: null, next: lineEnd + 2 };
    const arr: RespVal[] = [];
    let cur = lineEnd + 2;
    for (let i = 0; i < count; i++) {
      const item = parseRespValue(buf, cur);
      if (!item) return null;
      arr.push(item.value);
      cur = item.next;
    }
    return { value: arr, next: cur };
  }
  throw new Error(`Unsupported RESP prefix: ${prefix}`);
}

async function tcpPipeline(commands: PipelineCmd[]): Promise<RespVal[]> {
  const raw = TCP_URL();
  const parsed = new URL(raw);
  const useTls = parsed.protocol === "rediss:";
  const host = parsed.hostname;
  const port = Number(parsed.port) || 6379;
  const username = parsed.username ? decodeURIComponent(parsed.username) : "";
  const password = parsed.password ? decodeURIComponent(parsed.password) : "";
  const dbNum = parsed.pathname && parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : 0;

  const setup: PipelineCmd[] = [];
  if (password) setup.push(username ? ["AUTH", username, password] : ["AUTH", password]);
  if (Number.isInteger(dbNum) && dbNum > 0) setup.push(["SELECT", dbNum]);

  const allCmds = [...setup, ...commands];
  const payload = Buffer.concat(allCmds.map(encodeRespCommand));

  return new Promise<RespVal[]>((resolve, reject) => {
    const socket = useTls
      ? tls.connect({ host, port, servername: host, timeout: 1500 })
      : net.connect({ host, port, timeout: 1500 });

    let acc = Buffer.alloc(0);
    let done = false;
    const finish = (err?: unknown, vals?: RespVal[]) => {
      if (done) return;
      done = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(vals!.slice(setup.length));
    };

    const timer = setTimeout(() => finish(new Error("Redis TCP timeout")), 1800);
    socket.on("error", (e) => {
      clearTimeout(timer);
      finish(e);
    });
    socket.on("timeout", () => {
      clearTimeout(timer);
      finish(new Error("Redis TCP socket timeout"));
    });
    socket.once("close", () => {
      clearTimeout(timer);
      finish(new Error("Redis TCP socket closed unexpectedly"));
    });
    socket.on("connect", () => socket.write(payload));
    socket.on("data", (chunk: Buffer) => {
      acc = Buffer.concat([acc, chunk]);
      try {
        const results: RespVal[] = [];
        let off = 0;
        while (results.length < allCmds.length) {
          const r = parseRespValue(acc, off);
          if (!r) return; // wait for more bytes
          results.push(r.value);
          off = r.next;
        }
        clearTimeout(timer);
        finish(undefined, results);
      } catch (e) {
        clearTimeout(timer);
        finish(e);
      }
    });
  });
}

async function execPipeline(commands: PipelineCmd[]): Promise<RespVal[] | null> {
  if (!commands.length) return [];
  if (REST_URL() && REST_TOKEN()) {
    const res = await restPipeline(commands);
    if (!res) return null;
    return res.map((r) => {
      if (r.error) throw new Error(r.error);
      return (r.result ?? null) as RespVal;
    });
  }
  if (TCP_URL()) {
    return tcpPipeline(commands);
  }
  return null;
}

export async function redisGet(key: string): Promise<string | null> {
  if (!isRedisConfigured()) return null;
  try {
    const res = await execPipeline([["GET", key]]);
    const v = res?.[0];
    return typeof v === "string" ? v : null;
  } catch (e) {
    console.error("redisGet failed:", e);
    return null;
  }
}

export async function redisSet(key: string, value: string, ttlSec?: number): Promise<boolean> {
  if (!isRedisConfigured()) return false;
  try {
    const cmd: PipelineCmd = ttlSec && ttlSec > 0 ? ["SET", key, value, "EX", Math.ceil(ttlSec)] : ["SET", key, value];
    await execPipeline([cmd]);
    return true;
  } catch (e) {
    console.error("redisSet failed:", e);
    return false;
  }
}

export async function redisDel(...keys: string[]): Promise<void> {
  if (!isRedisConfigured() || !keys.length) return;
  try {
    await execPipeline([["DEL", ...keys]]);
  } catch (e) {
    console.error("redisDel failed:", e);
  }
}

// Atomic fixed-window counter for rate limiting. Returns null when Redis is unavailable or fails.
export async function redisRateLimit(key: string, max: number, windowSec: number): Promise<boolean | null> {
  if (!isRedisConfigured()) return null;
  const rKey = `rl:${key}`;
  try {
    const res = await execPipeline([["INCR", rKey], ["TTL", rKey]]);
    if (!res) return null;
    const count = Number(res[0]);
    const ttl = Number(res[1]);
    if (!Number.isFinite(count)) return null;
    if (count === 1 || ttl === -1) {
      await execPipeline([["EXPIRE", rKey, Math.max(1, Math.ceil(windowSec))]]);
    }
    return count <= max;
  } catch (e) {
    console.error("redisRateLimit failed:", e);
    return null;
  }
}

const tagKey = (tag: string) => `tagv:${tag}`;

export async function bumpCacheTags(tags: string[]): Promise<void> {
  if (!isRedisConfigured()) return;
  const uniq = [...new Set(tags.filter(Boolean))];
  if (!uniq.length) return;
  try {
    await execPipeline(uniq.map((t) => ["INCR", tagKey(t)]));
  } catch (e) {
    console.error("bumpCacheTags failed:", e);
  }
}

// Tag-versioned Redis JSON cache: O(1) tag invalidation without KEYS scans.
export async function redisCached<T>(
  keyBase: string,
  tags: string[],
  ttlSec: number,
  loader: () => Promise<T>
): Promise<T> {
  if (!isRedisConfigured()) return loader();

  const uniqTags = [...new Set(tags.filter(Boolean))];
  let versionSuffix = "0";
  try {
    if (uniqTags.length) {
      const vers = await execPipeline([["MGET", ...uniqTags.map(tagKey)]]);
      const arr = Array.isArray(vers?.[0]) ? (vers[0] as RespVal[]) : [];
      versionSuffix = uniqTags.map((_, i) => String(arr[i] ?? "0")).join(".");
    }
    const fullKey = `cache:${keyBase}:v${versionSuffix}`;
    const raw = await redisGet(fullKey);
    if (raw !== null) {
      return JSON.parse(raw) as T;
    }
    const fresh = await loader();
    await redisSet(fullKey, JSON.stringify(fresh), ttlSec);
    return fresh;
  } catch (e) {
    console.error("redisCached fallback:", e);
    return loader();
  }
}

export async function redisPing(): Promise<{ ok: boolean; latencyMs: number }> {
  if (!isRedisConfigured()) return { ok: false, latencyMs: 0 };
  const start = Date.now();
  try {
    const res = await execPipeline([["PING"]]);
    return { ok: res?.[0] === "PONG" || res?.[0] === "pong", latencyMs: Date.now() - start };
  } catch {
    return { ok: false, latencyMs: Date.now() - start };
  }
}

// Acquires a distributed NX lease lock. Returns true (acquired), false (busy), or null (Redis unavailable).
export async function redisLock(key: string, value: string, ttlSec: number): Promise<boolean | null> {
  if (!isRedisConfigured()) return null;
  try {
    const res = await execPipeline([["SET", key, value, "EX", Math.max(1, Math.ceil(ttlSec)), "NX"]]);
    if (!res) return null;
    return res[0] === "OK";
  } catch (e) {
    console.error("redisLock failed:", e);
    return null;
  }
}

// Releases a distributed lock only if the caller still owns its token.
export async function redisUnlock(key: string, value: string): Promise<void> {
  if (!isRedisConfigured()) return;
  try {
    const current = await redisGet(key);
    if (current === value) await redisDel(key);
  } catch {
    // lock will expire via TTL
  }
}

export async function redisLPush(key: string, ...values: string[]): Promise<number | null> {
  if (!isRedisConfigured() || !values.length) return null;
  try {
    const res = await execPipeline([["LPUSH", key, ...values]]);
    return typeof res?.[0] === "number" ? res[0] : Number(res?.[0] ?? 0);
  } catch (e) {
    console.error("redisLPush failed:", e);
    return null;
  }
}

export async function redisRPop(key: string): Promise<string | null> {
  if (!isRedisConfigured()) return null;
  try {
    const res = await execPipeline([["RPOP", key]]);
    return typeof res?.[0] === "string" ? res[0] : null;
  } catch (e) {
    console.error("redisRPop failed:", e);
    return null;
  }
}

export async function redisLLen(key: string): Promise<number | null> {
  if (!isRedisConfigured()) return null;
  try {
    const res = await execPipeline([["LLEN", key]]);
    return res ? Number(res[0] ?? 0) : null;
  } catch {
    return null;
  }
}

export async function redisLTrim(key: string, start: number, stop: number): Promise<void> {
  if (!isRedisConfigured()) return;
  try {
    await execPipeline([["LTRIM", key, start, stop]]);
  } catch {}
}

export async function redisLRange(key: string, start: number, stop: number): Promise<string[] | null> {
  if (!isRedisConfigured()) return null;
  try {
    const res = await execPipeline([["LRANGE", key, start, stop]]);
    const arr = res?.[0];
    return Array.isArray(arr) ? arr.map((x) => String(x ?? "")) : [];
  } catch {
    return null;
  }
}

export async function redisZAdd(key: string, score: number, member: string): Promise<boolean> {
  if (!isRedisConfigured()) return false;
  try {
    await execPipeline([["ZADD", key, score, member]]);
    return true;
  } catch (e) {
    console.error("redisZAdd failed:", e);
    return false;
  }
}

export async function redisZRangeByScore(
  key: string,
  min: number | string,
  max: number | string,
  limit = 20
): Promise<string[] | null> {
  if (!isRedisConfigured()) return null;
  try {
    const res = await execPipeline([["ZRANGEBYSCORE", key, min, max, "LIMIT", 0, limit]]);
    const arr = res?.[0];
    return Array.isArray(arr) ? arr.map((x) => String(x ?? "")) : [];
  } catch {
    return null;
  }
}

export async function redisZRem(key: string, ...members: string[]): Promise<number> {
  if (!isRedisConfigured() || !members.length) return 0;
  try {
    const res = await execPipeline([["ZREM", key, ...members]]);
    return Number(res?.[0] ?? 0);
  } catch {
    return 0;
  }
}

export async function redisZCard(key: string): Promise<number | null> {
  if (!isRedisConfigured()) return null;
  try {
    const res = await execPipeline([["ZCARD", key]]);
    return res ? Number(res[0] ?? 0) : null;
  } catch {
    return null;
  }
}

