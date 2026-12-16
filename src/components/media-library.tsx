"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";

export type MediaItem = {
  id: string; url: string; type: "image" | "video"; mimeType: string;
  sizeBytes: number; createdAt: string; filename: string;
};

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
const ext = (m: MediaItem) => (m.filename.split(".").pop() || m.mimeType.split("/")[1] || "").toUpperCase();

export function MediaLibrary({ items, clientId, canEdit, timezone, uploadAction, deleteAction }: {
  items: MediaItem[]; clientId: string | null; canEdit: boolean; timezone: string;
  uploadAction: (fd: FormData) => Promise<void>; deleteAction: (fd: FormData) => Promise<void>;
}) {
  const [filter, setFilter] = useState<"all" | "image" | "video">("all");
  const [sort, setSort] = useState<"new" | "old" | "size">("new");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const images = items.filter((i) => i.type === "image").length;
  const videos = items.length - images;
  const storage = items.reduce((s, i) => s + i.sizeBytes, 0);

  const shown = useMemo(() => {
    let list = items.filter((i) =>
      (filter === "all" || i.type === filter) &&
      i.filename.toLowerCase().includes(query.toLowerCase()));
    list = [...list].sort((a, b) =>
      sort === "old" ? +new Date(a.createdAt) - +new Date(b.createdAt)
      : sort === "size" ? b.sizeBytes - a.sizeBytes
      : +new Date(b.createdAt) - +new Date(a.createdAt));
    return list;
  }, [items, filter, sort, query]);

  const fmtDate = (iso: string) => new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timezone,
  }).format(new Date(iso));

  const stats = [
    { label: "Total Media", value: String(items.length), bg: "bg-blue-100 text-blue-600", d: "M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4M9 9h.01" },
    { label: "Images", value: String(images), bg: "bg-emerald-100 text-emerald-600", d: "M4 5h16v14H4zM4 15l5-5 4 4 3-3 4 4M9 9h.01" },
    { label: "Videos", value: String(videos), bg: "bg-violet-100 text-violet-600", d: "M4 6h13v12H4zM17 10l4-3v10l-4-3" },
    { label: "Storage Used", value: formatSize(storage), bg: "bg-pink-100 text-pink-600", d: "M5 12a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM8 15h.01" },
  ];

  const card = (item: MediaItem) => (
    <li key={item.id} className={`relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${view === "list" ? "flex items-center gap-4 p-3" : ""}`}>
      <div className={`relative ${view === "list" ? "w-28 shrink-0" : ""}`}>
        {item.type === "image"
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={item.url} alt="" className="aspect-[4/3] w-full rounded-t-2xl object-cover" />
          : <video src={item.url} controls className="aspect-[4/3] w-full bg-black object-cover" />}
        <input type="checkbox" aria-label={`Select ${item.filename}`}
          checked={selected.has(item.id)}
          onChange={(e) => setSelected((s) => { const n = new Set(s); e.target.checked ? n.add(item.id) : n.delete(item.id); return n; })}
          className="absolute left-2.5 top-2.5 h-5 w-5 rounded-md border-0 bg-white/90 accent-blue-600 shadow" />
        <button type="button" aria-label="Media options" onClick={() => setMenu(menu === item.id ? null : item.id)}
          className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-lg bg-white/95 font-bold text-slate-700 shadow">···</button>
        {menu === item.id && (
          <div className="absolute right-2.5 top-11 z-10 w-40 rounded-xl border border-slate-200 bg-white p-1.5 text-sm shadow-xl">
            <a href={item.url} download className="block rounded-lg px-3 py-2 hover:bg-slate-50">Download</a>
            <Link href="/dashboard/composer" className="block rounded-lg px-3 py-2 hover:bg-slate-50">Use in Composer</Link>
            <a href={item.url} target="_blank" rel="noreferrer" className="block rounded-lg px-3 py-2 hover:bg-slate-50">Open original</a>
          </div>
        )}
      </div>
      <div className={view === "list" ? "min-w-0 flex-1" : "p-3.5"}>
        <p className="truncate text-sm font-bold text-slate-900" title={item.filename}>{item.filename}</p>
        <p className="mt-1 text-xs text-slate-500">▣ {ext(item)} • {formatSize(item.sizeBytes)}</p>
        <p className="text-xs text-slate-500">▦ {fmtDate(item.createdAt)}</p>
        <div className="mt-2.5 flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${item.type === "image" ? "bg-blue-50 text-blue-600" : "bg-violet-50 text-violet-600"}`}>
            {item.type === "image" ? "Image" : "Video"}
          </span>
          <span className="ml-auto flex gap-1.5">
            <a href={item.url} download aria-label="Download" title="Download" className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-blue-600 hover:bg-blue-50">↓</a>
            <Link href="/dashboard/composer" aria-label="Use in Composer" title="Use in Composer" className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-blue-600 hover:bg-blue-50">✎</Link>
            {canEdit && (
              <form action={deleteAction} onSubmit={(e) => { if (!confirm(`Delete ${item.filename}?`)) e.preventDefault(); }}>
                <input type="hidden" name="mediaId" value={item.id} />
                <button type="submit" aria-label="Delete" title="Delete" className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 text-red-500 hover:bg-red-50">🗑</button>
              </form>
            )}
          </span>
        </div>
      </div>
    </li>
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="flex items-center gap-4 rounded-2xl bg-white p-5 shadow-sm">
            <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${s.bg}`}>
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={s.d} /></svg>
            </span>
            <span><span className="block text-2xl font-extrabold text-slate-900">{s.value}</span>
            <span className="text-sm text-slate-500">{s.label}</span></span>
          </div>
        ))}
      </div>

      {clientId && canEdit && (
        <form ref={formRef} action={uploadAction}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault(); setDrag(false);
            const file = e.dataTransfer.files?.[0];
            if (file && inputRef.current) {
              const dt = new DataTransfer(); dt.items.add(file);
              inputRef.current.files = dt.files; formRef.current?.requestSubmit();
            }
          }}
          className={`flex flex-wrap items-center gap-5 rounded-2xl border-2 border-dashed bg-white/70 px-6 py-6 transition ${drag ? "border-blue-500 bg-blue-50" : "border-blue-300"}`}>
          <input type="hidden" name="clientId" value={clientId} />
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-100 text-blue-600">
            <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 18a4 4 0 1 1 .6-7.95A5.5 5.5 0 0 1 18.3 12 3.5 3.5 0 0 1 17.5 18zM12 12v8m0-8-3 3m3-3 3 3" /></svg>
          </span>
          <div className="min-w-56 flex-1">
            <h2 className="text-lg font-extrabold text-slate-900">Upload Media</h2>
            <p className="text-sm text-slate-600">Drag &amp; drop files here, or click to browse</p>
            <p className="text-sm text-slate-500">Supports: JPG, PNG, WebP, GIF (max 10 MB) • MP4, MOV, WebM (max 100 MB on server; ~4.5 MB per upload on Vercel hosting)</p>
          </div>
          <input ref={inputRef} id="media-file" name="file" type="file" required className="hidden"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
            onChange={() => formRef.current?.requestSubmit()} />
          <label htmlFor="media-file" className="cursor-pointer rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-800 shadow-sm hover:border-blue-300">▤ Choose Files</label>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {([["all", `All Media (${items.length})`], ["image", `Images (${images})`], ["video", `Videos (${videos})`]] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${filter === k ? "bg-blue-600 text-white shadow" : "bg-white text-slate-600 shadow-sm hover:text-blue-600"}`}>{label}</button>
        ))}
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search media…"
          className="ml-auto w-44 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-blue-400" />
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort media"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium shadow-sm">
          <option value="new">⇅ Sort: Newest</option><option value="old">Sort: Oldest</option><option value="size">Sort: Largest</option>
        </select>
        <span className="flex overflow-hidden rounded-xl shadow-sm">
          <button type="button" aria-label="Grid view" onClick={() => setView("grid")} className={`px-3.5 py-2 ${view === "grid" ? "bg-blue-600 text-white" : "bg-white text-slate-600"}`}>▦</button>
          <button type="button" aria-label="List view" onClick={() => setView("list")} className={`px-3.5 py-2 ${view === "list" ? "bg-blue-600 text-white" : "bg-white text-slate-600"}`}>☰</button>
        </span>
      </div>
      {selected.size > 0 && <p className="text-sm text-slate-600">{selected.size} selected — open Composer to use media in a post.</p>}

      <div className="rounded-2xl bg-white/60 p-4 shadow-sm">
        {shown.length === 0
          ? <p className="p-6 text-sm text-slate-600">No media here yet. Upload product photos or videos above, then pick them in the Composer.</p>
          : <ul className={view === "grid" ? "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "space-y-3"}>{shown.map(card)}</ul>}
      </div>
    </div>
  );
}
