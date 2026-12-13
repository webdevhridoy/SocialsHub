import "server-only";

/**
 * OpenAI chat client (M9) — server-only. OPENAI_API_KEY never leaves
 * the server and is never included in prompts. JSON mode, bounded
 * timeout, typed results: callers fall back to deterministic
 * templates (clearly labeled) on no-key / HTTP / timeout / parse
 * failure instead of failing the user's action.
 */

export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const TIMEOUT_MS = 30_000;

export function openAiModel(): string {
  return process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
}

export function isOpenAiConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export type ChatJsonResult =
  | {
      ok: true;
      content: string;
      model: string;
      promptTokens: number | null;
      completionTokens: number | null;
    }
  | { ok: false; code: "no_key" | "http" | "timeout" | "network" | "empty"; error: string };

export async function chatJson(options: {
  system: string;
  user: string;
  maxTokens?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ChatJsonResult> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, code: "no_key", error: "OPENAI_API_KEY is not set." };
  }
  const model = openAiModel();
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetchImpl(OPENAI_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        temperature: 0.7,
        max_tokens: options.maxTokens ?? 4000,
        messages: [
          { role: "system", content: options.system },
          { role: "user", content: options.user },
        ],
      }),
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      code: aborted ? "timeout" : "network",
      error: aborted ? "OpenAI request timed out." : "Could not reach OpenAI.",
    };
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    // Status only — never echo response bodies that might contain keys.
    return { ok: false, code: "http", error: `OpenAI returned HTTP ${response.status}.` };
  }

  let data: {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    model?: string;
  };
  try {
    data = await response.json();
  } catch {
    return { ok: false, code: "empty", error: "OpenAI returned invalid JSON." };
  }
  const content = data.choices?.[0]?.message?.content;
  if (!content) return { ok: false, code: "empty", error: "OpenAI returned no content." };

  return {
    ok: true,
    content,
    model: data.model ?? model,
    promptTokens: data.usage?.prompt_tokens ?? null,
    completionTokens: data.usage?.completion_tokens ?? null,
  };
}
