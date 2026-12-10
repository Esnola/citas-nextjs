import { z } from "zod";
const optional = z.string().trim().default("");
const LOCAL_SMTP_HOSTS = ["localhost","127.0.0.1","::1","[::1]"];
export const isLocalDevSmtp = (host:string,nodeEnv:string) => nodeEnv !== "production" && LOCAL_SMTP_HOSTS.includes(host);
export const isInsecureLocalSmtp = (host:string,allow:boolean) => allow && ["127.0.0.1","localhost"].includes(host);
const bool = z.enum(["true","false"]).default("false").transform(v => v === "true");
export const envSchema = z.object({
  NODE_ENV: z.enum(["development","test","production"]).default("development"),
  DATABASE_URL: z.url().refine(v => /^postgres(ql)?:/.test(v)),
  DATABASE_POOL_MAX: z.coerce.number().int().min(10).max(20).default(10),
  DATABASE_TLS_MODE: z.enum(["disable","verify-full"]).default("verify-full"),
  DATABASE_CA: optional,
  AUTH_SECRET: z.string().min(32),
  AUTH_URL: z.url(),
  AUTH_EMAIL_ENABLED: bool,
  SMTP_HOST: optional, SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: bool, SMTP_ALLOW_INSECURE_LOCAL: bool, SMTP_USER: optional, SMTP_PASSWORD: optional, SMTP_FROM: optional,
  ADMIN_EMAILS: optional, TRUST_PROXY: bool,
  NOTIFICATIONS_ENABLED: bool,
  GCAL_MIRROR_ENABLED: bool,
  N8N_GCAL_WEBHOOK_URL: optional,
  TEST_PHONE_ALLOWLIST: optional.transform(v => v ? v.split(",").map(phone => phone.trim()) : [])
    .pipe(z.array(z.string().regex(/^\+[1-9]\d{7,14}$/))),
  MESSAGE_TEMPLATES_ENABLED: bool, CONVERSATION_REPLIES_ENABLED: bool,
  WHATSAPP_INBOUND_ENABLED: bool, WHATSAPP_SYNC_ENABLED: bool,
  WAWP_INSTANCE_ID: optional, WAWP_ACCESS_TOKEN: optional, WAWP_WEBHOOK_SECRET: optional,
  CLINIC_NOTICE_EMAIL: optional.refine(v=>!v||z.email().max(254).safeParse(v).success)
    .transform(v=>v.toLowerCase()),
  CLINIC_NOTICE_WHATSAPP: optional.refine(v=>!v||/^\+[1-9]\d{7,14}$/.test(v)),
  N8N_CONVERSATIONS_SYNC_WEBHOOK_URL: optional,
  N8N_DISPATCH_WEBHOOK_URL: optional,
  N8N_WEBHOOK_SECRET: optional,N8N_CALLBACK_SECRET: optional,N8N_CALLBACK_PREVIOUS_SECRET: optional,
  RECIPIENT_HASH_SECRET: optional,CRON_SECRET: optional,
}).superRefine((e,ctx) => {
  if(e.GCAL_MIRROR_ENABLED || e.N8N_GCAL_WEBHOOK_URL){
    const parsed=z.url().safeParse(e.N8N_GCAL_WEBHOOK_URL);
    if(!parsed.success || new URL(parsed.data).protocol!=="https:" || new URL(parsed.data).username ||
      new URL(parsed.data).password || new URL(parsed.data).search || new URL(parsed.data).hash)
      ctx.addIssue({code:"custom",message:"HTTPS calendar webhook without credentials/query required",path:["N8N_GCAL_WEBHOOK_URL"]});
  }
  const notificationsActive = e.NOTIFICATIONS_ENABLED || e.TEST_PHONE_ALLOWLIST.length > 0;
  if(e.WAWP_WEBHOOK_SECRET && e.WAWP_WEBHOOK_SECRET.length<48)
    ctx.addIssue({code:"custom",message:"Wawp webhook secret requires at least 48 characters",path:["WAWP_WEBHOOK_SECRET"]});
  const u = new URL(e.DATABASE_URL);
  if(u.username!=="citas_app") ctx.addIssue({code:"custom",message:"Runtime must use citas_app",path:["DATABASE_URL"]});
  if ([...u.searchParams.keys()].some(k => k.startsWith("ssl"))) ctx.addIssue({code:"custom",message:"Configure TLS through DATABASE_TLS_MODE/CA, not URL parameters",path:["DATABASE_URL"]});
  if (!["localhost","127.0.0.1","[::1]"].includes(u.hostname) && (e.DATABASE_TLS_MODE !== "verify-full" || !e.DATABASE_CA)) ctx.addIssue({code:"custom",message:"Remote PostgreSQL requires verify-full and CA",path:["DATABASE_TLS_MODE"]});
  if (e.NODE_ENV === "production" && new URL(e.AUTH_URL).protocol !== "https:") ctx.addIssue({code:"custom",message:"Production requires HTTPS",path:["AUTH_URL"]});
  if (e.SMTP_ALLOW_INSECURE_LOCAL && (!isInsecureLocalSmtp(e.SMTP_HOST,true) || e.SMTP_SECURE)) ctx.addIssue({code:"custom",message:"Plain local SMTP opt-in requires 127.0.0.1/localhost and SMTP_SECURE=false",path:["SMTP_ALLOW_INSECURE_LOCAL"]});
  if (e.AUTH_EMAIL_ENABLED) for (const k of ((isLocalDevSmtp(e.SMTP_HOST,e.NODE_ENV) || isInsecureLocalSmtp(e.SMTP_HOST,e.SMTP_ALLOW_INSECURE_LOCAL)) ? ["SMTP_HOST","SMTP_FROM"] as const : ["SMTP_HOST","SMTP_USER","SMTP_PASSWORD","SMTP_FROM"] as const)) {
    if (!e[k]) ctx.addIssue({code:"custom",message:"Required when email enabled",path:[k]});
  }
  if (e.SMTP_FROM && !z.email().safeParse(e.SMTP_FROM).success) ctx.addIssue({code:"custom",message:"Use a plain verified sender email",path:["SMTP_FROM"]});
  for (const email of e.ADMIN_EMAILS.split(",").map(s => s.trim()).filter(Boolean)) if (!z.email().safeParse(email).success) ctx.addIssue({code:"custom",message:"Invalid admin email",path:["ADMIN_EMAILS"]});
  for(const key of ["N8N_WEBHOOK_SECRET","N8N_CALLBACK_SECRET","N8N_CALLBACK_PREVIOUS_SECRET","RECIPIENT_HASH_SECRET","CRON_SECRET"] as const){
    const required=key.startsWith("N8N_")?e.NOTIFICATIONS_ENABLED:notificationsActive;
    if((required||e[key])&&e[key].length<32&&key!=="N8N_CALLBACK_PREVIOUS_SECRET")ctx.addIssue({code:"custom",message:"Integration secret requires at least 32 characters",path:[key]});
    if(key==="N8N_CALLBACK_PREVIOUS_SECRET"&&e[key]&&e[key].length<32)ctx.addIssue({code:"custom",message:"Previous secret requires at least 32 characters",path:[key]});
  }
  if(e.NOTIFICATIONS_ENABLED||e.N8N_DISPATCH_WEBHOOK_URL){
    const url=z.url().safeParse(e.N8N_DISPATCH_WEBHOOK_URL);
    if(!url.success)ctx.addIssue({code:"custom",message:"Valid n8n webhook URL required",path:["N8N_DISPATCH_WEBHOOK_URL"]});
    else{
      const target=new URL(url.data);
      if(target.username||target.password||target.search||target.hash||!["http:","https:"].includes(target.protocol)||(e.NODE_ENV==="production"&&target.protocol!=="https:"))
        ctx.addIssue({code:"custom",message:"HTTPS n8n URL without embedded credentials, query or fragment required",path:["N8N_DISPATCH_WEBHOOK_URL"]});
    }
  }
  if (e.WHATSAPP_SYNC_ENABLED || e.N8N_CONVERSATIONS_SYNC_WEBHOOK_URL) {
    const target = z.url().safeParse(e.N8N_CONVERSATIONS_SYNC_WEBHOOK_URL);
    if (!target.success || new URL(target.data).protocol !== "https:" || new URL(target.data).username || new URL(target.data).password || new URL(target.data).search || new URL(target.data).hash)
      ctx.addIssue({code:"custom",message:"HTTPS sync webhook without credentials/query required",path:["N8N_CONVERSATIONS_SYNC_WEBHOOK_URL"]});
  }
  if (e.WHATSAPP_SYNC_ENABLED) {
    for (const key of ["N8N_WEBHOOK_SECRET","N8N_CALLBACK_SECRET"] as const)
      if (e[key].length < 32) ctx.addIssue({code:"custom",message:"Integration secret required",path:[key]});
    if (e.N8N_WEBHOOK_SECRET === e.N8N_CALLBACK_SECRET) ctx.addIssue({code:"custom",message:"Use distinct direction secrets",path:["N8N_CALLBACK_SECRET"]});
  }
  if(e.NOTIFICATIONS_ENABLED&&e.N8N_WEBHOOK_SECRET===e.N8N_CALLBACK_SECRET)ctx.addIssue({code:"custom",message:"Use distinct direction secrets",path:["N8N_CALLBACK_SECRET"]});
});
export type Env = z.infer<typeof envSchema>;
