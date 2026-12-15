"use client";

import { useMemo, useState, useTransition } from "react";
import { savePost } from "@/lib/actions/post-actions";
import { captionAssistAction } from "@/lib/actions/ai-actions";
import { applyCaptionTemplate } from "@/lib/caption-templates";
import { Button, Card, Input, Label, Textarea } from "@/components/ui/primitives";

export interface ComposerAccount {
  id: string;
  platform: "facebook" | "instagram";
  name: string;
  username: string | null;
}

export interface ComposerMedia {
  id: string;
  url: string;
  type: "image" | "video";
}

export interface ComposerTemplate {
  id: string;
  title: string;
  body: string;
  hashtags: string | null;
  firstComment: string | null;
}

export interface ComposerInitialPost {
  id: string;
  title: string;
  baseCaption: string;
  firstComment: string;
  status: string;
  scheduledAtLocal: string; // datetime-local value in client timezone
  destinations: { socialAccountId: string; caption: string }[];
  mediaIds: string[];
}

/** Instagram adaptation: strip URLs (not clickable), append hashtags. */
function adaptForInstagram(caption: string, hashtags: string): string {
  let text = caption
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const tags = hashtags
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith("#") ? t : `#${t}`))
    .join(" ");
  if (tags && !text.includes(tags)) text = `${text}\n\n${tags}`;
  return text;
}

