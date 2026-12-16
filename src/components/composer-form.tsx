"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { savePost } from "@/lib/actions/post-actions";
import { captionAssistAction } from "@/lib/actions/ai-actions";
import { applyCaptionTemplate } from "@/lib/caption-templates";
import { Button, Input, Label, Textarea } from "@/components/ui/primitives";

export interface ComposerAccount {
  id: string;
  platform: "facebook" | "instagram";
  name: string;
  username: string | null;
}
export interface ComposerMedia { id: string; url: string; type: "image" | "video" }
export interface ComposerTemplate {
  id: string; title: string; body: string;
  hashtags: string | null; firstComment: string | null;
}
export interface ComposerInitialPost {
  id: string; title: string; baseCaption: string; firstComment: string;
  status: string; scheduledAtLocal: string;
  destinations: { socialAccountId: string; caption: string }[];
  mediaIds: string[];
}

function adaptForInstagram(caption: string, hashtags: string): string {
  let text = caption.replace(/https?:\/\/\S+/gi, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const tags = hashtags.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean)
    .map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  if (tags && !text.includes(tags)) text = `${text}\n\n${tags}`;
  return text;
}

function PlatformIcon({ platform }: { platform: string }) {
  if (platform === "facebook")
    return <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-[13px] font-extrabold text-white" aria-hidden>f</span>;
  if (platform === "instagram")
    return <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-gradient-to-tr from-amber-500 via-pink-600 to-purple-600 text-[11px] font-extrabold text-white" aria-hidden>◎</span>;
  return <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-slate-900 text-[11px] font-extrabold text-white" aria-hidden>♪</span>;
}

const card = "rounded-2xl border border-slate-200/80 bg-white p-5 shadow-card";

