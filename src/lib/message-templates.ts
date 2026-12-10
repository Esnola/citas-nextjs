import { z } from "zod";

export const templateKinds = ["confirmation", "reschedule", "cancellation", "reminder"] as const;
export const templateVariables = ["patientName", "clinicName", "clinicAddress", "dateLabel", "timeLabel", "manageUrl"] as const;
// Application limit shared by native lists and the numeric fallback.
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
  action: z.enum(["reply", "confirm", "cambiar", "anular"]).default("reply"),
  description: z.string().trim().max(80).refine(v => issues(v, false) && !/[\n{}]/u.test(v)).default(""),
  rowId: z.string().regex(/^(reply|confirm|cambiar|anular):[a-f0-9-]{36}\.[1-3]:[a-f0-9-]{36}$/).optional(),
});
const listText = (max: number) => z.string().trim().min(1).max(max).refine(v => issues(v, false) && !/[\n{}]/u.test(v));
export const listSettings = z.strictObject({
  title: listText(60).default("Gestión de cita"),
  footer: listText(60).default("Selecciona una opción"),
  button: listText(20).default("Responder"),
  section: listText(40).default("Tu cita"),
});
export const messageTemplateInput = z.strictObject({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(100),
  kind: z.enum(templateKinds), channel: z.enum(["email", "whatsapp"]),
  interactive: z.boolean().default(false),
  list: listSettings.default({title:"Gestión de cita",footer:"Selecciona una opción",button:"Responder",section:"Tu cita"}),
  subject: z.string().trim().min(1).max(120).refine(v => issues(v, false) && !/[\r\n]/u.test(v)),
  body: z.string().trim().min(1).max(999).refine(v => issues(v, true)),
  buttons: z.array(option).max(MAX_REPLY_OPTIONS),
  version: z.number().int().positive(),
}).superRefine((v, ctx) => {
  if (v.channel === "email" && v.buttons.length) ctx.addIssue({code: "custom", path: ["buttons"], message: "Las opciones de respuesta solo son para WhatsApp."});
  if (v.channel === "email" && v.interactive) ctx.addIssue({code: "custom", path: ["interactive"], message: "La lista nativa solo es para WhatsApp."});
  if (v.buttons.some(b => b.rowId)) ctx.addIssue({code: "custom", path: ["buttons"], message: "Los identificadores se generan al encolar el mensaje."});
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
  list: z.strictObject({
    title: listText(60), description: z.string().min(1).max(999),
    footer: listText(60), button: listText(20), section: listText(40),
  }).optional(),
});
export type RenderedContent = z.infer<typeof renderedContentSchema>;
export function renderMessage(t: MessageTemplate, values: Record<string, string>, notificationId?: string): RenderedContent {
  const replace = (s: string) => s.replace(/{{([^{}]+)}}/g, (_, k: string) => {
    const value = values[k];
    if (typeof value !== "string" || /[{}<>]/u.test(value) || [...value].some(c => c.charCodeAt(0)<32)) throw new Error("INVALID_TEMPLATE_VALUE");
    return value;
  });
  const buttons = t.buttons.map((b, i) => ({
    ...b, ...(notificationId && values.appointmentId ? {rowId: `${b.action}:${notificationId}.${i+1}:${values.appointmentId}`} : {}),
  }));
  const subject = replace(t.subject), body = replace(t.body), message = body + numericOptions(buttons);
  const list = t.channel === "whatsapp" && t.interactive && buttons.length
    ? {...t.list, description: body} : undefined;
  if (list && (Object.values(list).join("").length + buttons.map(b => b.label+b.description).join("").length >= 1000))
    throw new Error("TEMPLATE_TOO_LONG");
  const urls = message.match(/(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|tel:|javascript:|data:)[^\s]+/giu) ?? [];
  if (urls.length > 1 || urls.some(u => { try { const x = new URL(u); return x.protocol !== "https:" || !!x.username || !!x.password; } catch { return true; } }))
    throw new Error("INVALID_TEMPLATE_URL");
  return renderedContentSchema.parse({subject, message, buttons, ...(list ? {list} : {}), templateVersion: `admin-v${t.version}`});
}
