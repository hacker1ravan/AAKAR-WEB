import { logger } from "./logger";
import { withTimeout } from "./timeout";

export type BreakerState = "CLOSED" | "OPEN" | "HALF_OPEN";

export type CircuitBreakerOptions = {
  failureThreshold?: number;
  cooldownMs?: number;
  successThreshold?: number;
  timeoutMs?: number;
  isFailure?: (err: unknown) => boolean;
};

export type CircuitBreakerSnapshot = {
  name: string;
  state: BreakerState;
  failures: number;
  successes: number;
  openedAt: string | null;
  lastError: string | null;
  nextAttemptInMs: number;
};

export class CircuitOpenError extends Error {
  readonly status = 503;
  readonly service: string;
  readonly retryAfterSec: number;

  constructor(service: string, retryAfterMs: number) {
    const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
    super(`Service "${service}" is temporarily unavailable. Retry in ${retryAfterSec}s.`);
    this.name = "CircuitOpenError";
    this.service = service;
    this.retryAfterSec = retryAfterSec;
  }
}

type BreakerBucket = {
  state: BreakerState;
  failures: number;
  successes: number;
  openedAtMs: number;
  lastFailureMs: number;
  lastError: string | null;
  opts: Required<Omit<CircuitBreakerOptions, "timeoutMs" | "isFailure">> & {
    timeoutMs?: number;
    isFailure?: (err: unknown) => boolean;
  };
};

const g = globalThis as unknown as {
  __aakarBreakers?: Map<string, BreakerBucket>;
};

function store(): Map<string, BreakerBucket> {
  if (!g.__aakarBreakers) g.__aakarBreakers = new Map();
  return g.__aakarBreakers;
}

function getBucket(name: string, opts?: CircuitBreakerOptions): BreakerBucket {
  const map = store();
  let b = map.get(name);
  if (!b) {
    b = {
      state: "CLOSED",
      failures: 0,
      successes: 0,
      openedAtMs: 0,
      lastFailureMs: 0,
      lastError: null,
      opts: {
        failureThreshold: opts?.failureThreshold ?? 5,
        cooldownMs: opts?.cooldownMs ?? 30_000,
        successThreshold: opts?.successThreshold ?? 2,
        timeoutMs: opts?.timeoutMs,
        isFailure: opts?.isFailure,
      },
    };
    map.set(name, b);
  } else if (opts) {
    if (opts.failureThreshold !== undefined) b.opts.failureThreshold = opts.failureThreshold;
    if (opts.cooldownMs !== undefined) b.opts.cooldownMs = opts.cooldownMs;
    if (opts.successThreshold !== undefined) b.opts.successThreshold = opts.successThreshold;
    if (opts.timeoutMs !== undefined) b.opts.timeoutMs = opts.timeoutMs;
    if (opts.isFailure !== undefined) b.opts.isFailure = opts.isFailure;
  }
  return b;
}

function currentState(b: BreakerBucket): BreakerState {
  if (b.state === "OPEN") {
    if (Date.now() - b.openedAtMs >= b.opts.cooldownMs) {
      b.state = "HALF_OPEN";
      b.successes = 0;
    }
  }
  return b.state;
}

export function isCircuitOpen(name: string): boolean {
  const b = store().get(name);
  if (!b) return false;
  return currentState(b) === "OPEN";
}

export function getCircuitBreakerSnapshots(): CircuitBreakerSnapshot[] {
  const out: CircuitBreakerSnapshot[] = [];
  for (const [name, b] of store().entries()) {
    const state = currentState(b);
    const nextAttemptInMs = state === "OPEN" ? Math.max(0, b.opts.cooldownMs - (Date.now() - b.openedAtMs)) : 0;
    out.push({
      name,
      state,
      failures: b.failures,
      successes: b.successes,
      openedAt: b.openedAtMs ? new Date(b.openedAtMs).toISOString() : null,
      lastError: b.lastError,
      nextAttemptInMs,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function resetCircuitBreaker(name: string) {
  const b = store().get(name);
  if (!b) return;
  b.state = "CLOSED";
  b.failures = 0;
  b.successes = 0;
  b.openedAtMs = 0;
  b.lastError = null;
}

export async function withCircuitBreaker<T>(
  name: string,
  fn: () => Promise<T>,
  opts?: CircuitBreakerOptions
): Promise<T> {
  const b = getBucket(name, opts);
  const state = currentState(b);

  if (state === "OPEN") {
    const remaining = Math.max(1000, b.opts.cooldownMs - (Date.now() - b.openedAtMs));
    logger.warn("Circuit breaker open; fast-failing call", { dependency: name, retryAfterMs: remaining });
    throw new CircuitOpenError(name, remaining);
  }

  try {
    const call = b.opts.timeoutMs ? withTimeout(fn(), b.opts.timeoutMs, name) : fn();
    const res = await call;

    if (b.state === "HALF_OPEN") {
      b.successes += 1;
      if (b.successes >= b.opts.successThreshold) {
        b.state = "CLOSED";
        b.failures = 0;
        b.successes = 0;
        b.openedAtMs = 0;
        logger.info("Circuit breaker closed after recovery", { dependency: name });
      }
    } else if (b.failures > 0) {
      b.failures = 0;
    }
    return res;
  } catch (err) {
    const countsAsFailure = b.opts.isFailure ? b.opts.isFailure(err) : true;
    if (countsAsFailure) {
      b.lastFailureMs = Date.now();
      b.lastError = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
      if (b.state === "HALF_OPEN") {
        b.state = "OPEN";
        b.openedAtMs = Date.now();
        b.failures = b.opts.failureThreshold;
        logger.error("Circuit breaker re-opened on half-open probe failure", { dependency: name, error: b.lastError });
      } else {
        b.failures += 1;
        if (b.failures >= b.opts.failureThreshold) {
          b.state = "OPEN";
          b.openedAtMs = Date.now();
          logger.error("Circuit breaker tripped to OPEN", {
            dependency: name,
            failures: b.failures,
            cooldownMs: b.opts.cooldownMs,
            error: b.lastError,
          });
        }
      }
    }
    throw err;
  }
}
