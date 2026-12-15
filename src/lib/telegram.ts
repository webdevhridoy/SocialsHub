/**
 * Telegram alerts (Phase 1) — Bot API sendMessage, server-only use.
 *
 * Automation-terms check (2026-12-15, Telegram Bots FAQ / Bot API
 * docs): bots must avoid >1 message/sec to a single chat, >20/min
 * to a group, ~30/sec bulk; exceeding returns HTTP 429 with
 * parameters.retry_after (seconds to wait). Message text limit is
 * 4096 chars. This module therefore: sends to ONE owner chat only
 * (no broadcast/spam), serializes sends with >=1.1s spacing,
 * truncates to 4096 chars, and on 429 waits retry_after (capped)
 * once before giving up. Inert when env vars are unset.
 */

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export function telegramConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): TelegramConfig | null {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) return null;
  return { botToken, chatId };
}

export const TELEGRAM_MAX_CHARS = 4096;
const MIN_SEND_GAP_MS = 1100;
const MAX_RETRY_WAIT_MS = 10_000;

let lastSendAt = 0;
let sendChain: Promise<unknown> = Promise.resolve();

export interface TelegramSendResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

type FetchFn = typeof fetch;

async function sendOnce(
  config: TelegramConfig,
  text: string,
  fetchFn: FetchFn,
  sleep: (ms: number) => Promise<void>,
): Promise<TelegramSendResult> {
  const gap = lastSendAt + MIN_SEND_GAP_MS - Date.now();
  if (gap > 0) await sleep(gap);
  lastSendAt = Date.now();
  let response: Response;
  try {
    response = await fetchFn(
      `https://api.telegram.org/bot${config.botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: config.chatId,
          text: text.slice(0, TELEGRAM_MAX_CHARS),
          disable_web_page_preview: true,
        }),
        cache: "no-store",
      },
    );
  } catch {
    return { ok: false, error: "Could not reach Telegram Bot API." };
  }
  const body = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    parameters?: { retry_after?: number };
  };
  if (response.ok && body.ok) return { ok: true };
  if (response.status === 429) {
    const waitMs = Math.min(
      (body.parameters?.retry_after ?? 1) * 1000,
      MAX_RETRY_WAIT_MS,
    );
    await sleep(waitMs);
    lastSendAt = 0; // retry_after already waited; don't double-wait
    return sendOnce(config, text, fetchFn, sleep);
  }
  // Never include the bot token; Telegram description is safe.
  return {
    ok: false,
    error: body.description ?? `Telegram HTTP ${response.status}`,
  };
}

/** Best-effort: never throws. Skipped (inert) when not configured. */
export function sendTelegramAlert(
  text: string,
  options: {
    config?: TelegramConfig | null;
    fetchFn?: FetchFn;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<TelegramSendResult> {
  const config =
    options.config === undefined ? telegramConfigFromEnv() : options.config;
  if (!config) return Promise.resolve({ ok: false, skipped: true });
  const fetchFn = options.fetchFn ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const run = () => sendOnce(config, text, fetchFn, sleep);
  const result = sendChain.then(run, run);
  sendChain = result.catch(() => undefined);
  return result;
}

export function formatPublishAlert(input: {
  ok: boolean;
  clientName: string;
  platform: string;
  title: string;
  externalUrl?: string | null;
  error?: string;
}): string {
  const lines = [
    input.ok ? "✅ SocialsHub published" : "❌ SocialsHub publish failed",
    `${input.clientName} · ${input.platform}`,
    input.title,
  ];
  if (input.ok && input.externalUrl) lines.push(input.externalUrl);
  if (!input.ok && input.error) lines.push(input.error.slice(0, 500));
  return lines.join("\n");
}

export function formatDailyReport(input: {
  dateKey: string;
  publishedYesterday: number;
  scheduledToday: number;
  failedOpen: number;
  openComments: number;
  openLeads: number;
}): string {
  return [
    `📊 SocialsHub daily report — ${input.dateKey}`,
    `Published yesterday: ${input.publishedYesterday}`,
    `Scheduled today: ${input.scheduledToday}`,
    `Failed (needs attention): ${input.failedOpen}`,
    `Open comments: ${input.openComments} (leads: ${input.openLeads})`,
  ].join("\n");
}

/** Viral = engagement at/above a milestone AND >=3x the median post. */
export function viralMilestone(
  engagement: number,
  medianEngagement: number,
): number | null {
  const milestones = [10000, 5000, 2500, 1000, 500, 250, 100];
  if (medianEngagement > 0 && engagement < medianEngagement * 3) return null;
  return milestones.find((m) => engagement >= m) ?? null;
}
