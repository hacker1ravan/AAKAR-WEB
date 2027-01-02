"use client";
import { useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/fetcher";
import { FormMessage } from "@/components/ui/fields";
import { startNavigationFeedback } from "@/components/NavigationFeedback";
import { toast } from "@/components/ToastProvider";
import TurnstileWidget, { captchaConfigured } from "@/components/TurnstileWidget";

export default function LoginForm({ next, verified }: { next: string; verified: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState("");
  const [notVerified, setNotVerified] = useState(false);
  const [info, setInfo] = useState(verified ? "Your email is confirmed. You can log in now." : "");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const submitLock = useRef(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitLock.current) return;
    if (!needCode && captchaConfigured && !captchaToken) {
      const m = "Please complete the verification check.";
      setError(m);
      toast.error("Verification needed", m);
      return;
    }
    submitLock.current = true;
    setLoading(true);
    setError("");
    setInfo("");
    setNotVerified(false);
    let res;
    try {
      res = await signIn("credentials", {
        email,
        password,
        code: needCode ? code : "",
        captchaToken: needCode ? "" : captchaToken,
        redirect: false,
      });
    } catch {
      const m = "Could not reach the server. Please try again.";
      setError(m);
      toast.error("Connection error", m);
      return;
    } finally {
      submitLock.current = false;
      if (!needCode) setResetKey((k) => k + 1);
      setLoading(false);
    }
    if (res?.error === "EMAIL_NOT_VERIFIED") {
      const m = "Please confirm your email first. We sent you a link when you registered.";
      setNotVerified(true);
      toast.warn("Email confirmation required", m);
      return setError(m);
    }
    if (res?.error === "TWO_FACTOR_REQUIRED") {
      const m = "Enter the 6-digit code from your authenticator app. If you lost your phone, use a backup code.";
      setNeedCode(true);
      toast.info("Two-factor authentication", "Enter the 6-digit code from your authenticator app.");
      return setInfo(m);
    }
    if (res?.error === "TWO_FACTOR_INVALID") {
      const m = "That code is not correct. Try the newest code, or a backup code.";
      toast.error("Invalid 2FA code", m);
      return setError(m);
    }
    if (res?.error) {
      const m = res.error === "CredentialsSignin" ? "Invalid email or password" : res.error;
      toast.error("Sign in failed", m);
      return setError(m);
    }
    toast.success("Signed in", "Welcome back!");
    startNavigationFeedback(next);
    router.push(next);
    router.refresh();
  }

  async function resend() {
    if (resending) return;
    setResending(true);
    try {
      await api("/api/auth/resend-verification", "POST", { email });
      const m = "If this email needs confirming, we have sent a new link. Check your inbox and spam folder.";
      setInfo(m);
      setError("");
      setNotVerified(false);
      toast.success("Verification email sent", "Check your inbox and spam folder.");
    } catch (e: any) {
      setError(e.message);
      toast.error("Could not resend email", e.message);
    } finally {
      setResending(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 surface p-6">
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Login</h1>
        <FormMessage msg={info} status="ok" />
        <FormMessage msg={error} status="error" />
        {notVerified && (
          <button type="button" disabled={resending} className="btn btn-link btn-sm" onClick={resend}>
            {resending ? "Sending..." : "Send the confirmation email again"}
          </button>
        )}
        <label className="block text-sm font-medium text-[var(--ink)]">
          Email
          <input className="input mt-1" type="email" autoComplete="email"
            value={email} onChange={(e) => setEmail(e.target.value)} readOnly={needCode} required />
        </label>
        <label className="block text-sm font-medium text-[var(--ink)]">
          Password
          <input className="input mt-1" type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} readOnly={needCode} required />
        </label>
        {!needCode && <TurnstileWidget onToken={setCaptchaToken} resetKey={resetKey} />}
        {needCode && (
          <div className="space-y-2">
            <label className="block text-sm font-medium text-[var(--ink)]">
              Two-factor code
              <input className="input mt-1 tracking-widest" inputMode="text" autoComplete="one-time-code" autoFocus
                placeholder="123456 or backup code"
                value={code} onChange={(e) => setCode(e.target.value)} required />
            </label>
            <button
              type="button"
              className="btn btn-link btn-sm"
              onClick={() => { setNeedCode(false); setCode(""); setError(""); setInfo(""); setResetKey((k) => k + 1); }}
            >
              Use a different account
            </button>
          </div>
        )}
        <p className="text-sm"><Link href="/forgot-password" className="underline">Forgot password?</Link></p>
        <button disabled={loading} className="btn btn-dark btn-block">
          {loading ? "Signing in..." : needCode ? "Verify and log in" : "Login"}
        </button>
        <p className="text-sm">No account? <Link href="/register" className="underline">Register</Link></p>
      </form>
    </main>
  );
}
