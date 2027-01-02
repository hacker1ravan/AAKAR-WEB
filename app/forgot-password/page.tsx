"use client";
import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/fetcher";
import { useForm, useAction } from "@/lib/hooks";
import { FormMessage, TextField, SubmitButton } from "@/components/ui/fields";
import TurnstileWidget, { captchaConfigured } from "@/components/TurnstileWidget";

export default function ForgotPassword() {
  const { values, setValues, field } = useForm({ email: "", website: "" });
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const { run, loading, msg, status } = useAction();

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <form
        className="w-full max-w-sm space-y-4 border p-6 rounded-lg"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            async () => {
              if (captchaConfigured && !captchaToken) throw new Error("Please complete the verification check.");
              try {
                await api("/api/auth/forgot-password", "POST", { ...values, captchaToken });
              } finally {
                setResetKey((k) => k + 1);
              }
            },
            "If that email is registered, we have sent a reset link. Check your inbox and spam folder."
          );
        }}
      >
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Forgot password</h1>
        <p className="text-sm">Enter your email and we will send you a link to reset your password.</p>
        <TextField label="Email" type="email" required {...field("email")} />
        <input className="hidden" tabIndex={-1} autoComplete="off" aria-hidden="true" value={values.website}
          onChange={(e) => setValues((p) => ({ ...p, website: e.target.value }))} />
        <TurnstileWidget onToken={setCaptchaToken} resetKey={resetKey} />
        <FormMessage msg={msg} status={status} />
        <SubmitButton loading={loading}>Send reset link</SubmitButton>
        <p className="text-sm"><Link href="/login" className="underline">Back to login</Link></p>
      </form>
    </main>
  );
}
