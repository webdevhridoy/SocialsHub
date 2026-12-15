/** Caption templates (Phase 1) — pure placeholder filling. */

export interface TemplateContext {
  clientName: string;
  website?: string | null;
  whatsapp?: string | null;
}

/**
 * Fill {client}, {website}, {whatsapp} placeholders. Unknown
 * placeholders are left untouched so the user sees and fixes them;
 * missing website/whatsapp collapse to empty (no invented links).
 */
export function applyCaptionTemplate(
  body: string,
  context: TemplateContext,
): string {
  return body
    .replaceAll("{client}", context.clientName)
    .replaceAll("{website}", context.website ?? "")
    .replaceAll("{whatsapp}", context.whatsapp ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
