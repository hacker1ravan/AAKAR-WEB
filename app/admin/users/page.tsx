"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/fetcher";
import { useAction, useDebouncedValue } from "@/lib/hooks";
import { fmtDate } from "@/lib/format";
import { DataTable } from "@/components/admin/DataTable";
import { FormMessage } from "@/components/ui/fields";
import { ASSIGNABLE_ROLES, ROLE_DESCRIPTIONS, type AssignableRole } from "@/lib/rbac";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  role: AssignableRole;
  emailVerified: string | null;
  totpEnabled: boolean;
  createdAt: string;
};

export default function AdminUsersPage() {
  const [data, setData] = useState<{ users: UserRow[]; total: number; page: number; pages: number } | null>(null);
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 350);
  const [roleFilter, setRoleFilter] = useState("");
  const [page, setPage] = useState(1);
  const [err, setErr] = useState("");
  const { run, loading, msg, status } = useAction();
  const abortRef = useRef<AbortController | null>(null);
  const didMount = useRef(false);

  const load = (p = page, f = { q, role: roleFilter }) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const params = new URLSearchParams({ page: String(p) });
    if (f.q.trim()) params.set("q", f.q.trim());
    if (f.role) params.set("role", f.role);
    return api(`/api/admin/users?${params}`, "GET", undefined, { signal: ctrl.signal })
      .then((d) => { setData(d); setPage(d.page); setErr(""); })
      .catch((e) => { if (e?.name !== "AbortError") setErr(e.message); });
  };

  useEffect(() => {
    load(1, { q: "", role: "" });
    return () => abortRef.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!didMount.current) { didMount.current = true; return; }
    load(1, { q: debouncedQ, role: roleFilter });
  }, [debouncedQ]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeRole = (u: UserRow, nextRole: AssignableRole) => {
    if (u.role === nextRole) return;
    if (!confirm(`Change ${u.email} role from "${u.role}" to "${nextRole}"? Their active sessions will be signed out.`)) {
      return;
    }
    const prev = data;
    setData((cur) =>
      cur ? { ...cur, users: cur.users.map((row) => (row.id === u.id ? { ...row, role: nextRole } : row)) } : cur
    );
    run(async () => {
      try {
        await api(`/api/admin/users/${u.id}`, "PATCH", { role: nextRole });
        await load();
      } catch (e) {
        setData(prev);
        throw e;
      }
    }, `Updated role for ${u.email} to ${nextRole}`);
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
      <div>
        <p className="eyebrow">Access Control</p>
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Team &amp; Roles{data ? ` (${data.total})` : ""}</h1>
        <p className="text-sm text-[var(--ink-soft)] mt-1">
          Assign Role-Based Access Control (RBAC) roles to verified users. Changing a role immediately ends their existing sessions.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {ASSIGNABLE_ROLES.map((r) => (
          <div key={r} className="surface p-3 text-xs space-y-1">
            <p className="font-semibold uppercase tracking-wide text-[var(--ink)]">{ROLE_DESCRIPTIONS[r].label}</p>
            <p className="text-[var(--ink-soft)] leading-relaxed">{ROLE_DESCRIPTIONS[r].summary}</p>
          </div>
        ))}
      </div>

      <form className="flex flex-wrap gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); load(1); }}>
        <input
          type="search"
          className="input flex-1 min-w-48"
          placeholder="Search name or email"
          aria-label="Search users"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className="input max-w-48"
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            load(1, { q, role: e.target.value });
          }}
        >
          <option value="">All roles</option>
          {ASSIGNABLE_ROLES.map((r) => (
            <option key={r} value={r}>{ROLE_DESCRIPTIONS[r].label}</option>
          ))}
        </select>
        <button className="btn btn-dark btn-sm">Search</button>
      </form>

      <FormMessage msg={msg} status={status} />
      {err && <p className="text-sm text-[var(--danger)]">{err}</p>}

      <DataTable
        loading={!data && !err}
        emptyMessage="No matching users found"
        rows={data?.users ?? []}
        cols={[
          { header: "User", render: (u) => (
            <div>
              <p className="font-medium">{u.name || "-"}</p>
              <p className="text-xs text-[var(--ink-soft)]">{u.email}</p>
            </div>
          ) },
          { header: "Verified", render: (u) => (u.emailVerified ? "Yes" : "Pending") },
          { header: "2FA", render: (u) => (u.totpEnabled ? "On" : "Off") },
          { header: "Joined", render: (u) => fmtDate(u.createdAt) },
          {
            header: "Role",
            render: (u) => (
              <select
                className="input text-xs py-1"
                aria-label={`Role for ${u.email}`}
                value={u.role}
                disabled={loading}
                onChange={(e) => changeRole(u, e.target.value as AssignableRole)}
              >
                {ASSIGNABLE_ROLES.map((r) => (
                  <option key={r} value={r} disabled={!u.emailVerified && r !== "customer"}>
                    {ROLE_DESCRIPTIONS[r].label}
                  </option>
                ))}
              </select>
            ),
          },
        ]}
      />

      {data && data.pages > 1 && (
        <div className="flex items-center gap-4 text-sm">
          <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => load(page - 1)}>Previous</button>
          <span className="text-[var(--ink-soft)]">Page {data.page} of {data.pages}</span>
          <button className="btn btn-outline btn-sm" disabled={page >= data.pages} onClick={() => load(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
