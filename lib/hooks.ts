"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "@/components/ToastProvider";

export function useDebouncedValue<T>(value: T, delayMs = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

export function useForm<T extends Record<string, any>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const field = <K extends keyof T>(k: K) => ({
    value: values[k],
    onChange: (v: T[K]) => setValues((p) => ({ ...p, [k]: v })),
  });
  return { values, setValues, field };
}

export function useAction(opts?: { toast?: boolean }) {
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");
  const [status, setStatus] = useState<"" | "ok" | "error">("");
  const inFlight = useRef(false);
  async function run(fn: () => Promise<any>, success = "Saved!") {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setMsg("");
    setStatus("");
    try {
      await fn();
      setMsg(success);
      setStatus("ok");
      if (opts?.toast !== false && success) {
        toast.success(success);
      }
    } catch (e: unknown) {
      const errMsg = e instanceof Error ? e.message : String(e || "Request failed");
      setMsg(errMsg);
      setStatus("error");
      if (opts?.toast !== false) {
        toast.error("Action failed", errMsg);
      }
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }
  return { run, loading, msg, status };
}
