"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/fetcher";

export function PackOrderButton({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function markProcessing() {
    setBusy(true);
    setErr("");
    try {
      await api(`/api/admin/orders/${orderId}`, "PUT", {
        status: "processing",
        note: "Marked as packing from Daily Alerts",
        courier: "",
        trackingNumber: "",
        trackingUrl: "",
        notify: false,
      });
      router.refresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={markProcessing}>
        {busy ? "Saving..." : "Start packing"}
      </button>
      {err && <span className="text-xs text-[var(--danger)]">{err}</span>}
    </span>
  );
}

export function ReviewModerateButtons({ reviewId }: { reviewId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "approved" | "rejected">("");
  const [err, setErr] = useState("");

  async function update(status: "approved" | "rejected") {
    setBusy(status);
    setErr("");
    try {
      await api(`/api/admin/reviews/${reviewId}`, "PUT", { status });
      router.refresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" className="btn btn-dark btn-sm" disabled={!!busy} onClick={() => update("approved")}>
        {busy === "approved" ? "..." : "Approve"}
      </button>
      <button type="button" className="btn btn-danger btn-sm" disabled={!!busy} onClick={() => update("rejected")}>
        {busy === "rejected" ? "..." : "Reject"}
      </button>
      {err && <span className="text-xs text-[var(--danger)]">{err}</span>}
    </div>
  );
}

export function QuickRestockControl({ variantId, currentStock }: { variantId: string; currentStock: number }) {
  const router = useRouter();
  const [val, setVal] = useState(String(currentStock));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const parsed = Math.max(0, Math.floor(Number(val) || 0));
  const dirty = parsed !== currentStock;

  async function save(nextStock: number) {
    setBusy(true);
    setErr("");
    try {
      await api(`/api/admin/variants/${variantId}`, "PUT", { stock: Math.max(0, Math.floor(nextStock)) });
      setVal(String(Math.max(0, Math.floor(nextStock))));
      router.refresh();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        className="btn btn-outline btn-sm"
        disabled={busy}
        title="Add 10 units"
        onClick={() => save(currentStock + 10)}
      >
        +10
      </button>
      <input
        type="number"
        min={0}
        className="input w-16 !py-1 text-xs"
        aria-label="New stock quantity"
        value={val}
        onChange={(e) => setVal(e.target.value)}
      />
      {dirty && (
        <button type="button" className="btn btn-dark btn-sm" disabled={busy} onClick={() => save(parsed)}>
          {busy ? "..." : "Save"}
        </button>
      )}
      {err && <span className="text-xs text-[var(--danger)]">{err}</span>}
    </div>
  );
}
