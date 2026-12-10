import "server-only";
import { timingSafeEqual } from "node:crypto";
import { env } from "../env";
import { db } from "../db";
import { verify } from "../integrations/hmac";
import { fail } from "./errors";
import { quota } from "./api";
export function transportConfig(){
 const e=env();
 return {enabled:e.NOTIFICATIONS_ENABLED,testPhoneAllowlist:e.TEST_PHONE_ALLOWLIST,webhookUrl:e.N8N_DISPATCH_WEBHOOK_URL,webhookSecret:e.N8N_WEBHOOK_SECRET,recipientSecret:e.RECIPIENT_HASH_SECRET,appUrl:e.AUTH_URL,
  wawp:{instanceId:e.WAWP_INSTANCE_ID,accessToken:e.WAWP_ACCESS_TOKEN,webhookSecret:e.WAWP_WEBHOOK_SECRET}};
}
export function cronAuth(req:Request){
 const secret=env().CRON_SECRET,received=req.headers.get("authorization")??"",expected="Bearer "+secret;
 if(!secret||received.length!==expected.length||!timingSafeEqual(Buffer.from(received),Buffer.from(expected)))fail("UNAUTHENTICATED",401);
}
export async function signedBody(req:Request){
 const e=env();if(!e.N8N_CALLBACK_SECRET)fail("INTEGRATION_NOT_CONFIGURED",503);
 const reader=req.body?.getReader();if(!reader)fail("VALIDATION_ERROR",422);
 const parts:Uint8Array[]=[];let size=0;
 for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>16384){await reader.cancel();fail("PAYLOAD_TOO_LARGE",413);}parts.push(r.value);}
 const raw=Buffer.concat(parts);
 const signature=verify(e.N8N_CALLBACK_SECRET,req.method,new URL(req.url).pathname,req.headers,raw,Date.now(),e.N8N_CALLBACK_PREVIOUS_SECRET);
 // Authentication precedes quota: unauthenticated packets cannot consume n8n's budget.
 if(!await quota(req,"n8n-internal",240))fail("RATE_LIMITED",429);
 const value=JSON.parse(raw.toString("utf8"));
 if(value?.eventId!==signature.eventId)fail("EVENT_ID_MISMATCH",422);
 return {value,...signature};
}
export async function operationalHealth(){
 const [runs,queue]=await Promise.all([
  db().query("SELECT started_at,finished_at,status,counts,error_code FROM dispatcher_runs ORDER BY started_at DESC LIMIT 1"),
  db().query("SELECT count(*) FILTER(WHERE status='unknown')::int AS unknown,count(*) FILTER(WHERE status='sending' AND lease_expires_at<=clock_timestamp())::int AS expired_leases,count(*) FILTER(WHERE status IN ('pending','failed') AND terminal_at IS NULL AND scheduled_for<=clock_timestamp())::int AS due FROM notifications"),
 ]);
 return {status:"ok",dispatcher:runs.rows[0]??null,queue:queue.rows[0]};
}
