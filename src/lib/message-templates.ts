import { z } from "zod";

export const templateKinds = ["confirmation", "reschedule", "cancellation"] as const;
export const templateVariables = ["patientName", "clinicName", "clinicAddress", "dateLabel", "timeLabel", "manageUrl"] as const;
// Numeric options are an application fallback, NOT a claimed Wawp native-button limit.
export const MAX_REPLY_OPTIONS = 3;
const clinical = /\b(diagn[oó]stic\w*|tratamiento\w*|patolog[ií]\w*|medicaci[oó]n|historial cl[ií]nico|seguro m[eé]dico|endodoncia\w*|implante\w*)\b/iu;
function issues(text: string, links: boolean) {
  const vars = [...text.matchAll(/{{([^{}]+)}}/g)].map(m => m[1]);
  const stripped = text.replace(/{{[^{}]+}}/g, "");
  if (/[{}<>]/u.test(stripped) || [...stripped].some(c => c.charCodeAt(0) < 32 && c !== "\n") ||
      vars.some(v => !templateVariables.includes(v as typeof templateVariables[number])) || clinical.test(text)) return false;
  if (/(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:)/iu.test(text)) {
    const urls = text.match(/(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:)[^\s]+/giu) ?? [];
    if (urls.some(u => { try { const x = new URL(u); return x.protocol !== "https:" || !!x.username || !!x.password; } catch { return true; } })) return false;
  }
  const ctas = (text.match(/{{manageUrl}}/g) ?? []).length + (text.match(/https:\/\/[^\s]+/giu) ?? []).length;
  return links ? ctas <= 1 : ctas === 0;
}
export const plainReply = z.string().trim().min(1).max(999).refine(v => issues(v, true) && !/[{}]/u.test(v), {
  message: "Solo texto administrativo, sin datos clínicos, HTML ni variables; una URL HTTPS como máximo.",
});
const option = z.strictObject({
  label: z.string().trim().min(1).max(40).refine(v => issues(v, false) && !/[\n{}]/u.test(v)),
  reply: plainReply.refine(v => !/https:\/\/|\bwww\./iu.test(v)).pipe(z.string().max(300)),
});
export const messageTemplateInput = z.strictObject({
  kind: z.enum(templateKinds), channel: z.enum(["email", "whatsapp"]),
  subject: z.string().trim().min(1).max(120).refine(v => issues(v, false) && !/[\r\n]/u.test(v)),
  body: z.string().trim().min(1).max(999).refine(v => issues(v, true)),
  buttons: z.array(option).max(MAX_REPLY_OPTIONS),
  version: z.number().int().positive(),
}).superRefine((v, ctx) => {
  if (v.channel === "email" && v.buttons.length) ctx.addIssue({code: "custom", path: ["buttons"], message: "Las opciones de respuesta solo son para WhatsApp."});
  if (new Set(v.buttons.map(b => b.label.toLocaleLowerCase("es-ES"))).size !== v.buttons.length)
    ctx.addIssue({code: "custom", path: ["buttons"], message: "Las opciones deben ser distintas."});
  if (v.body.length + numericOptions(v.buttons).length >= 1000)
    ctx.addIssue({code: "custom", path: ["body"], message: "El mensaje con opciones debe tener menos de 1000 caracteres."});
});
export type MessageTemplate = z.infer<typeof messageTemplateInput>;
export function numericOptions(buttons: {label: string}[]) {
  return buttons.length ? "\n\nResponde con un número:\n" + buttons.map((b, i) => `${i + 1}. ${b.label}`).join("\n") : "";
}
export const renderedContentSchema = z.strictObject({
  subject: z.string().min(1).max(120).refine(v => !/[\r\n<>]/u.test(v) && !/(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:)/iu.test(v)),
  message: z.string().min(1).max(999),
  templateVersion: z.string().regex(/^[A-Za-z0-9._-]{1,40}$/),
  buttons: z.array(option).max(MAX_REPLY_OPTIONS),
});
export type RenderedContent = z.infer<typeof renderedContentSchema>;
export function renderMessage(t: MessageTemplate, values: Record<string, string>): RenderedContent {
  const replace = (s: string) => s.replace(/{{([^{}]+)}}/g, (_, k: string) => {
    const value = values[k];
    if (typeof value !== "string" || /[{}<>]/u.test(value) || [...value].some(c => c.charCodeAt(0)<32)) throw new Error("INVALID_TEMPLATE_VALUE");
    return value;
  });
  const subject = replace(t.subject), message = replace(t.body) + numericOptions(t.buttons);
  const urls = message.match(/(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:)[^\s]+/giu) ?? [];
  if (urls.length > 1 || urls.some(u => { try { const x = new URL(u); return x.protocol !== "https:" || !!x.username || !!x.password; } catch { return true; } }))
    throw new Error("INVALID_TEMPLATE_URL");
  return renderedContentSchema.parse({subject, message, buttons: t.buttons, templateVersion: `admin-v${t.version}`});
}
