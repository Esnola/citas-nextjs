import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Pool } from "pg";
import { TZDate } from "@date-fns/tz";
import { format,addDays } from "date-fns";
import { fail } from "./errors";
import { transact } from "./notification-engine";
const digestSchema=z.strictObject({eventId:z.string().min(16).max(128),clinicLocalDate:z.iso.date()});
const alertSchema=z.strictObject({eventId:z.string().min(16).max(128),incidentCode:z.enum(["workflow_failed","integration_unavailable"])});
export async function queueOperational(pool:Pool,type:"daily_digest"|"system_alert",input:unknown,hash:string){
 const v=type==="daily_digest"?digestSchema.parse(input):alertSchema.parse(input);
 return transact(pool,async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["ops:"+v.eventId]);
  const old=(await c.query("SELECT body_hash,result FROM integration_inbox WHERE source='n8n' AND event_id=$1",[v.eventId])).rows[0];
  if(old){if(old.body_hash!==hash)fail("EVENT_ID_CONFLICT",409);return old.result as {queued:number};}
  const settings=z.object({timezone:z.string(),email_enabled:z.boolean(),whatsapp_enabled:z.boolean()}).parse((await c.query("SELECT timezone,email_enabled,whatsapp_enabled FROM app_settings WHERE id=1")).rows[0]);
  const now=z.object({now:z.date()}).parse((await c.query("SELECT clock_timestamp() AS now")).rows[0]).now;
  const today=format(new TZDate(now,settings.timezone),"yyyy-MM-dd");
  let count=0;
  if("clinicLocalDate" in v){
   if(v.clinicLocalDate!==today)fail("DIGEST_DATE_MISMATCH",422);
   const start=new TZDate(today+"T00:00:00",settings.timezone),end=addDays(start,1);
   count=z.object({count:z.number()}).parse((await c.query("SELECT count(*)::int AS count FROM appointments WHERE status='confirmed' AND starts_at>=$1 AND starts_at<$2",[start,end])).rows[0]).count;
  }
  const contacts=z.array(z.object({id:z.uuid(),channel:z.enum(["email","whatsapp"]),normalized_value:z.string()})).parse((await c.query("SELECT id,channel,normalized_value FROM clinic_contacts WHERE active AND normalized_value IS NOT NULL")).rows);
  let queued=0;
  for(const contact of contacts){
   if(!settings[contact.channel==="email"?"email_enabled":"whatsapp_enabled"])continue;
   // One incident alert/contact/hour prevents recursive alert storms.
   const scope=type==="daily_digest"?today:format(new TZDate(now,"UTC"),"yyyy-MM-dd-HH");
   const dedupe=`${type}:${scope}:${contact.id}:${contact.channel}`;
   const r=await c.query(`INSERT INTO notifications(kind,channel,recipient,clinic_contact_id,template,payload,scheduled_for,dedupe_key)
    VALUES($1,$2,$3,$4,$1,$5,$6,$7) ON CONFLICT(dedupe_key) DO NOTHING`,
    [type,contact.channel,contact.normalized_value,contact.id,type==="daily_digest"?{count}:{},now,dedupe]);
   queued+=r.rowCount??0;
  }
  const result={queued};
  await c.query("INSERT INTO integration_inbox(source,event_id,body_hash,type,result,http_status) VALUES('n8n',$1,$2,$3,$4,202)",[v.eventId,hash,type,result]);
  await c.query("INSERT INTO audit_events(system_actor,action,entity,entity_id,changes) VALUES('notifications',$1,'notifications',$2,$3)",[type,"digest:"+createHash("sha256").update(v.eventId).digest("hex"),{queued}]);
  return result;
 });
}
