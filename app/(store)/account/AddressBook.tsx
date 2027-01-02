"use client";
import { useState } from "react";
import { api } from "@/lib/fetcher";
import { stateName } from "@/lib/gst";
import { useForm, useAction } from "@/lib/hooks";
import StateSelect from "@/components/StateSelect";
import EmptyState from "@/components/ui/EmptyState";
import { FormMessage, Section, TextField, CheckField, SubmitButton } from "@/components/ui/fields";

type Addr = { id: string; label: string; name: string; phone: string; pincode: string; state: string; address: string; isDefault: boolean };
const empty = { label: "", name: "", phone: "", pincode: "", state: "", address: "", isDefault: false };

export default function AddressBook({ initial }: { initial: Addr[] }) {
  const [rows, setRows] = useState<Addr[]>(initial);
  const [editId, setEditId] = useState<string | null>(null);
  const [open, setOpen] = useState(initial.length === 0);
  const { values: v, setValues, field } = useForm(empty);
  const { run, loading, msg, status } = useAction();
  const reload = () => api("/api/account/addresses").then(setRows);

  const close = () => { setOpen(false); setEditId(null); setValues(empty); };

  const makeDefaultOptimistic = (a: Addr) => {
    const prev = rows;
    setRows((cur) => cur.map((r) => ({ ...r, isDefault: r.id === a.id })));
    run(async () => {
      try {
        await api(`/api/account/addresses/${a.id}`, "PUT", { ...a, isDefault: true });
        await reload();
      } catch (e) {
        setRows(prev);
        throw e;
      }
    }, "Default address changed");
  };

  const deleteOptimistic = (id: string) => {
    if (!confirm("Delete this address?")) return;
    const prev = rows;
    setRows((cur) => cur.filter((r) => r.id !== id));
    run(async () => {
      try {
        await api(`/api/account/addresses/${id}`, "DELETE");
        await reload();
      } catch (e) {
        setRows(prev);
        throw e;
      }
    }, "Address deleted");
  };

  return (
    <Section title="Saved addresses">
      <div className="grid gap-3 sm:grid-cols-2">
        {rows.map((a) => (
          <div key={a.id} className="surface p-3.5 text-sm space-y-1 flex flex-col justify-between">
            <div className="space-y-1">
              <p className="font-medium text-[var(--ink)]">
                {a.label || a.name}{a.isDefault && <span className="badge badge-muted ml-2">Default</span>}
              </p>
              <p className="text-[var(--ink-soft)]">{a.name} · {a.phone}</p>
              <p className="whitespace-pre-line text-[var(--ink-soft)] break-words">{a.address}</p>
              <p className="text-[var(--ink-soft)]">{stateName(a.state)} · PIN {a.pincode}</p>
            </div>
            <div className="flex flex-wrap gap-3 pt-2 border-t border-[var(--line)] mt-2">
              <button type="button" disabled={loading} className="btn btn-link btn-sm" onClick={() => {
                setEditId(a.id); setOpen(true);
                setValues({ label: a.label, name: a.name, phone: a.phone, pincode: a.pincode, state: a.state, address: a.address, isDefault: a.isDefault });
              }}>Edit</button>
              {!a.isDefault && (
                <button type="button" disabled={loading} className="btn btn-link btn-sm" onClick={() => makeDefaultOptimistic(a)}>
                  Make default
                </button>
              )}
              <button type="button" disabled={loading} className="btn btn-link btn-sm" onClick={() => deleteOptimistic(a.id)}>
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
      {!rows.length && !open && (
        <EmptyState
          compact
          icon="pin"
          title="No saved addresses yet"
          description="Save a shipping address for faster one-tap checkout."
          actionLabel="+ Add an address"
          onAction={() => setOpen(true)}
        />
      )}

      {open ? (
        <form
          className="space-y-3 surface p-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              if (editId) await api(`/api/account/addresses/${editId}`, "PUT", v);
              else await api("/api/account/addresses", "POST", v);
              await reload();
              close();
            }, "Address saved");
          }}
        >
          <TextField label="Label (Home, Office...)" {...field("label")} />
          <TextField label="Full name" required {...field("name")} />
          <TextField label="Mobile number (10 digits)" type="tel" required {...field("phone")} />
          <TextField label="Pincode (6 digits)" type="tel" required {...field("pincode")} />
          <StateSelect value={v.state} onChange={(s) => setValues((p) => ({ ...p, state: s }))} />
          <TextField label="Full address" rows={3} required {...field("address")} />
          <CheckField label="Use as my default address" {...field("isDefault")} />
          <SubmitButton loading={loading}>{editId ? "Save changes" : "Save address"}</SubmitButton>
          <button type="button" className="btn btn-link btn-sm" onClick={close}>Cancel</button>
        </form>
      ) : rows.length > 0 ? (
        <button className="btn btn-outline btn-sm" onClick={() => setOpen(true)}>+ Add an address</button>
      ) : null}
      <FormMessage msg={msg} status={status} />
    </Section>
  );
}
