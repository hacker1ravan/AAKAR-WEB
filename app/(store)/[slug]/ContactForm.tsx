"use client";
import { useState } from "react";
import { api } from "@/lib/fetcher";
import { useForm, useAction } from "@/lib/hooks";
import { FormMessage, TextField, SubmitButton } from "@/components/ui/fields";
import TurnstileWidget, { captchaConfigured } from "@/components/TurnstileWidget";

export default function ContactForm() {
  const { values: v, setValues, field } = useForm({ name: "", email: "", message: "", website: "" });
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const { run, loading, msg, status } = useAction();

  return (
    <form
      className="border rounded p-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          if (captchaConfigured && !captchaToken) throw new Error("Please complete the verification check.");
          try {
            await api("/api/contact", "POST", { ...v, captchaToken });
            setValues({ name: "", email: "", message: "", website: "" });
          } finally {
            setResetKey((k) => k + 1);
          }
        }, "Thank you! We will reply soon.");
      }}
    >
      <h2 className="font-semibold">Send us a message</h2>
      <TextField label="Name" required {...field("name")} />
      <TextField label="Email" type="email" required {...field("email")} />
      <TextField label="Message" rows={4} required {...field("message")} />
      {/* hidden spam trap: real users never fill this */}
      <input className="hidden" tabIndex={-1} autoComplete="off" aria-hidden="true" value={v.website}
        onChange={(e) => setValues((p) => ({ ...p, website: e.target.value }))} />
      <TurnstileWidget onToken={setCaptchaToken} resetKey={resetKey} />
      <FormMessage msg={msg} status={status} />
      <SubmitButton loading={loading}>Send</SubmitButton>
    </form>
  );
}
