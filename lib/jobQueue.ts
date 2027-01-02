import crypto from "node:crypto";
import { logger, patchLogContext } from "./logger";
import {
  isRedisConfigured,
  redisLLen,
  redisLPush,
  redisRPop,
  redisZAdd,
  redisZCard,
  redisZRangeByScore,
  redisZRem,
} from "./redis";

export type JobType =
  | "send_mail"
  | "send_rendered_mail"
  | "order_status_notify"
  | "low_stock_alert"
  | "automated_backup"
  | "cleanup_old_data";

export type QueuedJob<T = Record<string, unknown>> = {
  id: string;
  type: JobType;
  payload: T;
  attempts: number;
  maxAttempts: number;
  traceId?: string;
  createdAt: string;
  lastError?: string;
};

export type JobHandler = (job: QueuedJob<any>) => Promise<void>;

const PENDING_KEY = "jq:pending";
const DELAYED_KEY = "jq:delayed";
const DLQ_KEY = "jq:dlq";

const g = globalThis as unknown as {
  __aakarJobHandlers?: Map<JobType, JobHandler>;
  __aakarJobStats?: { processed: number; failed: number; enqueued: number; lastRunAt: string | null };
};

function handlers(): Map<JobType, JobHandler> {
  if (!g.__aakarJobHandlers) g.__aakarJobHandlers = new Map();
  return g.__aakarJobHandlers;
}

function stats() {
  if (!g.__aakarJobStats) {
    g.__aakarJobStats = { processed: 0, failed: 0, enqueued: 0, lastRunAt: null };
  }
  return g.__aakarJobStats;
}

export function registerJobHandler(type: JobType, handler: JobHandler) {
  handlers().set(type, handler);
}

// Schedule a callback after the HTTP response flushes using Next.js 15 `after()` when inside a request,
// or an async detached promise fallback in CLI/worker contexts.
export async function runAfterResponse(fn: () => Promise<void>): Promise<void> {
  try {
    const mod = (await import("next/server")) as { after?: (task: () => Promise<void> | void) => void };
    if (typeof mod.after === "function") {
      mod.after(async () => {
        try {
          await fn();
        } catch (e) {
          logger.error("after() background task failed", { error: e });
        }
      });
      return;
    }
  } catch {
    // Non-Next request context (unit tests / CLI)
  }
  queueMicrotask(() => {
    void fn().catch((e) => logger.error("background microtask failed", { error: e }));
  });
}

async function ensureDefaultHandlersRegistered() {
  if (handlers().size >= 6) return;

  if (!handlers().has("send_mail")) {
    registerJobHandler("send_mail", async (job) => {
      const { sendMailNow } = await import("./mailer");
      const p = job.payload as {
        to: string;
        subject: string;
        lines: string[];
        button?: { text: string; url: string };
        attachments?: Array<{ filename: string; contentBase64: string; contentType: string }>;
        opts?: Record<string, unknown>;
      };
      const attachments = p.attachments?.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.contentBase64, "base64"),
        contentType: a.contentType,
      }));
      const ok = await sendMailNow(p.to, p.subject, p.lines, p.button, attachments, p.opts as any);
      if (!ok) throw new Error("Email delivery failed across configured providers");
    });
  }

  if (!handlers().has("send_rendered_mail")) {
    registerJobHandler("send_rendered_mail", async (job) => {
      const { sendRenderedMailNow } = await import("./mailer");
      const p = job.payload as {
        to: string;
        subject: string;
        html: string;
        textLines?: string[];
        attachments?: Array<{ filename: string; contentBase64: string; contentType: string }>;
      };
      const attachments = p.attachments?.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.contentBase64, "base64"),
        contentType: a.contentType,
      }));
      const ok = await sendRenderedMailNow(p.to, p.subject, p.html, {
        attachments,
        textLines: p.textLines,
      });
      if (!ok) throw new Error("Rendered email delivery failed");
    });
  }

  if (!handlers().has("order_status_notify")) {
    registerJobHandler("order_status_notify", async (job) => {
      const { executeOrderStatusNotify } = await import("./orders");
      const p = job.payload as { order: any; status: string; note: string };
      await executeOrderStatusNotify(p.order, p.status, p.note);
    });
  }

  if (!handlers().has("low_stock_alert")) {
    registerJobHandler("low_stock_alert", async (job) => {
      const { alertLowStock } = await import("./stock");
      const p = job.payload as { variantIds: string[] };
      await alertLowStock(p.variantIds);
    });
  }

  if (!handlers().has("cleanup_old_data")) {
    registerJobHandler("cleanup_old_data", async () => {
      const { cleanupOldData } = await import("./expiry");
      await cleanupOldData();
    });
  }

  if (!handlers().has("automated_backup")) {
    registerJobHandler("automated_backup", async (job) => {
      const { runAutomatedBackup } = await import("./backup");
      const p = job.payload as { scope?: "full" | "catalog"; trigger?: string };
      await runAutomatedBackup(p.scope ?? "full", p.trigger ?? "queue");
    });
  }
}

