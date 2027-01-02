"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/fetcher";
import { fmtDateTime } from "@/lib/format";
import { FormMessage, Section } from "@/components/ui/fields";
import { toast } from "@/components/ToastProvider";

type Counts = Record<string, number>;

type AutoBackupHistory = {
  history: Array<{
    id: string;
    createdAt: string;
    scope: string;
    trigger?: string;
    checksumSha256?: string;
    compressedBytes?: number;
    uploadedToWebhook?: boolean;
    storedInRedis?: boolean;
  }>;
  latestRedisMeta: { exportedAt?: string; checksumSha256?: string; compressedBytes?: number } | null;
};

type BackupSummary = {
  fileName: string;
  fileSizeBytes: number;
  version?: number;
  scope?: string;
  exportedAt?: string;
  counts?: Counts;
};

const LABELS: [string, string][] = [
  ["siteSettings", "Site settings"],
  ["categories", "Categories"],
  ["products", "Products"],
  ["variants", "Variants (SKUs)"],
  ["banners", "Banners"],
  ["coupons", "Coupons"],
  ["pages", "CMS Pages"],
  ["users", "Users"],
  ["addresses", "Saved addresses"],
  ["orders", "Orders"],
  ["orderItems", "Order items"],
  ["orderEvents", "Order timeline events"],
  ["returnRequests", "Returns"],
  ["reviews", "Reviews"],
  ["wishlists", "Wishlists"],
  ["auditLogs", "Admin audit logs"],
];

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function BackupsClient() {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [auto, setAuto] = useState<AutoBackupHistory | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoMsg, setAutoMsg] = useState("");
  const [autoStatus, setAutoStatus] = useState<"" | "ok" | "error">("");
  const [maxBytes, setMaxBytes] = useState<number>(25 * 1024 * 1024);
  const [loadErr, setLoadErr] = useState("");

  // Export state
  const [exportScope, setExportScope] = useState<"full" | "catalog">("full");
  const [exportPassword, setExportPassword] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportMsg, setExportMsg] = useState("");
  const [exportStatus, setExportStatus] = useState<"" | "ok" | "error">("");

  // Restore state
  const [restoreJson, setRestoreJson] = useState<unknown | null>(null);
  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [restoreMode, setRestoreMode] = useState<"merge" | "replace">("merge");
  const [restoreConfirm, setRestoreConfirm] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState("");
  const [restoreStatus, setRestoreStatus] = useState<"" | "ok" | "error">("");

  const loadCounts = () =>
    api<{ counts: Counts; maxBytes: number; automated?: AutoBackupHistory }>("/api/admin/backup")
      .then((d) => {
        setCounts(d.counts);
        setMaxBytes(d.maxBytes);
        if (d.automated) setAuto(d.automated);
        setLoadErr("");
      })
      .catch((e: unknown) => setLoadErr(e instanceof Error ? e.message : "Could not load database summary"));

  const triggerAutomatedBackup = async () => {
    setAutoBusy(true);
    setAutoMsg("");
    setAutoStatus("");
    try {
      const res = await api<{ ok: boolean; summary: { checksumSha256: string; compressedBytes: number } }>(
        "/api/admin/backup",
        "POST",
        { action: "automated", scope: "full" },
        { timeoutMs: 28_000 }
      );
      await loadCounts();
      const m = `Automated snapshot stored (${fmtBytes(res.summary.compressedBytes)} gzip · SHA-256 ${res.summary.checksumSha256.slice(0, 12)}).`;
      setAutoMsg(m);
      setAutoStatus("ok");
      toast.success("Backup snapshot created", m);
    } catch (e: unknown) {
      const m = e instanceof Error ? e.message : "Automated snapshot failed";
      setAutoMsg(m);
      setAutoStatus("error");
      toast.error("Snapshot failed", m);
    } finally {
      setAutoBusy(false);
    }
  };

  useEffect(() => {
    loadCounts();
  }, []);

  async function handleExport(e: React.FormEvent) {
    e.preventDefault();
    setExportBusy(true);
    setExportMsg("");
    setExportStatus("");
    try {
      const res = await fetch("/api/admin/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: exportScope, password: exportPassword }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || "Export failed");
      }

      const disp = res.headers.get("Content-Disposition") || "";
      const match = disp.match(/filename="([^"]+)"/);
      const filename = match?.[1] || `aakar-backup-${exportScope}.json`;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportPassword("");
      const m = `Downloaded ${filename} (${fmtBytes(blob.size)}). Keep full snapshots encrypted or offline.`;
      setExportMsg(m);
      setExportStatus("ok");
      toast.success("Backup downloaded", `${filename} (${fmtBytes(blob.size)})`);
    } catch (err: unknown) {
      const m = err instanceof Error ? err.message : "Export failed";
      setExportMsg(m);
      setExportStatus("error");
      toast.error("Export failed", m);
    } finally {
      setExportBusy(false);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setRestoreMsg("");
    setRestoreStatus("");
    setRestoreJson(null);
    setSummary(null);
    if (!file) return;

    if (file.size > maxBytes) {
      const m = `File is ${fmtBytes(file.size)} — max supported web upload size is ${fmtBytes(maxBytes)}. Use the CLI restore script for larger snapshots.`;
      setRestoreMsg(m);
      setRestoreStatus("error");
      toast.error("Backup file too large", m);
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawCounts: Counts = {};
      if (parsed?.data && typeof parsed.data === "object") {
        for (const [k, v] of Object.entries(parsed.data)) {
          if (Array.isArray(v)) rawCounts[k] = v.length;
        }
      }
      setRestoreJson(parsed);
      setSummary({
        fileName: file.name,
        fileSizeBytes: file.size,
        version: parsed?.version,
        scope: parsed?.scope,
        exportedAt: parsed?.exportedAt,
        counts: rawCounts,
      });
      if (parsed?.scope === "catalog") {
        setRestoreMode("merge");
      }
    } catch {
      const m = "Could not read this file as valid JSON.";
      setRestoreMsg(m);
      setRestoreStatus("error");
      toast.error("Invalid backup file", m);
    }
  }

  async function handleRestore(e: React.FormEvent) {
    e.preventDefault();
    if (!restoreJson) {
      const m = "Select a valid backup JSON file first.";
      setRestoreMsg(m);
      setRestoreStatus("error");
      toast.warn("No backup selected", m);
      return;
    }
    setRestoreBusy(true);
    setRestoreMsg("");
    setRestoreStatus("");
    try {
      const res = await api<{ scope: string; mode: string; restored: Counts }>("/api/admin/backup/restore", "POST", {
        password: restorePassword,
        confirm: restoreConfirm.trim(),
        mode: restoreMode,
        backup: restoreJson,
      });
      setRestorePassword("");
      setRestoreConfirm("");
      await loadCounts();
      const totalRows = Object.values(res.restored).reduce((a, b) => a + b, 0);
      const m = `Restore complete (${res.scope} / ${res.mode} mode): ${totalRows} records processed cleanly. Refresh or sign in again if admin user records changed.`;
      setRestoreMsg(m);
      setRestoreStatus("ok");
      toast.success("Database restored", `${totalRows} records processed (${res.scope}/${res.mode})`);
    } catch (err: unknown) {
      const m = err instanceof Error ? err.message : "Restore failed";
      setRestoreMsg(m);
      setRestoreStatus("error");
      toast.error("Restore failed", m);
    } finally {
      setRestoreBusy(false);
    }
  }

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
      <div>
        <p className="eyebrow">Disaster Recovery</p>
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Backups &amp; Restore</h1>
        <p className="text-sm text-[var(--ink-soft)] mt-1">
          Export a snapshot of your store database or restore your exact catalog, orders, and customers after a crash or data loss.
        </p>
      </div>

      {/* Live Database Inventory */}
      <section className="surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h2 className="font-serif text-lg font-semibold">Live database records</h2>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadCounts}>
            Refresh counts
          </button>
        </div>
        {loadErr && <p className="text-sm text-[var(--danger)]">{loadErr}</p>}
        {counts ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-sm">
            {LABELS.map(([key, label]) => (
              <div key={key} className="rounded-[var(--radius-sm)] border border-[var(--line)] p-2.5">
                <p className="text-xs text-[var(--ink-soft)]">{label}</p>
                <p className="font-serif text-xl font-semibold tabular-nums">{counts[key] ?? 0}</p>
              </div>
            ))}
          </div>
        ) : !loadErr ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5" aria-busy="true" aria-live="polite">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="rounded-[var(--radius-sm)] border border-[var(--line)] p-2.5 space-y-1.5">
                <div className="skeleton h-3 w-20" />
                <div className="skeleton h-6 w-12" />
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* Automated Scheduled Backups + Rollback Protection */}
      <section className="surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <div>
            <h2 className="font-serif text-lg font-semibold">Automated Scheduled Backups</h2>
            <p className="text-xs text-[var(--ink-soft)]">
              Daily automated snapshots run via <code>/api/cron/backup</code> + <code>.github/workflows/backup.yml</code>. Destructive replace restores automatically capture a rollback snapshot first.
            </p>
          </div>
          <button type="button" className="btn btn-dark btn-sm" disabled={autoBusy} onClick={triggerAutomatedBackup}>
            {autoBusy ? "Snapshotting..." : "Run snapshot now"}
          </button>
        </div>
        <FormMessage msg={autoMsg} status={autoStatus} />
        {auto?.latestRedisMeta && (
          <p className="text-xs text-[var(--ink-soft)]">
            Latest Redis ring snapshot: <b>{auto.latestRedisMeta.exportedAt ? fmtDateTime(auto.latestRedisMeta.exportedAt) : "-"}</b>{" "}
            ({auto.latestRedisMeta.compressedBytes ? fmtBytes(auto.latestRedisMeta.compressedBytes) : "-"} gzip · SHA-256{" "}
            <code>{auto.latestRedisMeta.checksumSha256?.slice(0, 12) ?? "-"}</code>)
          </p>
        )}
        {auto && auto.history.length > 0 ? (
          <div className="grid gap-1.5 text-xs">
            {auto.history.slice(0, 4).map((h) => (
              <div key={h.id} className="flex flex-wrap justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--line)] px-3 py-2">
                <span>{fmtDateTime(h.createdAt)} · <b>{h.scope}</b> ({h.trigger ?? "cron"})</span>
                <span className="font-mono text-[var(--ink-soft)]">
                  {h.compressedBytes ? fmtBytes(h.compressedBytes) : ""} · {h.checksumSha256 ?? ""}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--ink-soft)]">No automated snapshots recorded yet. Click &ldquo;Run snapshot now&rdquo; or configure <code>CRON_SECRET</code>.</p>
        )}
      </section>

      {/* Download Backup + Restore Grid */}
      <div className="grid md:grid-cols-2 gap-4 items-start">
        <Section title="1. Download backup snapshot">
          <p className="text-sm text-[var(--ink-soft)]">
            Creates a portable JSON snapshot with exact record IDs and invoice numbers. Store full snapshots safely offline or in a password-protected vault.
          </p>
          <form className="space-y-3" onSubmit={handleExport}>
            <div className="space-y-1.5 text-sm">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="exportScope"
                  value="full"
                  checked={exportScope === "full"}
                  onChange={() => setExportScope("full")}
                  className="mt-1"
                />
                <span>
                  <b>Full store backup (recommended)</b>
                  <span className="block text-xs text-[var(--ink-soft)]">
                    Includes catalog, settings, users, addresses, orders, invoice numbers, returns, reviews, wishlists &amp; audit logs.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="exportScope"
                  value="catalog"
                  checked={exportScope === "catalog"}
                  onChange={() => setExportScope("catalog")}
                  className="mt-1"
                />
                <span>
                  <b>Catalog &amp; settings only</b>
                  <span className="block text-xs text-[var(--ink-soft)]">
                    Products, variants, categories, banners, coupons, pages &amp; settings — zero customer PII.
                  </span>
                </span>
              </label>
            </div>

            <label className="block text-sm font-medium">
              Current admin password <span className="text-[var(--danger)]">*</span>
              <input
                type="password"
                className="input mt-1"
                required
                autoComplete="current-password"
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
              />
            </label>

            <button type="submit" className="btn btn-dark btn-block" disabled={exportBusy}>
              {exportBusy ? "Generating backup..." : "Download JSON backup"}
            </button>
            <FormMessage msg={exportMsg} status={exportStatus} />
          </form>
        </Section>

        <Section title="2. Restore from backup file">
          <p className="text-sm text-[var(--ink-soft)]">
            Upload a previously exported AAKAR backup JSON file to recover lost data or clone a store snapshot.
          </p>
          <form className="space-y-3" onSubmit={handleRestore}>
            <label className="block text-sm font-medium">
              Backup JSON file <span className="text-[var(--danger)]">*</span>
              <input
                type="file"
                accept=".json,application/json"
                className="block mt-1 text-sm"
                onChange={handleFileSelect}
              />
            </label>

            {summary && (
              <div className="rounded-[var(--radius-sm)] bg-[var(--surface-2)] border border-[var(--line)] p-3 text-xs space-y-1">
                <p>
                  <b>File:</b> {summary.fileName} ({fmtBytes(summary.fileSizeBytes)})
                </p>
                <p>
                  <b>Snapshot:</b> scope <code>{summary.scope ?? "?"}</code> · format v{summary.version ?? "?"} · exported{" "}
                  {summary.exportedAt ? new Date(summary.exportedAt).toLocaleString("en-IN") : "unknown"}
                </p>
                {summary.counts && (
                  <p className="text-[var(--ink-soft)]">
                    Products: {summary.counts.products ?? 0} · Orders: {summary.counts.orders ?? 0} · Users:{" "}
                    {summary.counts.users ?? 0} · Variants: {summary.counts.variants ?? 0}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5 text-sm">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="restoreMode"
                  value="merge"
                  checked={restoreMode === "merge"}
                  onChange={() => setRestoreMode("merge")}
                  className="mt-1"
                />
                <span>
                  <b>Merge (safe upsert)</b>
                  <span className="block text-xs text-[var(--ink-soft)]">
                    Restores missing or modified records by ID without deleting existing newer orders or accounts.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="restoreMode"
                  value="replace"
                  disabled={summary?.scope === "catalog"}
                  checked={restoreMode === "replace"}
                  onChange={() => setRestoreMode("replace")}
                  className="mt-1"
                />
                <span>
                  <b className="text-[var(--danger)]">Full replace (exact disaster restore)</b>
                  <span className="block text-xs text-[var(--ink-soft)]">
                    Wipes current tables and restores this full snapshot identically. Requires a Full backup file.
                  </span>
                </span>
              </label>
            </div>

            {restoreMode === "replace" && (
              <p className="rounded-[var(--radius-sm)] border border-[var(--danger)] p-2.5 text-xs text-[var(--danger)]">
                Warning: Replace mode deletes all current database records not inside this backup file inside one atomic transaction. Take a fresh backup first.
              </p>
            )}

            <label className="block text-sm font-medium">
              Type <code>RESTORE</code> to confirm <span className="text-[var(--danger)]">*</span>
              <input
                type="text"
                className="input mt-1 font-mono"
                required
                placeholder="RESTORE"
                value={restoreConfirm}
                onChange={(e) => setRestoreConfirm(e.target.value)}
              />
            </label>

            <label className="block text-sm font-medium">
              Current admin password <span className="text-[var(--danger)]">*</span>
              <input
                type="password"
                className="input mt-1"
                required
                autoComplete="current-password"
                value={restorePassword}
                onChange={(e) => setRestorePassword(e.target.value)}
              />
            </label>

            <button
              type="submit"
              className={`btn btn-block ${restoreMode === "replace" ? "btn-danger" : "btn-dark"}`}
              disabled={restoreBusy || !restoreJson}
            >
              {restoreBusy ? "Restoring database..." : "Run restore"}
            </button>
            <FormMessage msg={restoreMsg} status={restoreStatus} />
          </form>
        </Section>
      </div>

      {/* Crash / Wiped DB Recovery Runbook */}
      <section className="surface p-4 md:p-5 space-y-3 text-sm">
        <h2 className="font-serif text-lg font-semibold">Crash &amp; Wiped-Database Recovery Plan</h2>
        <div className="grid md:grid-cols-2 gap-4 text-[var(--ink-soft)]">
          <div className="space-y-1.5">
            <p className="font-semibold text-[var(--ink)]">A. Scheduled daily protection</p>
            <ul className="list-disc pl-5 space-y-1 text-xs leading-relaxed">
              <li>
                Download a weekly <b>Full store backup</b> above and save it in Google Drive / 1Password / offline storage.
              </li>
              <li>
                Enable <b>GitHub automated PostgreSQL backups</b>: copy <code>_deploy-later/backup.yml</code> to{" "}
                <code>.github/workflows/backup.yml</code> and add a <code>BACKUP_DATABASE_URL</code> repository secret for daily <code>pg_dump</code> artifacts.
              </li>
              <li>
                If using <b>Neon PostgreSQL</b>, enable Point-in-Time Recovery (PITR) / Restore history so you can rewind to the exact second before an incident.
              </li>
            </ul>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-[var(--ink)]">B. If the DB crashes or is completely wiped</p>
            <ol className="list-decimal pl-5 space-y-1 text-xs leading-relaxed">
              <li>
                Provision a clean PostgreSQL database and apply migrations: <code>npx prisma migrate deploy</code> (and <code>prisma/rls.sql</code> if enabled).
              </li>
              <li>
                Either log in after seeding (<code>npm run db:seed</code>) and restore your backup JSON above with <b>Full replace</b>, OR run directly from terminal:
                <code className="block mt-1 p-1.5 rounded bg-[var(--surface-2)] font-mono text-[11px] text-[var(--ink)]">
                  npm run db:restore -- --file=backups/your-backup.json --mode=replace --yes
                </code>
              </li>
              <li>
                Keep your <code>NEXTAUTH_SECRET</code>, <code>TWO_FACTOR_KEY</code>, and Cloudinary account credentials intact in your host environment so restored sessions, 2FA secrets, and product image URLs work immediately.
              </li>
            </ol>
          </div>
        </div>
      </section>
    </div>
  );
}