export function ComposerForm({
  clientId, clientName, accounts, media, templates, clientWebsite,
  clientWhatsapp, initial, canEdit, canManage, timezone,
}: {
  clientId: string; clientName: string; accounts: ComposerAccount[];
  media: ComposerMedia[]; templates: ComposerTemplate[];
  clientWebsite: string | null; clientWhatsapp: string | null;
  initial: ComposerInitialPost | null; canEdit: boolean; canManage: boolean;
  timezone: string;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [baseCaption, setBaseCaption] = useState(initial?.baseCaption ?? "");
  const [hashtags, setHashtags] = useState("");
  const [firstComment, setFirstComment] = useState(initial?.firstComment ?? "");
  const [scheduleMode, setScheduleMode] = useState<"publish" | "later" | "draft">(
    initial?.scheduledAtLocal ? "later" : "later",
  );
  const [schedDate, setSchedDate] = useState(initial?.scheduledAtLocal?.slice(0, 10) ?? "");
  const [schedTime, setSchedTime] = useState(initial?.scheduledAtLocal?.slice(11, 16) ?? "");
  const [selectedAccounts, setSelectedAccounts] = useState<Set<string>>(
    new Set(initial?.destinations.map((d) => d.socialAccountId) ?? []),
  );
  const [captions, setCaptions] = useState<Record<string, string>>(
    Object.fromEntries((initial?.destinations ?? []).map((d) => [d.socialAccountId, d.caption])),
  );
  const [selectedMedia, setSelectedMedia] = useState<Set<string>>(new Set(initial?.mediaIds ?? []));
  const [previewAccountId, setPreviewAccountId] = useState<string | null>(
    initial?.destinations[0]?.socialAccountId ?? accounts[0]?.id ?? null,
  );
  const [showTemplates, setShowTemplates] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiPending, startAi] = useTransition();
  const captionRef = useRef<HTMLTextAreaElement>(null);

  const scheduledAt = schedDate && schedTime ? `${schedDate}T${schedTime}` : "";
  const previewAccount = accounts.find((a) => a.id === previewAccountId) ?? null;
  const previewCaption = previewAccount ? (captions[previewAccount.id] ?? baseCaption) : baseCaption;
  const previewMedia = useMemo(() => media.find((m) => selectedMedia.has(m.id)) ?? null, [media, selectedMedia]);

  function toggle(set: Set<string>, id: string, apply: (s: Set<string>) => void) {
    const next = new Set(set);
    if (next.has(id)) next.delete(id); else next.add(id);
    apply(next);
  }

  function insertIntoCaption(before: string, after = "") {
    const el = captionRef.current;
    if (!el) { setBaseCaption((c) => c + before + after); return; }
    const start = el.selectionStart ?? baseCaption.length;
    const end = el.selectionEnd ?? start;
    const selected = baseCaption.slice(start, end);
    setBaseCaption(baseCaption.slice(0, start) + before + selected + after + baseCaption.slice(end));
    requestAnimationFrame(() => el.focus());
  }

  function runAi(mode: "caption" | "hashtags" | "title") {
    startAi(async () => {
      const result = await captionAssistAction(clientId, title || baseCaption || clientName);
      if (result.ok && result.caption) {
        const s = result.caption;
        if (mode === "caption") {
          if (!title) setTitle(s.title.slice(0, 100));
          setBaseCaption(s.captionBn);
          if (s.hashtags.length) setHashtags(s.hashtags.join(" "));
          setCaptions((prev) => {
            const next = { ...prev };
            for (const a of accounts)
              next[a.id] = a.platform === "instagram" && s.captionIg ? s.captionIg : s.captionBn;
            return next;
          });
        } else if (mode === "hashtags") {
          if (s.hashtags.length) setHashtags(s.hashtags.join(" "));
        } else {
          setTitle(s.title.slice(0, 100));
        }
        setAiNote(
          (result.source === "openai" ? "AI suggestion inserted — review before saving." : `Template suggestion inserted (${result.note ?? "fallback"}) — review before saving.`) +
            (result.priceFlags.length ? ` ⚠ Possible invented price: ${result.priceFlags.join(", ")} — verify!` : ""),
        );
      } else setAiNote(result.note ?? "AI caption failed.");
    });
  }

  function applyTemplate(template: ComposerTemplate) {
    setBaseCaption(applyCaptionTemplate(template.body, { clientName, website: clientWebsite, whatsapp: clientWhatsapp }));
    if (template.hashtags) setHashtags(template.hashtags);
    if (template.firstComment) setFirstComment(template.firstComment);
    setShowTemplates(false);
  }

  const checklist = [
    { label: "Add a caption", done: baseCaption.trim().length > 0 },
    { label: "Select at least one destination", done: selectedAccounts.size > 0 },
    { label: "Add media (optional)", done: selectedMedia.size > 0 },
    { label: "Set schedule or publish now", done: scheduleMode === "publish" || (scheduleMode === "later" && !!scheduledAt) },
  ];

  const tabBtn = "flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition";

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1fr_360px]">
      <div className={card}>
        {initial ? (
          <p className="mb-3 text-sm font-semibold text-slate-700">
            Edit post — {clientName}
            <span className="ml-2 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold capitalize text-slate-600">
              {initial.status.replace(/_/g, " ")}
            </span>
          </p>
        ) : null}

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 rounded-2xl bg-slate-50 p-1.5 ring-1 ring-slate-100">
          <span className={`${tabBtn} bg-blue-50 text-blue-700 ring-1 ring-blue-100`} aria-current="page">✎ Create post</span>
          <button type="button" disabled={!canEdit || aiPending} onClick={() => runAi("caption")} className={`${tabBtn} text-slate-600 hover:bg-white disabled:opacity-50`}>✦ AI Generate</button>
          <button type="button" disabled={!canEdit} onClick={() => setShowTemplates((v) => !v)} className={`${tabBtn} text-slate-600 hover:bg-white disabled:opacity-50`}>▦ Use template</button>
          <Link href="/dashboard/media" className={`${tabBtn} text-slate-600 hover:bg-white`} title="Upload media in the Media library">⇪ Bulk upload</Link>
        </div>

        {showTemplates ? (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            {templates.length === 0 ? (
              <p className="text-sm text-slate-600">No templates yet — save one in Caption templates below.</p>
            ) : (
              <ul className="space-y-1">
                {templates.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => applyTemplate(t)} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white">
                      <span className="font-semibold text-slate-800">{t.title}</span>
                      <span className="block truncate text-xs text-slate-500">{t.body}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-slate-500">Placeholders {"{client}"}, {"{website}"}, {"{whatsapp}"} fill automatically. Review before saving.</p>
          </div>
        ) : null}

        <form action={savePost} className="mt-5 space-y-5">
          <input type="hidden" name="clientId" value={clientId} />
          {initial ? <input type="hidden" name="postId" value={initial.id} /> : null}
          <input type="hidden" name="scheduleMode" value={scheduleMode} />
          <input type="hidden" name="scheduledAt" value={scheduleMode === "later" ? scheduledAt : ""} />

          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="title">Post title (internal) ⓘ</Label>
              <span className="text-xs text-slate-400">{title.length}/100</span>
            </div>
            <Input id="title" name="title" value={title} maxLength={100}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Winter Farming Tips — Dec 2026" required disabled={!canEdit} />
          </div>

          <div>
            <Label htmlFor="baseCaption">Caption <span className="text-red-500">*</span></Label>
            <div className="overflow-hidden rounded-xl border border-slate-200 shadow-sm focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100">
              <div className="flex items-center gap-1 border-b border-slate-100 px-2 py-1.5 text-slate-600">
                <button type="button" aria-label="Bold" disabled={!canEdit} onClick={() => insertIntoCaption("**", "**")} className="rounded px-2 py-1 font-extrabold hover:bg-slate-100">B</button>
                <button type="button" aria-label="Italic" disabled={!canEdit} onClick={() => insertIntoCaption("*", "*")} className="rounded px-2 py-1 italic hover:bg-slate-100">I</button>
                <button type="button" aria-label="Insert link" disabled={!canEdit} onClick={() => insertIntoCaption(clientWebsite ?? "https://")} className="rounded px-2 py-1 hover:bg-slate-100">🔗</button>
                <span className="mx-1 h-4 w-px bg-slate-200" />
                <button type="button" aria-label="Bullet list" disabled={!canEdit} onClick={() => insertIntoCaption("\n• ")} className="rounded px-2 py-1 hover:bg-slate-100">☰</button>
                <button type="button" aria-label="Numbered list" disabled={!canEdit} onClick={() => insertIntoCaption("\n1. ")} className="rounded px-2 py-1 hover:bg-slate-100">☷</button>
                <span className="mx-1 h-4 w-px bg-slate-200" />
                <button type="button" aria-label="Insert emoji" disabled={!canEdit} onClick={() => insertIntoCaption("🙂")} className="rounded px-2 py-1 hover:bg-slate-100">☺</button>
              </div>
              <textarea ref={captionRef} id="baseCaption" name="baseCaption" rows={5} maxLength={2200}
                value={baseCaption} onChange={(e) => setBaseCaption(e.target.value)}
                placeholder="আপনার পোস্টের মূল ক্যাপশন লিখুন…" required disabled={!canEdit}
                className="w-full resize-y px-3 py-2 text-sm outline-none placeholder:text-slate-400 disabled:bg-slate-50" />
              <p className="px-3 pb-2 text-right text-xs text-slate-400">{baseCaption.length.toLocaleString()}/2,200</p>
            </div>
          </div>

          {canEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => runAi("caption")} disabled={aiPending}
                className="rounded-full bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-700 ring-1 ring-violet-100 transition hover:bg-violet-100 disabled:opacity-60">
                {aiPending ? "Writing…" : "✦ AI caption (from title/topic)"}
              </button>
              {aiNote ? <span className="text-xs text-slate-600">{aiNote}</span> : null}
            </div>
          ) : null}

          <div>
            <Label htmlFor="hashtags"># Hashtags</Label>
            <div className="flex gap-2">
              <Input id="hashtags" name="hashtags" value={hashtags}
                onChange={(e) => setHashtags(e.target.value)}
                placeholder="#KrishiBazar #কৃষি_টিপস #Rangpur" disabled={!canEdit} />
              <button type="button" disabled={!canEdit || aiPending} onClick={() => runAi("hashtags")}
                className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50">
                ✦ Suggest
              </button>
            </div>
          </div>

          <div>
            <Label htmlFor="firstComment">💬 First comment (optional)</Label>
            <Input id="firstComment" name="firstComment" value={firstComment}
              onChange={(e) => setFirstComment(e.target.value)}
              placeholder="e.g. বিস্তারিত জানতে কমেন্ট করুন…" disabled={!canEdit} />
            <p className="mt-1 text-xs text-slate-500">Your own words — posted best-effort as the first comment after publishing.</p>
          </div>

          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-800">Destinations (publish to)</legend>
            {accounts.length === 0 ? (
              <p className="text-sm text-slate-600">
                No connected accounts for this client yet. Connect Meta on the{" "}
                <a className="font-medium text-brand-600 underline" href="/dashboard/accounts">Accounts</a>{" "}
                page first — you can still save a draft.
              </p>
            ) : (
              <ul className="space-y-2">
                {accounts.map((account) => {
                  const checked = selectedAccounts.has(account.id);
                  return (
                    <li key={account.id} className="rounded-xl border border-slate-200 px-3 py-2.5">
                      <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                        <input type="checkbox" name="destinationIds" value={account.id} checked={checked}
                          disabled={!canEdit}
                          onChange={() => {
                            toggle(selectedAccounts, account.id, setSelectedAccounts);
                            if (!captions[account.id]) setCaptions((c) => ({ ...c, [account.id]: baseCaption }));
                            setPreviewAccountId(account.id);
                          }}
                          className="h-4 w-4 accent-blue-600" />
                        <PlatformIcon platform={account.platform} />
                        <span className="font-medium text-slate-800">
                          {account.platform === "instagram" && account.username ? `@${account.username}` : account.name}
                        </span>
                        <span className="capitalize text-slate-500">
                          · {account.platform === "facebook" ? "Facebook Page" : "Instagram"}
                        </span>
                        <span className="ml-auto rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-100">Connected</span>
                      </label>
                      {checked ? (
                        <div className="mt-2 space-y-2 pl-7">
                          <Textarea name={`caption_${account.id}`} rows={3}
                            value={captions[account.id] ?? baseCaption}
                            onChange={(e) => setCaptions((c) => ({ ...c, [account.id]: e.target.value }))}
                            onFocus={() => setPreviewAccountId(account.id)}
                            disabled={!canEdit} aria-label={`Caption for ${account.name}`} />
                          {account.platform === "instagram" && canEdit ? (
                            <Button type="button" variant="secondary" className="px-2 py-1 text-xs"
                              onClick={() => setCaptions((c) => ({ ...c, [account.id]: adaptForInstagram(c[account.id] ?? baseCaption, hashtags) }))}>
                              Adapt for Instagram (remove links, add hashtags)
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
                <li className="flex items-center gap-2.5 rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-sm text-slate-500">
                  <input type="checkbox" disabled className="h-4 w-4" aria-label="TikTok coming soon" />
                  <PlatformIcon platform="tiktok" />
                  <span>TikTok</span>
                  <span className="ml-auto rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">Coming soon</span>
                </li>
              </ul>
            )}
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-800">Media</legend>
            <div className="flex flex-wrap items-stretch gap-3">
              {media.filter((m) => selectedMedia.has(m.id)).map((item) => (
                <span key={item.id} className="relative block h-24 w-24 overflow-hidden rounded-xl ring-2 ring-blue-500">
                  {item.type === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center bg-slate-900 text-lg text-white">▶</span>
                  )}
                  <button type="button" aria-label="Remove media" disabled={!canEdit}
                    onClick={() => toggle(selectedMedia, item.id, setSelectedMedia)}
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/80 text-xs text-white">×</button>
                </span>
              ))}
              <Link href="/dashboard/media"
                className="flex h-24 w-32 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-blue-200 bg-blue-50/40 text-center text-sm font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50">
                <span className="text-lg text-blue-600">▣</span>
                Add media
                <span className="px-2 text-[11px] font-normal text-slate-500">Image, video or GIF (from Media library)</span>
              </Link>
            </div>
            {media.length > 0 ? (
              <ul className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-8">
                {media.map((item) => {
                  const checked = selectedMedia.has(item.id);
                  return (
                    <li key={item.id}>
                      <label className={`block cursor-pointer overflow-hidden rounded-lg border-2 ${checked ? "border-blue-600" : "border-transparent"}`}>
                        <input type="checkbox" name="mediaIds" value={item.id} checked={checked}
                          disabled={!canEdit}
                          onChange={() => toggle(selectedMedia, item.id, setSelectedMedia)} className="sr-only" />
                        {item.type === "image" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.url} alt="" className="aspect-square w-full object-cover" />
                        ) : (
                          <span className="flex aspect-square w-full items-center justify-center bg-slate-900 text-lg text-white">▶</span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-600">No media yet — upload on the Media page.</p>
            )}
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-slate-800">🗓 Schedule</legend>
            <div className="space-y-2.5 text-sm text-slate-700">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="radio" name="scheduleModeUi" checked={scheduleMode === "publish"}
                  onChange={() => setScheduleMode("publish")} disabled={!canEdit} className="h-4 w-4 accent-blue-600" />
                Publish now
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="scheduleModeUi" checked={scheduleMode === "later"}
                    onChange={() => setScheduleMode("later")} disabled={!canEdit} className="h-4 w-4 accent-blue-600" />
                  Schedule for later
                </label>
                <Input type="date" aria-label="Schedule date" value={schedDate}
                  onChange={(e) => { setSchedDate(e.target.value); setScheduleMode("later"); }}
                  disabled={!canEdit} className="!w-[175px]" />
                <Input type="time" aria-label="Schedule time" value={schedTime}
                  onChange={(e) => { setSchedTime(e.target.value); setScheduleMode("later"); }}
                  disabled={!canEdit} className="!w-[175px]" />
                <span className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">🌐 {timezone}</span>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <input type="radio" name="scheduleModeUi" checked={scheduleMode === "draft"}
                  onChange={() => setScheduleMode("draft")} disabled={!canEdit} className="h-4 w-4 accent-blue-600" />
                Save as draft
              </label>
            </div>
          </fieldset>

          {canEdit ? (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              <Button type="submit" name="intent" value="draft" variant="secondary" className="flex-1">▤ Save draft</Button>
              <Button type="submit" name="intent" value="review" variant="secondary" className="flex-1">◉ Send for review</Button>
              {canManage ? (
                <Button type="submit" name="intent" value="schedule" className="flex-1">
                  {scheduleMode === "publish" ? "Approve + publish now" : "🗓 Approve + schedule"}
                </Button>
              ) : (
                <span className="self-center text-xs text-slate-500">Only managers can approve + schedule.</span>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-600">Your role can view posts but not create or edit them.</p>
          )}
        </form>
      </div>

      {/* Right rail */}
      <div className="space-y-5">
        <div className={card}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><span className="text-blue-600">◉</span> Preview</h2>
            <div className="flex rounded-full bg-slate-50 p-1 ring-1 ring-slate-200">
              {(["facebook", "instagram"] as const).map((platform) => {
                const account = accounts.find((a) => a.platform === platform);
                const active = previewAccount?.platform === platform;
                return (
                  <button key={platform} type="button" disabled={!account}
                    onClick={() => account && setPreviewAccountId(account.id)}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold capitalize transition disabled:opacity-40 ${active ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-500"}`}>
                    <PlatformIcon platform={platform} /> {platform}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
            <div className="flex items-center gap-2 p-3">
              <PlatformIcon platform={previewAccount?.platform ?? "facebook"} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {previewAccount?.platform === "instagram" && previewAccount.username
                    ? previewAccount.username : (previewAccount?.name ?? clientName)}
                </p>
                <p className="text-xs text-slate-500">Just now · 🌐</p>
              </div>
              <span className="ml-auto text-slate-400" aria-hidden>···</span>
            </div>
            <p className="whitespace-pre-wrap px-3 pb-3 text-sm text-slate-800">
              {previewCaption || "Your caption will appear here…"}
            </p>
            {previewMedia ? (
              previewMedia.type === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewMedia.url} alt="" className="w-full object-cover" />
              ) : (
                <video src={previewMedia.url} controls className="w-full bg-black" />
              )
            ) : null}
            <div className="flex items-center justify-around border-t border-slate-100 py-2 text-xs font-medium text-slate-500" aria-hidden>
              <span>👍 Like</span><span>💬 Comment</span><span>↗ Share</span>
            </div>
          </div>
        </div>

        <div className={card}>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><span className="text-violet-600">✦</span> AI Assistant</h2>
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {[
              { icon: "▤", label: "Write a better caption", action: () => runAi("caption") },
              { icon: "#", label: "Suggest hashtags", action: () => runAi("hashtags") },
              { icon: "✎", label: "Improve your title", action: () => runAi("title") },
            ].map((row) => (
              <li key={row.label}>
                <button type="button" disabled={!canEdit || aiPending} onClick={row.action}
                  className="flex w-full items-center gap-3 py-3 text-left font-medium text-slate-700 transition hover:text-blue-700 disabled:opacity-50">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-50 text-violet-600">{row.icon}</span>
                  {row.label}<span className="ml-auto text-slate-400">›</span>
                </button>
              </li>
            ))}
            <li>
              <Link href="/dashboard/agent" className="flex w-full items-center gap-3 py-3 font-medium text-slate-700 transition hover:text-blue-700">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-50 text-violet-600">▦</span>
                Create post variations<span className="ml-auto text-slate-400">›</span>
              </Link>
            </li>
          </ul>
          {aiNote ? <p className="mt-2 text-xs text-slate-600">{aiNote}</p> : null}
        </div>

        <div className={card}>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900"><span className="text-emerald-600">✔</span> Post checklist</h2>
          <ul className="mt-3 space-y-2.5 text-sm">
            {checklist.map((item) => (
              <li key={item.label} className="flex items-center gap-2.5">
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${item.done ? "bg-emerald-500 text-white" : "border border-slate-300 text-transparent"}`}>✓</span>
                <span className={item.done ? "text-slate-800" : "text-slate-500"}>{item.label}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