async function executeJob(job: QueuedJob): Promise<{ ok: boolean; deadLettered?: boolean; error?: string }> {
  await ensureDefaultHandlersRegistered();
  const fn = handlers().get(job.type);
  if (!fn) {
    logger.error("No handler registered for job type", { jobId: job.id, type: job.type });
    return { ok: false, error: `Unknown job type: ${job.type}` };
  }

  patchLogContext({ traceId: job.traceId });
  try {
    await fn(job);
    stats().processed += 1;
    stats().lastRunAt = new Date().toISOString();
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
    job.attempts += 1;
    job.lastError = msg;
    stats().failed += 1;
    stats().lastRunAt = new Date().toISOString();

    if (job.attempts < job.maxAttempts) {
      const backoffSec = Math.min(900, 5 * 2 ** job.attempts);
      if (isRedisConfigured()) {
        await redisZAdd(DELAYED_KEY, Date.now() + backoffSec * 1000, JSON.stringify(job));
      }
      logger.warn("Background job failed; scheduled retry", {
        jobId: job.id,
        type: job.type,
        attempt: job.attempts,
        maxAttempts: job.maxAttempts,
        backoffSec,
        error: msg,
      });
      return { ok: false, deadLettered: false, error: msg };
    }

    if (isRedisConfigured()) {
      await redisLPush(DLQ_KEY, JSON.stringify(job));
    }
    logger.error("Background job exhausted retries; moved to DLQ", {
      jobId: job.id,
      type: job.type,
      attempts: job.attempts,
      error: msg,
    });
    return { ok: false, deadLettered: true, error: msg };
  }
}

// Enqueues background work cleanly: pushes to persistent Redis queue when available and drains via Next `after()`
// + worker endpoint `/api/cron/jobs`, or executes inside `after()` when Redis isn't set.
export async function enqueueJob<T extends Record<string, unknown>>(
  type: JobType,
  payload: T,
  opts: { maxAttempts?: number; delaySec?: number; traceId?: string; immediate?: boolean } = {}
): Promise<{ jobId: string; queued: boolean }> {
  const job: QueuedJob<T> = {
    id: crypto.randomUUID(),
    type,
    payload,
    attempts: 0,
    maxAttempts: Math.max(1, Math.min(8, opts.maxAttempts ?? 4)),
    traceId: opts.traceId,
    createdAt: new Date().toISOString(),
  };
  stats().enqueued += 1;

  // Deterministic inline flush for explicit immediate callers or E2E test mode logging.
  if (opts.immediate || (process.env.E2E_MAIL_LOG && (type === "send_mail" || type === "send_rendered_mail" || type === "order_status_notify"))) {
    await executeJob(job);
    return { jobId: job.id, queued: false };
  }

  if (isRedisConfigured()) {
    const serialized = JSON.stringify(job);
    if (opts.delaySec && opts.delaySec > 0) {
      await redisZAdd(DELAYED_KEY, Date.now() + opts.delaySec * 1000, serialized);
    } else {
      const pushed = await redisLPush(PENDING_KEY, serialized);
      if (pushed !== null) {
        // Trigger non-blocking post-response worker drain so email/PDF work runs outside HTTP latency.
        await runAfterResponse(async () => {
          await processDueJobs(5);
        });
        return { jobId: job.id, queued: true };
      }
    }
    return { jobId: job.id, queued: true };
  }

  // Serverless Postgres-only fallback: run asynchronously after sending the HTTP response.
  await runAfterResponse(async () => {
    await executeJob(job);
  });
  return { jobId: job.id, queued: true };
}

export async function processDueJobs(maxJobs = 20): Promise<{
  promoted: number;
  processed: number;
  failed: number;
}> {
  if (!isRedisConfigured()) {
    return { promoted: 0, processed: 0, failed: 0 };
  }

  let promoted = 0;
  let processed = 0;
  let failed = 0;

  // 1. Promote ready delayed jobs back into pending queue
  const now = Date.now();
  const ready = await redisZRangeByScore(DELAYED_KEY, 0, now, maxJobs);
  if (ready?.length) {
    for (const raw of ready) {
      const removed = await redisZRem(DELAYED_KEY, raw);
      if (removed > 0) {
        await redisLPush(PENDING_KEY, raw);
        promoted += 1;
      }
    }
  }

  // 2. Pop and execute up to maxJobs from pending queue
  for (let i = 0; i < maxJobs; i++) {
    const raw = await redisRPop(PENDING_KEY);
    if (!raw) break;
    let job: QueuedJob;
    try {
      job = JSON.parse(raw) as QueuedJob;
    } catch {
      continue;
    }
    const res = await executeJob(job);
    if (res.ok) processed += 1;
    else failed += 1;
  }

  return { promoted, processed, failed };
}

export async function getJobQueueStats(): Promise<{
  backend: "redis" | "after";
  pending: number;
  delayed: number;
  dlq: number;
  enqueued: number;
  processed: number;
  failed: number;
  lastRunAt: string | null;
}> {
  const s = stats();
  if (!isRedisConfigured()) {
    return {
      backend: "after",
      pending: 0,
      delayed: 0,
      dlq: 0,
      ...s,
    };
  }
  const [pending, delayed, dlq] = await Promise.all([
    redisLLen(PENDING_KEY),
    redisZCard(DELAYED_KEY),
    redisLLen(DLQ_KEY),
  ]);
  return {
    backend: "redis",
    pending: pending ?? 0,
    delayed: delayed ?? 0,
    dlq: dlq ?? 0,
    ...s,
  };
}
