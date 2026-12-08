import { z } from "zod";
export const emailSchema = z.email().max(254).transform(v => v.trim().toLowerCase());
export function normalizeEmail(value: string) { return emailSchema.parse(value.trim()); }
export function authId(value: unknown): string {
  const id = typeof value === "number" ? String(value) : value;
  return z.string().regex(/^[1-9]\d*$/).refine(s => Number.isSafeInteger(Number(s)) && Number(s) <= 2147483647).parse(id);
}
export function isAdminEmail(email: string, list: string) {
  return list.split(",").map(v => v.trim().toLowerCase()).filter(Boolean).includes(normalizeEmail(email));
}
export function allowedOrigin(request: Request, configuredUrl: string) {
  return request.headers.get("origin") === new URL(configuredUrl).origin;
}
