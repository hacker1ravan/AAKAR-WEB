"use client";
import { useRef } from "react";
import { useRouter } from "next/navigation";
import { api, newIdempotencyKey } from "@/lib/fetcher";
import { useForm, useAction } from "@/lib/hooks";
import { FormMessage, TextField, SubmitButton } from "@/components/ui/fields";

export default function ReturnForm({ orderId }: { orderId: string }) {
  const router = useRouter();
  const { values, field } = useForm({ orderId, reason: "", details: "" });
  const { run, loading, msg, status } = useAction();
  const idemRef = useRef<{ sig: string; key: string } | null>(null);

  return (
    <form
      className="surface p-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const sig = JSON.stringify(values);
        if (!idemRef.current || idemRef.current.sig !== sig) {
          idemRef.current = { sig, key: newIdempotencyKey() };
        }
        const key = idemRef.current.key;
        run(async () => {
          await api("/api/returns", "POST", values, { idempotencyKey: key, timeoutMs: 12_000 });
          router.refresh();
        }, "Return requested!");
      }}
    >
      <h2 className="font-semibold">Request a return</h2>
      <TextField label="Reason (size, damaged, wrong item...)" required {...field("reason")} />
      <TextField label="Details" rows={3} {...field("details")} />
      <FormMessage msg={msg} status={status} />
      <SubmitButton loading={loading}>Submit request</SubmitButton>
    </form>
  );
}
