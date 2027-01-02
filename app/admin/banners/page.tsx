"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/fetcher";
import { useForm, useAction } from "@/lib/hooks";
import { DataTable } from "@/components/admin/DataTable";
import { FormMessage, Section, TextField, CheckField, ImageField, SubmitButton } from "@/components/ui/fields";
import { cld } from "@/lib/img";

const empty = {
  imageUrl: "", title: "", subtitle: "", buttonText: "", linkUrl: "",
  position: "0", active: true, startsAt: "", endsAt: "",
};
const ist = (d: string) => new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export default function AdminBanners() {
  const [data, setData] = useState<{ banners: any[]; total: number; page: number; pages: number }>({
    banners: [], total: 0, page: 1, pages: 1,
  });
  const [page, setPage] = useState(1);
  const [editId, setEditId] = useState<string | null>(null);
  const { values: v, setValues, field } = useForm(empty);
  const { run, loading, msg, status: formStatus } = useAction();
  const load = (p = page) =>
    api(`/api/admin/banners?page=${p}`).then((d) => {
      setData(d);
      setPage(d.page);
    });
  useEffect(() => { load(1); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const reset = () => { setEditId(null); setValues(empty); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (!v.imageUrl) throw new Error("Please upload a banner image");
      const body = {
        imageUrl: v.imageUrl,
        title: v.title.trim(),
        subtitle: v.subtitle.trim(),
        buttonText: v.buttonText.trim(),
        linkUrl: v.linkUrl.trim(),
        position: Math.max(0, Math.round(Number(v.position)) || 0),
        active: v.active,
        startsAt: v.startsAt || null,
        endsAt: v.endsAt || null,
      };
      if (editId) await api(`/api/admin/banners/${editId}`, "PUT", body);
      else await api("/api/admin/banners", "POST", body);
      reset();
      await load();
    }, editId ? "Updated!" : "Banner added!");
  };

  const status = (b: any) => {
    const now = Date.now();
    if (!b.active) return "Off";
    if (b.endsAt && new Date(b.endsAt).getTime() < now) return "Ended";
    if (b.startsAt && new Date(b.startsAt).getTime() > now) return "Scheduled";
    return "Live";
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-3xl mx-auto">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">Home page banners</h1>
      <form onSubmit={submit} className="space-y-3">
        <Section title={editId ? "Edit banner" : "Add banner"}>
          <ImageField label="Banner image (wide, about 1600 x 600, keep the important part in the centre)" {...field("imageUrl")} />
          <TextField label="Title (optional)" {...field("title")} />
          <TextField label="Subtitle (optional)" {...field("subtitle")} />
          <TextField label="Button text (optional, e.g. Shop now)" {...field("buttonText")} />
          <TextField label="Link (e.g. /products?sale=1 or /products?category=Jewellery)" {...field("linkUrl")} />
          <TextField label="Display order (0 shows first)" type="number" {...field("position")} />
          <TextField label="Show from date (optional)" type="date" {...field("startsAt")} />
          <TextField label="Show until date (optional)" type="date" {...field("endsAt")} />
          <CheckField label="Active" {...field("active")} />
        </Section>
        <FormMessage msg={msg} status={formStatus} />
        <SubmitButton loading={loading}>{editId ? "Save changes" : "Add banner"}</SubmitButton>
        {editId && <button type="button" className="btn btn-link btn-sm" onClick={reset}>Cancel edit</button>}
      </form>

      <DataTable
        rows={data.banners}
        cols={[
          { header: "", render: (b) => <img src={cld(b.imageUrl, 200)} alt="" loading="lazy" decoding="async" className="h-12 w-24 object-cover rounded" /> },
          { header: "Title", render: (b) => b.title || "-" },
          { header: "Link", render: (b) => b.linkUrl || "-" },
          { header: "Order", render: (b) => b.position },
          { header: "Status", render: status },
        ]}
        actions={(b) => (
          <>
            <button className="btn btn-link btn-sm" disabled={loading} onClick={() => {
              setEditId(b.id);
              setValues({
                imageUrl: b.imageUrl, title: b.title, subtitle: b.subtitle, buttonText: b.buttonText,
                linkUrl: b.linkUrl, position: String(b.position), active: b.active,
                startsAt: b.startsAt ? ist(b.startsAt) : "", endsAt: b.endsAt ? ist(b.endsAt) : "",
              });
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}>Edit</button>
            <button className="btn btn-danger btn-sm" disabled={loading} onClick={() => {
              if (confirm("Delete this banner?"))
                run(async () => { await api(`/api/admin/banners/${b.id}`, "DELETE"); await load(); }, "Deleted");
            }}>Delete</button>
          </>
        )}
      />

      {data.pages > 1 && (
        <div className="flex items-center gap-4 text-sm">
          <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => load(page - 1)}>Previous</button>
          <span className="text-[var(--ink-soft)]">Page {data.page} of {data.pages}</span>
          <button className="btn btn-outline btn-sm" disabled={page >= data.pages} onClick={() => load(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
