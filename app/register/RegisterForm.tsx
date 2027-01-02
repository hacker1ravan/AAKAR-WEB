"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/fetcher";
import { FormMessage } from "@/components/ui/fields";
import { toast } from "@/components/ToastProvider";
import TurnstileWidget, { captchaConfigured } from "@/components/TurnstileWidget";

export default function RegisterForm({ initialEmail }: { initialEmail: string }) {
  const [form, setForm] = useState({ name: "", email: initialEmail, password: "", website: "" });
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const submitLock = useRef(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitLock.current) return;
    if (captchaConfigured && !captchaToken) {
      const m = "Please complete the verification check.";
      setError(m);
      toast.error("Verification needed", m);
      return;
    }
    submitLock.current = true;
    setLoading(true);
    setError("");
    try {
      await api("/api/auth/register", "POST", { ...form, captchaToken });
      setSent(true);
      toast.success("Account created!", `Confirmation link sent to ${form.email}`);
    } catch (err: any) {
      const m = err.message || "Something went wrong";
      setError(m);
      toast.error("Registration failed", m);
    } finally {
      submitLock.current = false;
      setResetKey((k) => k + 1);
      setLoading(false);
    }
  }

  async function resend() {
    if (resending) return;
    setResending(true);
    try {
      await api("/api/auth/resend-verification", "POST", { email: form.email });
      setNote("Sent again. It can take a minute to arrive.");
      toast.success("Verification email sent", "Check your inbox and spam folder.");
    } catch (err: any) {
      setNote(err.message);
      toast.error("Could not resend email", err.message);
    } finally {
      setResending(false);
    }
  }

  if (sent)
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-sm space-y-4 surface p-6">
          <h1 className="font-serif text-3xl font-semibold tracking-tight">Check your email</h1>
          <p className="text-sm">
            We sent a confirmation link to <b>{form.email}</b>. Open it to finish creating your account, then log in.
            Look in your spam folder if you do not see it.
          </p>
          <FormMessage msg={note} />
          <button type="button" disabled={resending} className="btn btn-link btn-sm" onClick={resend}>
            {resending ? "Sending..." : "Send the email again"}
          </button>
          <p className="text-sm"><Link href="/login" className="underline">Go to login</Link></p>
        </div>
      </main>
    );

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 surface p-6">
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Create account</h1>
        <FormMessage msg={error} status="error" />
        <label className="block text-sm font-medium text-[var(--ink)]">
          Name
          <input className="input mt-1" autoComplete="name"
            value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </label>
        <label className="block text-sm font-medium text-[var(--ink)]">
          Email
          <input className="input mt-1" type="email" autoComplete="email"
            value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </label>
        <label className="block text-sm font-medium text-[var(--ink)]">
          Password <span className="font-normal text-[var(--muted)]">(min 8 characters)</span>
          <input className="input mt-1" type="password" autoComplete="new-password"
            value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })}
            minLength={8} required />
        </label>
        <input className="hidden" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website}
          onChange={(e) => setForm({ ...form, website: e.target.value })} />
        <TurnstileWidget onToken={setCaptchaToken} resetKey={resetKey} />
        <button disabled={loading} className="btn btn-dark btn-block">
          {loading ? "Creating..." : "Register"}
        </button>
        <p className="text-sm">Have an account? <Link href="/login" className="underline">Login</Link></p>
      </form>
    </main>
  );
}
