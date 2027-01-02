export class TimeoutError extends Error {
  readonly status = 504;
  readonly timeoutMs: number;
  readonly label: string;

  constructor(label: string, timeoutMs: number) {
    super(`${label} timed out after ${timeoutMs}ms`);
    this.name = "TimeoutError";
    this.label = label;
    this.timeoutMs = timeoutMs;
  }
}

// Races an async operation against an explicit deadline and cleans up timer handles deterministically.
export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label = "Operation"): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError(label, timeoutMs)), timeoutMs);
        if (typeof timer === "object" && timer !== null && "unref" in timer) {
          (timer as { unref?: () => void }).unref?.();
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// Merges an explicit millisecond timeout with an optional caller AbortSignal.
export function combinedTimeoutSignal(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
  const tSignal = AbortSignal.timeout(Math.max(100, timeoutMs));
  if (!callerSignal) return tSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([callerSignal, tSignal]);
  }
  return callerSignal;
}
