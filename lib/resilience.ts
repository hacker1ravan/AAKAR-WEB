import { logger } from "./logger";

export type RollbackAction = {
  label: string;
  undo: () => Promise<void> | void;
};

// Compensating rollback stack (saga pattern): runs undo actions in reverse LIFO order if a workflow aborts.
export class RollbackStack {
  private readonly actions: RollbackAction[] = [];

  add(label: string, undo: () => Promise<void> | void) {
    this.actions.push({ label, undo });
  }

  get size() {
    return this.actions.length;
  }

  async rollbackAll(cause: unknown): Promise<{ rolledBack: string[]; failed: string[] }> {
    const rolledBack: string[] = [];
    const failed: string[] = [];
    const errMsg = cause instanceof Error ? cause.message : String(cause);

    while (this.actions.length > 0) {
      const step = this.actions.pop()!;
      try {
        await step.undo();
        rolledBack.push(step.label);
      } catch (undoErr) {
        failed.push(step.label);
        logger.error("Compensating rollback step failed", { step: step.label, cause: errMsg, error: undoErr });
      }
    }

    if (rolledBack.length > 0) {
      logger.warn("Executed automated compensating rollback", { rolledBack, failed, cause: errMsg });
    }
    return { rolledBack, failed };
  }
}

export async function withRollback<T>(
  operation: string,
  fn: (rollback: RollbackStack) => Promise<T>
): Promise<T> {
  const stack = new RollbackStack();
  try {
    return await fn(stack);
  } catch (err) {
    if (stack.size > 0) {
      await stack.rollbackAll(err);
    } else {
      logger.debug("Operation failed without compensating steps", { operation, error: err });
    }
    throw err;
  }
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  opts: {
    retries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    shouldRetry?: (err: unknown, attempt: number) => boolean;
  } = {}
): Promise<T> {
  const retries = Math.max(0, Math.min(6, opts.retries ?? 2));
  const baseDelayMs = Math.max(10, opts.baseDelayMs ?? 80);
  const maxDelayMs = Math.max(baseDelayMs, opts.maxDelayMs ?? 2000);

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const canRetry =
        attempt < retries && (opts.shouldRetry ? opts.shouldRetry(err, attempt) : isTransientError(err));
      if (!canRetry) break;
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const jitter = Math.floor(Math.random() * Math.max(10, exp * 0.3));
      await new Promise((r) => setTimeout(r, exp + jitter));
    }
  }
  throw lastErr;
}

export function isTransientError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; status?: unknown; message?: unknown };
  const code = String(e.code ?? "");
  if (["P2034", "ECONNRESET", "ETIMEDOUT", "EPIPE", "EAI_AGAIN"].includes(code)) return true;
  const status = Number(e.status ?? 0);
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  return /deadlock|serialization|timed?\s*out|econnreset/i.test(String(e.message ?? ""));
}