export function ComposerForm({
  clientId,
  clientName,
  accounts,
  media,
  templates,
  clientWebsite,
  clientWhatsapp,
  initial,
  canEdit,
  canManage,
}: {
  clientId: string;
  clientName: string;
  accounts: ComposerAccount[];
  media: ComposerMedia[];
  templates: ComposerTemplate[];
  clientWebsite: string | null;
  clientWhatsapp: string | null;
  initial: ComposerInitialPost | null;
  canEdit: boolean;
  canManage: boolean;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [baseCaption, setBaseCaption] = useState(initial?.baseCaption ?? "");
  const [hashtags, setHashtags] = useState("");
  const [firstComment, setFirstComment] = useState(initial?.firstComment ?? "");
  const [scheduledAt, setScheduledAt] = useState(initial?.scheduledAtLocal ?? "");
  const [selectedAccounts, setSelectedAccounts] = useState<Set<string>>(
    new Set(initial?.destinations.map((d) => d.socialAccountId) ?? []),
  );
  const [captions, setCaptions] = useState<Record<string, string>>(
    Object.fromEntries(
      (initial?.destinations ?? []).map((d) => [d.socialAccountId, d.caption]),
    ),
  );
  const [selectedMedia, setSelectedMedia] = useState<Set<string>>(
    new Set(initial?.mediaIds ?? []),
  );
  const [previewAccountId, setPreviewAccountId] = useState<string | null>(
    initial?.destinations[0]?.socialAccountId ?? accounts[0]?.id ?? null,
  );

  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiPending, startAi] = useTransition();

  function runAiCaption() {
    startAi(async () => {
      const result = await captionAssistAction(clientId, title || baseCaption || clientName);
      if (result.ok && result.caption) {
        const suggestion = result.caption;
        if (!title) setTitle(suggestion.title);
        setBaseCaption(suggestion.captionBn);
        if (suggestion.hashtags.length > 0) setHashtags(suggestion.hashtags.join(" "));
        setCaptions((prev) => {
          const next = { ...prev };
          for (const account of accounts) {
            next[account.id] =
              account.platform === "instagram" && suggestion.captionIg
                ? suggestion.captionIg
                : suggestion.captionBn;
          }
          return next;
        });
        setAiNote(
          (result.source === "openai" ? "AI caption inserted — review before saving." : `Template caption inserted (${result.note ?? "fallback"}) — review before saving.`) +
            (result.priceFlags.length > 0
              ? ` ⚠ Possible invented price: ${result.priceFlags.join(", ")} — verify!`
              : ""),
        );
      } else {
        setAiNote(result.note ?? "AI caption failed.");
      }
    });
  }

  const previewAccount = accounts.find((a) => a.id === previewAccountId) ?? null;
  const previewCaption = previewAccount
    ? (captions[previewAccount.id] ?? baseCaption)
    : baseCaption;
  const previewMedia = useMemo(
    () => media.find((m) => selectedMedia.has(m.id)) ?? null,
    [media, selectedMedia],
  );

  function toggle(set: Set<string>, id: string, apply: (s: Set<string>) => void) {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    apply(next);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Card>
        <h2 className="text-base font-semibold text-slate-900">
          {initial ? `Edit post — ${clientName}` : `New post — ${clientName}`}
          {initial ? (
            <span className="ml-2 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold capitalize text-slate-600">
              {initial.status.replace(/_/g, " ")}
            </span>
          ) : null}
        </h2>

        <form action={savePost} className="mt-4 space-y-4">
          <input type="hidden" name="clientId" value={clientId} />
          {initial ? <input type="hidden" name="postId" value={initial.id} /> : null}

          <div>
            <Label htmlFor="title">Title (internal)</Label>
            <Input
              id="title"
              name="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Smart Nirani — winter offer"
              required
              disabled={!canEdit}
            />
          </div>

          {templates.length > 0 && canEdit ? (
            <div>
              <Label htmlFor="captionTemplate">Caption template (one click)</Label>
              <select
                id="captionTemplate"
                defaultValue=""
                onChange={(e) => {
                  const template = templates.find((t) => t.id === e.target.value);
                  if (!template) return;
                  setBaseCaption(
                    applyCaptionTemplate(template.body, {
                      clientName,
                      website: clientWebsite,
                      whatsapp: clientWhatsapp,
                    }),
                  );
                  if (template.hashtags) setHashtags(template.hashtags);
                  if (template.firstComment) setFirstComment(template.firstComment);
                  e.target.value = "";
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Apply a saved template…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                Placeholders {"{client}"}, {"{website}"}, {"{whatsapp}"} fill automatically. Review before saving.
              </p>
            </div>
          ) : null}

          <div>
            <Label htmlFor="baseCaption">Base caption</Label>
            <Textarea
              id="baseCaption"
              name="baseCaption"
              rows={5}
              value={baseCaption}
              onChange={(e) => setBaseCaption(e.target.value)}
              placeholder="আপনার পোস্টের মূল ক্যাপশন লিখুন…"
              required
              disabled={!canEdit}
            />
          </div>

          {canEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="secondary" onClick={runAiCaption} disabled={aiPending}>
                {aiPending ? "Writing…" : "✨ AI caption (from title/topic)"}
              </Button>
              {aiNote ? <span className="text-xs text-slate-600">{aiNote}</span> : null}
            </div>
          ) : null}

          <div>
            <Label htmlFor="hashtags">Hashtags (used by “Adapt for Instagram”)</Label>
            <Input
              id="hashtags"
              name="hashtags"
              value={hashtags}
              onChange={(e) => setHashtags(e.target.value)}
              placeholder="#KrishiBazar #কৃষি #Rangpur"
              disabled={!canEdit}
            />
          </div>

          <div>
            <Label htmlFor="firstComment">
              Auto first comment (optional, your own words)
            </Label>
            <Textarea
              id="firstComment"
              name="firstComment"
              rows={2}
              value={firstComment}
              onChange={(e) => setFirstComment(e.target.value)}
              placeholder="e.g. অর্ডার করতে ইনবক্স করুন — posted as the first comment after publishing"
              disabled={!canEdit}
            />
            <p className="mt-1 text-xs text-slate-500">
              Posted best-effort after each destination publishes. Leave empty for none.
            </p>
          </div>

          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-700">
              Destinations
            </legend>
            {accounts.length === 0 ? (
              <p className="text-sm text-slate-600">
                No connected accounts for this client yet. Connect Meta on the{" "}
                <a className="font-medium text-brand-600 underline" href="/dashboard/accounts">
                  Accounts
                </a>{" "}
                page first — you can still save a draft.
              </p>
            ) : (
              <ul className="space-y-3">
                {accounts.map((account) => {
                  const checked = selectedAccounts.has(account.id);
                  return (
                    <li
                      key={account.id}
                      className="rounded-xl border border-slate-200 p-3"
                    >
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-800">
                        <input
                          type="checkbox"
                          name="destinationIds"
                          value={account.id}
                          checked={checked}
                          disabled={!canEdit}
                          onChange={() => {
                            toggle(selectedAccounts, account.id, setSelectedAccounts);
                            if (!captions[account.id]) {
                              setCaptions((c) => ({
                                ...c,
                                [account.id]: baseCaption,
                              }));
                            }
                            setPreviewAccountId(account.id);
                          }}
                          className="h-4 w-4 accent-brand-600"
                        />
                        <span
                          className={`flex h-6 w-6 items-center justify-center rounded-md text-xs font-extrabold text-white ${
                            account.platform === "facebook" ? "bg-blue-600" : "bg-pink-600"
                          }`}
                          aria-hidden
                        >
                          {account.platform === "facebook" ? "f" : "◎"}
                        </span>
                        {account.name}
                        <span className="font-normal capitalize text-slate-500">
                          · {account.platform}
                          {account.username ? ` · @${account.username}` : ""}
                        </span>
                      </label>
                      {checked ? (
                        <div className="mt-2 space-y-2">
                          <Textarea
                            name={`caption_${account.id}`}
                            rows={4}
                            value={captions[account.id] ?? baseCaption}
                            onChange={(e) =>
                              setCaptions((c) => ({
                                ...c,
                                [account.id]: e.target.value,
                              }))
                            }
                            onFocus={() => setPreviewAccountId(account.id)}
                            disabled={!canEdit}
                            aria-label={`Caption for ${account.name}`}
                          />
                          {account.platform === "instagram" && canEdit ? (
                            <Button
                              type="button"
                              variant="secondary"
                              className="px-2 py-1 text-xs"
                              onClick={() =>
                                setCaptions((c) => ({
                                  ...c,
                                  [account.id]: adaptForInstagram(
                                    c[account.id] ?? baseCaption,
                                    hashtags,
                                  ),
                                }))
                              }
                            >
                              Adapt for Instagram (remove links, add hashtags)
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </fieldset>

          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-700">
              Media (from library)
            </legend>
            {media.length === 0 ? (
              <p className="text-sm text-slate-600">
                No media yet — upload on the{" "}
                <a className="font-medium text-brand-600 underline" href="/dashboard/media">
                  Media
                </a>{" "}
                page.
              </p>
            ) : (
              <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {media.map((item) => {
                  const checked = selectedMedia.has(item.id);
                  return (
                    <li key={item.id}>
                      <label
                        className={`block cursor-pointer overflow-hidden rounded-lg border-2 ${
                          checked ? "border-brand-600" : "border-transparent"
                        }`}
                      >
                        <input
                          type="checkbox"
                          name="mediaIds"
                          value={item.id}
                          checked={checked}
                          disabled={!canEdit}
                          onChange={() =>
                            toggle(selectedMedia, item.id, setSelectedMedia)
                          }
                          className="sr-only"
                        />
                        {item.type === "image" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.url}
                            alt=""
                            className="aspect-square w-full object-cover"
                          />
                        ) : (
                          <span className="flex aspect-square w-full items-center justify-center bg-slate-900 text-lg text-white">
                            ▶
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </fieldset>

          <div>
            <Label htmlFor="scheduledAt">Schedule date &amp; time (client timezone)</Label>
            <Input
              id="scheduledAt"
              name="scheduledAt"
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              disabled={!canEdit}
            />
          </div>

          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" name="intent" value="draft" variant="secondary">
                Save draft
              </Button>
              <Button type="submit" name="intent" value="review" variant="secondary">
                Submit for review
              </Button>
              {canManage ? (
                <Button type="submit" name="intent" value="schedule">
                  Approve + schedule
                </Button>
              ) : (
                <span className="self-center text-xs text-slate-500">
                  Only managers can approve + schedule.
                </span>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-600">
              Your role can view posts but not create or edit them.
            </p>
          )}
        </form>
      </Card>

      {/* Live preview */}
      <div className="space-y-4">
        <Card>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Preview</h2>
            {accounts.length > 1 ? (
              <select
                value={previewAccountId ?? ""}
                onChange={(e) => setPreviewAccountId(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-1 text-xs"
                aria-label="Preview destination"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.platform === "facebook" ? "Facebook" : "Instagram"} — {a.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
            <div className="flex items-center gap-2 p-3">
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-extrabold text-white ${
                  previewAccount?.platform === "instagram"
                    ? "bg-gradient-to-tr from-amber-500 via-pink-600 to-purple-600"
                    : "bg-blue-600"
                }`}
                aria-hidden
              >
                {(previewAccount?.name ?? clientName).slice(0, 1)}
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {previewAccount?.platform === "instagram" && previewAccount.username
                    ? previewAccount.username
                    : (previewAccount?.name ?? clientName)}
                </p>
                <p className="text-xs capitalize text-slate-500">
                  {previewAccount?.platform ?? "facebook"} preview
                </p>
              </div>
            </div>
            {previewMedia ? (
              previewMedia.type === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewMedia.url} alt="" className="w-full object-cover" />
              ) : (
                <video src={previewMedia.url} controls className="w-full bg-black" />
              )
            ) : null}
            <p className="whitespace-pre-wrap p-3 text-sm text-slate-800">
              {previewCaption || "Your caption will appear here…"}
            </p>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Preview only — actual publishing happens in M4.
          </p>
        </Card>
      </div>
    </div>
  );
}
