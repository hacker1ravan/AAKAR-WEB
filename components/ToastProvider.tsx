"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { cld } from "@/lib/img";

export type ToastTone = "ok" | "error" | "warn" | "info";

export type ToastAction = {
  label: string;
  href?: string;
  onClick?: () => void;
};

export type ToastInput = {
  id?: string;
  dedupeKey?: string;
  tone?: ToastTone;
  title: string;
  message?: string;
  image?: string;
  action?: ToastAction;
  durationMs?: number;
};

type ToastItem = ToastInput & {
  id: string;
  tone: ToastTone;
  durationMs: number;
  createdAt: number;
  rev: number;
};

const MAX_VISIBLE = 3;
const DEFAULT_DURATION_MS = 4200;
const ERROR_DURATION_MS = 6000;

type Listener = (event: { type: "show"; toast: ToastInput } | { type: "dismiss"; id: string }) => void;
const listeners = new Set<Listener>();
const pendingQueue: ToastInput[] = [];

function genId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `t-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function showToast(input: ToastInput | string): string {
  const payload: ToastInput = typeof input === "string" ? { title: input } : input;
  const id = payload.id || genId();
  const normalized: ToastInput = { ...payload, id };

  if (typeof window === "undefined") return id;
  if (listeners.size === 0) {
    pendingQueue.push(normalized);
    if (pendingQueue.length > 5) pendingQueue.shift();
    return id;
  }
  for (const fn of listeners) fn({ type: "show", toast: normalized });
  return id;
}

export function dismissToast(id: string) {
  if (typeof window === "undefined") return;
  for (const fn of listeners) fn({ type: "dismiss", id });
}

type ToastOpts = Omit<ToastInput, "tone" | "title" | "message">;

export const toast = {
  show: showToast,
  dismiss: dismissToast,
  success(title: string, message?: string, opts?: ToastOpts) {
    return showToast({ ...opts, tone: "ok", title, message });
  },
  error(title: string, message?: string, opts?: ToastOpts) {
    return showToast({ ...opts, tone: "error", title, message, durationMs: opts?.durationMs ?? ERROR_DURATION_MS });
  },
  warn(title: string, message?: string, opts?: ToastOpts) {
    return showToast({ ...opts, tone: "warn", title, message, durationMs: opts?.durationMs ?? 5200 });
  },
  info(title: string, message?: string, opts?: ToastOpts) {
    return showToast({ ...opts, tone: "info", title, message });
  },
  cart(opts: Omit<ToastInput, "tone"> & { title?: string }) {
    return showToast({
      durationMs: 4600,
      ...opts,
      tone: "ok",
      title: opts.title ?? "Added to cart",
    });
  },
};

type ToastContextValue = {
  showToast: typeof showToast;
  dismissToast: typeof dismissToast;
};

const ToastContext = createContext<ToastContextValue>({ showToast, dismissToast });
export const useToast = () => useContext(ToastContext);

function ToneIcon({ tone }: { tone: ToastTone }) {
  const base = "grid h-8 w-8 shrink-0 place-items-center rounded-full";
  if (tone === "ok") {
    return (
      <span className={`${base} bg-[color-mix(in_oklab,var(--ok)_12%,transparent)] text-[var(--ok)]`} aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
    );
  }
  if (tone === "error") {
    return (
      <span className={`${base} bg-[color-mix(in_oklab,var(--danger)_12%,transparent)] text-[var(--danger)]`} aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5M12 16.5h.01" />
        </svg>
      </span>
    );
  }
  if (tone === "warn") {
    return (
      <span className={`${base} bg-[color-mix(in_oklab,var(--warn)_14%,transparent)] text-[var(--warn)]`} aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.3 3.9 1.8 18.2A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          <path d="M12 9v4M12 17h.01" />
        </svg>
      </span>
    );
  }
  return (
    <span className={`${base} bg-[color-mix(in_oklab,var(--accent)_15%,transparent)] text-[var(--accent)]`} aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 16v-4M12 8h.01" />
      </svg>
    </span>
  );
}

function toneAccentVar(tone: ToastTone) {
  if (tone === "ok") return "var(--ok)";
  if (tone === "error") return "var(--danger)";
  if (tone === "warn") return "var(--warn)";
  return "var(--accent)";
}

function ToastCard({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(item.durationMs);
  const startedRef = useRef(Date.now());
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const schedule = useCallback(
    (ms: number) => {
      clearTimer();
      if (ms <= 0) {
        onDismiss(item.id);
        return;
      }
      startedRef.current = Date.now();
      timerRef.current = window.setTimeout(() => {
        onDismiss(item.id);
      }, ms);
    },
    [clearTimer, item.id, onDismiss]
  );

  useEffect(() => {
    remainingRef.current = item.durationMs;
    if (!paused) schedule(item.durationMs);
    return clearTimer;
  }, [item.rev, item.durationMs, paused, schedule, clearTimer]);

  const handlePause = () => {
    if (paused) return;
    setPaused(true);
    const elapsed = Date.now() - startedRef.current;
    remainingRef.current = Math.max(400, remainingRef.current - elapsed);
    clearTimer();
  };

  const handleResume = () => {
    if (!paused) return;
    setPaused(false);
    schedule(remainingRef.current);
  };

  const isError = item.tone === "error";

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      aria-atomic="true"
      onMouseEnter={handlePause}
      onMouseLeave={handleResume}
      onFocusCapture={handlePause}
      onBlurCapture={handleResume}
      className="toast-card pointer-events-auto relative overflow-hidden rounded-[var(--radius)] border border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)] shadow-[var(--shadow-lg)]"
    >
      <div className="flex items-start gap-3 p-3.5 pr-2.5">
        {item.image ? (
          <img
            src={cld(item.image, 140)}
            alt=""
            width={44}
            height={56}
            className="h-14 w-11 shrink-0 rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--surface-2)] object-cover"
          />
        ) : (
          <ToneIcon tone={item.tone} />
        )}

        <div className="min-w-0 flex-1 space-y-0.5 pt-0.5">
          <p className="text-sm font-semibold leading-snug text-[var(--ink)]">{item.title}</p>
          {item.message && (
            <p className="line-clamp-2 text-xs leading-relaxed text-[var(--ink-soft)]">{item.message}</p>
          )}
          {item.action && (
            <div className="pt-1.5">
              {item.action.href ? (
                <Link
                  href={item.action.href}
                  onClick={() => onDismiss(item.id)}
                  className="btn-link inline-flex items-center text-xs font-semibold text-[var(--accent)]"
                >
                  {item.action.label}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const cb = item.action?.onClick;
                    onDismiss(item.id);
                    cb?.();
                  }}
                  className="btn-link inline-flex items-center text-xs font-semibold text-[var(--accent)]"
                >
                  {item.action.label}
                </button>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onDismiss(item.id)}
          aria-label="Dismiss notification"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-sm)] text-[var(--muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div
        key={item.rev}
        aria-hidden="true"
        className="toast-progress"
        style={{
          backgroundColor: toneAccentVar(item.tone),
          animationDuration: `${item.durationMs}ms`,
          animationPlayState: paused ? "paused" : "running",
        }}
      />
    </div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [mounted, setMounted] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback((input: ToastInput) => {
    const id = input.id || genId();
    const tone: ToastTone = input.tone ?? "info";
    const durationMs = input.durationMs ?? (tone === "error" ? ERROR_DURATION_MS : DEFAULT_DURATION_MS);

    setToasts((prev) => {
      if (input.dedupeKey) {
        const idx = prev.findIndex((t) => t.dedupeKey === input.dedupeKey);
        if (idx !== -1) {
          const updated: ToastItem = {
            ...input,
            id: prev[idx].id,
            tone,
            durationMs,
            createdAt: Date.now(),
            rev: prev[idx].rev + 1,
          };
          const without = prev.filter((_, i) => i !== idx);
          return [...without, updated].slice(-MAX_VISIBLE);
        }
      }
      const next: ToastItem = {
        ...input,
        id,
        tone,
        durationMs,
        createdAt: Date.now(),
        rev: 1,
      };
      return [...prev, next].slice(-MAX_VISIBLE);
    });
  }, []);

  useEffect(() => {
    setMounted(true);
    const handler: Listener = (ev) => {
      if (ev.type === "show") push(ev.toast);
      else dismiss(ev.id);
    };
    listeners.add(handler);
    if (pendingQueue.length > 0) {
      const queued = pendingQueue.splice(0, pendingQueue.length);
      for (const item of queued) push(item);
    }
    return () => {
      listeners.delete(handler);
    };
  }, [push, dismiss]);

  // Promote toast stack into the native Top Layer when Popover API is available.
  useEffect(() => {
    const el = hostRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el || typeof el.showPopover !== "function") return;
    try {
      if (toasts.length > 0) {
        if (!el.matches?.(":popover-open")) el.showPopover();
      } else if (el.matches?.(":popover-open")) {
        el.hidePopover();
      }
    } catch {}
  }, [toasts.length]);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      {children}
      {mounted &&
        createPortal(
          <div
            ref={hostRef}
            {...({ popover: "manual" } as Record<string, string>)}
            aria-label="Notifications"
            className="toast-viewport"
          >
            {toasts.map((item) => (
              <ToastCard key={item.id} item={item} onDismiss={dismiss} />
            ))}
          </div>,
          document.body
        )}
    </ToastContext.Provider>
  );
}
