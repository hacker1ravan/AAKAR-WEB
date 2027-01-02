"use client";
import { FormMessage } from "@/components/ui/fields";
import { useRef, useState } from "react";
import { api } from "@/lib/fetcher";
import { toast } from "./ToastProvider";

export default function PincodeCheck() {
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function check() {
    if (inFlight.current || pin.length !== 6) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const r = await api(`/api/pincode?pin=${pin}`);
      const txt = r.deliverable
        ? `Delivery available${r.codAllowed ? " · Cash on Delivery available" : ""}`
        : "Sorry, we do not deliver here yet";
      setMsg(txt);
      if (r.deliverable) {
        toast.success(`Deliverable to ${pin}`, r.codAllowed ? "Cash on Delivery available" : undefined, { dedupeKey: "pin-check" });
      } else {
        toast.warn(`Not deliverable to ${pin}`, "Sorry, we do not deliver here yet", { dedupeKey: "pin-check" });
      }
    } catch (e: any) {
      setMsg(e.message);
      toast.error("Delivery check failed", e.message, { dedupeKey: "pin-check" });
    }
    finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1 text-sm">
      <div className="flex gap-2">
        <input inputMode="numeric" maxLength={6} placeholder="Pincode" aria-label="Pincode" className="input w-36"
          value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
        <button type="button" disabled={busy || pin.length !== 6} className="btn btn-outline" onClick={check}>
          {busy ? "Checking..." : "Check delivery"}
        </button>
      </div>
      <FormMessage msg={msg} />
    </div>
  );
}
