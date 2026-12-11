import "server-only";
import { createHash,createHmac,randomUUID } from "node:crypto";
import type { Pool,PoolClient } from "pg";
import { z } from "zod";
import { formatInTimeZone } from "./notification-time";
import { sign } from "../integrations/hmac";
import { fail } from "./errors";
import { env } from "../env";
import { renderedContentSchema } from "@/lib/message-templates";
import { conversationSendEligible } from "./conversations";
import { rescheduleUrl } from "./notifications";
import { clinicRecipients,isCurrentClinicRecipient } from "./clinic-recipients";
import { calendarEligibility,calendarPayload,saveCalendarResult } from "./calendar-mirror";
import { backoff,classify,correlation,resultInput,variablesSchema } from "./notification-policy";
import { sendWawp,wawpConfigured,wawpRequest,type WawpConfig } from "../integrations/wawp";

const notification=z.object({
 id:z.uuid(),appointment_id:z.uuid().nullable(),event_id:z.string().nullable(),kind:z.string(),channel:z.enum(["email","whatsapp","calendar"]),recipient:z.string(),
 patient_id:z.number().nullable(),clinic_contact_id:z.uuid().nullable(),template:z.string(),payload:z.unknown(),
 rendered_content:renderedContentSchema.nullable().optional(),conversation_id:z.uuid().nullable().optional(),
 status:z.string(),claims_count:z.number(),attempts:z.number(),max_attempts:z.number(),dedupe_key:z.string(),
 current_attempt_id:z.uuid().nullable(),lock_token:z.uuid().nullable(),lease_expires_at:z.date().nullable(),
 cancel_requested_at:z.date().nullable(),accepted_at:z.date().nullable(),terminal_at:z.date().nullable(),
});
const attempt=z.object({
 id:z.uuid(),notification_id:z.uuid(),attempt_no:z.number(),provider_attempt_no:z.number().nullable(),
 lock_token:z.uuid(),authorized_at:z.date().nullable(),finished_at:z.date().nullable(),outcome:z.string(),
});
export type Notification=z.infer<typeof notification>;
export type TransportConfig={enabled:boolean;testPhoneAllowlist?:string[];webhookUrl:string;webhookSecret:string;recipientSecret:string;appUrl:string;wawp?:WawpConfig};
type TransportGate=Pick<TransportConfig,"enabled"|"testPhoneAllowlist">;
function recipientAllowed(config:TransportGate,n:Pick<Notification,"channel"|"recipient">){
 if(n.channel==="calendar")return config.enabled && env().GCAL_MIRROR_ENABLED;
 return config.enabled || (n.channel==="whatsapp" && (config.testPhoneAllowlist??[]).includes(n.recipient));
}
export async function transact<T>(pool:Pool,fn:(c:PoolClient)=>Promise<T>){
 const c=await pool.connect();
 try{await c.query("BEGIN");const value=await fn(c);await c.query("COMMIT");return value;}
 catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
async function event(c:PoolClient,id:string,type:string,data:Record<string,unknown>={},eventId?:string,hash?:string){
 await c.query("INSERT INTO notification_attempt_events(attempt_id,type,data,callback_event_id,body_hash) VALUES($1,$2,$3,$4,$5)",[id,type,data,eventId??null,hash??null]);
}
async function inbox(c:PoolClient,source:string,eventId:string,hash:string,type:string,fn:()=>Promise<Record<string,unknown>>){
 await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[source+":"+eventId]);
 const previous=z.object({body_hash:z.string(),result:z.record(z.string(),z.unknown())}).optional().parse((await c.query("SELECT body_hash,result FROM integration_inbox WHERE source=$1 AND event_id=$2",[source,eventId])).rows[0]);
 if(previous){if(previous.body_hash!==hash)fail("EVENT_ID_CONFLICT",409);return type==="authorize"?{decision:"skip",reason:"already_processed"}:previous.result;}
 const value=await fn();
 await c.query("INSERT INTO integration_inbox(source,event_id,body_hash,type,result,http_status) VALUES($1,$2,$3,$4,$5,200)",[source,eventId,hash,type,value]);
 return value;
}
async function lock(c:PoolClient,id:string,v:z.infer<typeof correlation>){
 const n=notification.optional().parse((await c.query("SELECT * FROM notifications WHERE id=$1 FOR UPDATE",[id])).rows[0]);
 if(!n)fail("NOT_FOUND",404);
 const a=attempt.optional().parse((await c.query("SELECT * FROM notification_attempts WHERE id=$1 AND notification_id=$2 FOR UPDATE",[v.attemptId,id])).rows[0]);
 if(!a||a.attempt_no!==v.attemptNo||a.lock_token!==v.lockToken)fail("STALE_ATTEMPT",409);
 return {n,a};
}
async function eligible(c:PoolClient,n:Notification){
 if(n.channel==="calendar")return calendarEligibility(c,n);
 const settings=z.object({email_enabled:z.boolean(),whatsapp_enabled:z.boolean()}).parse((await c.query("SELECT email_enabled,whatsapp_enabled FROM app_settings WHERE id=1")).rows[0]);
 if(!settings[n.channel==="email"?"email_enabled":"whatsapp_enabled"])return "channel_disabled";
 if(n.cancel_requested_at)return "appointment_changed";
 // Historical reschedules also enqueued cancellation notices for the old row.
 // Only suppress that event's obsolete notices, never the successor's or a real cancellation.
 if(n.appointment_id&&n.event_id&&["cancellation","clinic_notice"].includes(n.kind)){
  const obsolete=await c.query(`SELECT 1 FROM appointment_events e
   WHERE e.id=$2 AND e.appointment_id=$1 AND e.type='rescheduled'
   AND NOT (e.metadata ? 'previousAppointmentId')
   AND EXISTS(SELECT 1 FROM appointments successor WHERE successor.rescheduled_from=e.appointment_id)`,[n.appointment_id,n.event_id]);
  if(obsolete.rowCount)return "appointment_changed";
 }
 if(z.object({clinicSettingsRecipient:z.literal(true)}).safeParse(n.payload).success){
  if(!await isCurrentClinicRecipient(settings,n.channel,n.recipient))return "clinic_contact_changed";
 }
 if((["confirmation","reschedule","cancellation"].includes(n.kind) || (n.kind==="reminder" && n.rendered_content)) && !env().MESSAGE_TEMPLATES_ENABLED)return "message_templates_gate_closed";
 if(n.kind==="conversation_reply" && (!n.conversation_id || !await conversationSendEligible(c,n.conversation_id)))return "conversation_reply_not_eligible";
 if(n.patient_id){
  const p=z.object({enabled:z.boolean(),opted_out_at:z.date().nullable()}).optional().parse((await c.query("SELECT enabled,opted_out_at FROM patient_contact_preferences WHERE user_id=$1 AND channel=$2",[n.patient_id,n.channel])).rows[0]);
  if(!p?.enabled||p.opted_out_at)return "consent_withdrawn";
  const u=z.object({email:z.string(),phone_e164:z.string().nullable()}).parse((await c.query("SELECT email,phone_e164 FROM users WHERE id=$1",[n.patient_id])).rows[0]);
  if((n.channel==="email"?u.email:u.phone_e164)!==n.recipient)return "contact_changed";
 }
 // Retired reception-contact destinations are never used or redirected.
 if(n.clinic_contact_id)return "reception_contacts_retired";
 if(n.appointment_id&&["confirmation","reminder","reschedule"].includes(n.kind)){
  const a=z.object({status:z.string(),expired:z.boolean()}).parse((await c.query("SELECT status,starts_at<=clock_timestamp() AS expired FROM appointments WHERE id=$1",[n.appointment_id])).rows[0]);
  if(a.status!=="confirmed")return "appointment_changed";
  if(a.expired)return "expired";
 }
 if(["cancellation","clinic_notice","daily_digest","system_alert"].includes(n.kind)&&(await c.query("SELECT 1 FROM notifications WHERE id=$1 AND scheduled_for<clock_timestamp()-interval '1 day'",[n.id])).rowCount)return "expired";
 return null;
}
export async function claim(pool:Pool,enabled=true,testPhoneAllowlist:string[]=[]){
 if(!enabled&&!testPhoneAllowlist.length)return [];
 return transact(pool,async c=>{
  const rows=z.array(notification).parse((await c.query(`SELECT n.* FROM notifications n CROSS JOIN app_settings s
   WHERE s.id=1 AND n.status IN ('pending','failed') AND n.terminal_at IS NULL AND n.cancel_requested_at IS NULL
   AND n.attempts<n.max_attempts AND n.scheduled_for<=clock_timestamp() AND (n.next_attempt_at IS NULL OR n.next_attempt_at<=clock_timestamp())
   AND CASE WHEN n.channel='calendar' THEN s.calendar_mirror_enabled AND $5::boolean
    WHEN n.channel='email' THEN s.email_enabled ELSE s.whatsapp_enabled END
   AND (n.channel<>'calendar' OR NOT EXISTS(SELECT 1 FROM notifications previous
    WHERE previous.channel='calendar' AND previous.appointment_id=n.appointment_id AND previous.id<>n.id
    AND (previous.status IN ('sending','unknown') OR
     (previous.terminal_at IS NULL AND previous.status IN ('pending','failed')
      AND (previous.payload->>'version')::integer>(n.payload->>'version')::integer))))
   AND ((n.kind NOT IN ('confirmation','reschedule','cancellation') AND NOT(n.kind='reminder' AND n.rendered_content IS NOT NULL)) OR $1::boolean)
   AND (n.kind<>'conversation_reply' OR $2::boolean)
   AND ($3::boolean OR (n.channel='whatsapp' AND n.recipient=ANY($4::text[])))
   ORDER BY n.scheduled_for,n.id LIMIT 25 FOR UPDATE OF n SKIP LOCKED`,[env().MESSAGE_TEMPLATES_ENABLED,env().CONVERSATION_REPLIES_ENABLED,enabled,testPhoneAllowlist,enabled&&env().GCAL_MIRROR_ENABLED])).rows);
  const claims=[];
  for(const n of rows){
   // Do not claim new transports while their independent gates are closed.
   if(n.kind==="conversation_reply" ? !env().CONVERSATION_REPLIES_ENABLED : (["confirmation","reschedule","cancellation"].includes(n.kind) || (n.kind==="reminder" && n.rendered_content)) && !env().MESSAGE_TEMPLATES_ENABLED)continue;
   const id=randomUUID(),token=randomUUID(),number=n.claims_count+1;
   await c.query("INSERT INTO notification_attempts(id,notification_id,attempt_no,lock_token,outcome) VALUES($1,$2,$3,$4,'claimed')",[id,n.id,number,token]);
   const updated=notification.parse((await c.query(`UPDATE notifications SET status='sending',claims_count=$2,current_attempt_id=$3,lock_token=$4,
    lease_expires_at=clock_timestamp()+interval '60 seconds',updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,[n.id,number,id,token])).rows[0]);
   await event(c,id,"claimed");claims.push(updated);
  }
  return claims;
 });
}
async function closeWithoutSend(c:PoolClient,n:Notification,reason:string){
 await c.query("UPDATE notifications SET status='skipped',terminal_at=clock_timestamp(),terminal_reason=$2,lease_expires_at=NULL WHERE id=$1",[n.id,reason]);
 await c.query("UPDATE notification_attempts SET outcome='skipped',finished_at=clock_timestamp(),error_code=$2 WHERE id=$1",[n.current_attempt_id,reason]);
 await event(c,n.current_attempt_id!,"skipped",{reason});
}
export async function authorize(pool:Pool,id:string,input:unknown,hash:string,config:Pick<TransportConfig,"enabled"|"testPhoneAllowlist"|"recipientSecret">,source:"n8n"|"wawp-direct"="n8n"){
 const v=correlation.parse(input);
 return transact(pool,async c=>{
  // Same order as cancellation/rescheduling: agenda mutex before notification row.
  await c.query("SELECT pg_advisory_xact_lock(731042,1)");
  return inbox(c,"n8n",v.eventId,hash,"authorize",async()=>{
   const {n,a}=await lock(c,id,v);
   // Stale/published n8n workflows cannot obtain a WhatsApp send permit.
   if(n.channel==="whatsapp" && source!=="wawp-direct")fail("N8N_WHATSAPP_DISPATCH_DISABLED",503);
   if(!recipientAllowed(config,n))fail("TRANSPORT_DISABLED",503);
   if(a.authorized_at||a.outcome!=="claimed"||n.current_attempt_id!==a.id||n.status!=="sending")return {decision:"skip",reason:"already_authorized_or_stale"};
   if(!n.lease_expires_at||(await c.query("SELECT $1::timestamptz<=clock_timestamp() AS expired",[n.lease_expires_at])).rows[0].expired)return {decision:"skip",reason:"lease_expired"};
   const reason=await eligible(c,n);
   if(reason){await closeWithoutSend(c,n,reason);return {decision:"skip",reason};}
   if(n.attempts>=n.max_attempts){await closeWithoutSend(c,n,"budget_exhausted");return {decision:"skip",reason:"budget_exhausted"};}
   const key=createHmac("sha256",config.recipientSecret).update(n.channel+":"+(n.channel==="calendar"?n.appointment_id:n.recipient)).digest("hex");
   await c.query("INSERT INTO recipient_dispatch_state(channel,recipient_key) VALUES($1,$2) ON CONFLICT DO NOTHING",[n.channel,key]);
   const recipient=z.object({active_attempt_id:z.uuid().nullable(),ready:z.boolean()}).parse((await c.query("SELECT active_attempt_id,next_allowed_at<=clock_timestamp() AS ready FROM recipient_dispatch_state WHERE channel=$1 AND recipient_key=$2 FOR UPDATE",[n.channel,key])).rows[0]);
   if(recipient.active_attempt_id||!recipient.ready){
    await c.query("UPDATE notifications SET status='pending',lease_expires_at=NULL,next_attempt_at=clock_timestamp()+interval '1 second' WHERE id=$1",[id]);
    await c.query("UPDATE notification_attempts SET outcome='skipped',error_code='recipient_busy',finished_at=clock_timestamp() WHERE id=$1",[a.id]);
    await event(c,a.id,"waiting_for_recipient");return {decision:"wait",reason:"recipient_busy"};
   }
   await c.query("UPDATE notification_attempts SET outcome='authorized',authorized_at=clock_timestamp(),provider_attempt_no=$2 WHERE id=$1",[a.id,n.attempts+1]);
   await c.query("UPDATE notifications SET attempts=attempts+1,lease_expires_at=clock_timestamp()+interval '60 seconds' WHERE id=$1",[id]);
   await c.query("UPDATE recipient_dispatch_state SET active_attempt_id=$3,lease_expires_at=clock_timestamp()+interval '60 seconds',next_allowed_at=clock_timestamp()+interval '1 second' WHERE channel=$1 AND recipient_key=$2",[n.channel,key,a.id]);
   await event(c,a.id,"authorized");return {decision:"send",permitId:a.id};
  });
 });
}
async function releaseRecipient(c:PoolClient,attemptId:string){
 await c.query("UPDATE recipient_dispatch_state SET active_attempt_id=NULL,lease_expires_at=NULL,next_allowed_at=greatest(next_allowed_at,clock_timestamp()+interval '1 second') WHERE active_attempt_id=$1",[attemptId]);
}
async function incident(c:PoolClient,n:Notification,code:string){
 // Durable admin alert, without recursively dispatching alerts about failed alerts.
 await c.query("INSERT INTO audit_events(system_actor,action,entity,entity_id,changes) VALUES('notifications','notification.incident','notification',$1,$2)",[n.id,{code}]);
 if(n.kind!=="system_alert" && n.channel!=="calendar"){
  const settings=z.object({email_enabled:z.boolean(),whatsapp_enabled:z.boolean()}).parse((await c.query("SELECT email_enabled,whatsapp_enabled FROM app_settings WHERE id=1")).rows[0]);
  for(const target of await clinicRecipients(settings)){
   const hash=createHash("sha256").update(target.recipient).digest("hex");
   await c.query(`INSERT INTO notifications(kind,channel,recipient,template,payload,scheduled_for,dedupe_key)
    VALUES('system_alert',$1,$2,'system_alert',$3,clock_timestamp(),$4) ON CONFLICT(dedupe_key) DO NOTHING`,
    [target.channel,target.recipient,{clinicSettingsRecipient:true},`notification_incident:${n.id}:${target.channel}:${hash}`]);
  }
 }
}
export async function result(pool:Pool,id:string,input:unknown,hash:string,source:"n8n"|"wawp-direct"="n8n"){
 const v=resultInput.parse(input);
 return transact(pool,c=>inbox(c,"n8n",v.eventId,hash,"result",async()=>{
  const {n,a}=await lock(c,id,v);
  if(n.channel==="whatsapp" && source!=="wawp-direct")fail("N8N_WHATSAPP_DISPATCH_DISABLED",503);
  if(v.provider!==(n.channel==="calendar"?"google_calendar":n.channel==="whatsapp"?"wawp":"smtp"))fail("PROVIDER_MISMATCH",422);
  if(!a.authorized_at)fail("ATTEMPT_NOT_AUTHORIZED",409);
  if(n.channel==="calendar" && v.outcome==="accepted")await saveCalendarResult(c,n,v.externalMessageId);
  const outcome=classify(v),current=n.current_attempt_id===a.id;
  await event(c,a.id,"result",{outcome:outcome.state,errorCode:outcome.code,stale:!current},v.eventId,hash);
  // A second event can carry late acceptance; it may never undo an acceptance.
  if(a.outcome==="accepted"){if(outcome.state!=="accepted")await incident(c,n,"conflicting_result");await releaseRecipient(c,a.id);return {processed:true};}
  if(a.finished_at&&a.outcome!=="unknown"&&outcome.state!=="accepted"){await incident(c,n,"conflicting_result");return {processed:true};}
  if(a.finished_at&&a.outcome!=="unknown"&&outcome.state==="accepted")await incident(c,n,"conflicting_result");
  await c.query("UPDATE notification_attempts SET outcome=$2,finished_at=clock_timestamp(),provider=$3,error_code=$4,external_message_id=$5,template_version=$6 WHERE id=$1",
   [a.id,outcome.state==="failed"?"rejected":outcome.state,v.provider,outcome.code,v.externalMessageId??null,v.templateVersion??null]);
  if(n.accepted_at){
   // A late acceptance of another claim must not strand this claim/recipient.
   // Preserve notification acceptance; retain the contradictory attempt evidence.
   await incident(c,n,outcome.state==="accepted"?"duplicate_acceptance_risk":"conflicting_result");
   await releaseRecipient(c,a.id);return {processed:true};
  }
  if(outcome.state==="accepted"){
   await c.query(`UPDATE notifications SET status=CASE WHEN status='cancelled' THEN status ELSE 'accepted' END,
    accepted_at=COALESCE(accepted_at,clock_timestamp()),external_message_id=COALESCE(external_message_id,$2),
    terminal_at=COALESCE(terminal_at,clock_timestamp()),terminal_reason=CASE WHEN cancel_requested_at IS NOT NULL THEN 'accepted_after_cancellation' ELSE 'provider_accepted' END,
    lease_expires_at=NULL,next_attempt_at=NULL,last_error_code=NULL WHERE id=$1`,[id,v.externalMessageId??null]);
   if(!current||n.cancel_requested_at)await incident(c,n,!current?"late_acceptance":"accepted_after_cancellation");
   await releaseRecipient(c,a.id);
  }else if(current){
   const now=z.object({now:z.date()}).parse((await c.query("SELECT clock_timestamp() AS now")).rows[0]).now;
   const retry=outcome.retry&&n.attempts<n.max_attempts&&!n.cancel_requested_at;
   await c.query(`UPDATE notifications SET status=$2,last_error_code=$3,terminal_at=CASE WHEN $4 THEN NULL ELSE clock_timestamp() END,
    terminal_reason=CASE WHEN $4 THEN NULL ELSE $3 END,next_attempt_at=$5,lease_expires_at=NULL WHERE id=$1`,
    [id,n.cancel_requested_at&&outcome.state!=="unknown"?"cancelled":outcome.state,outcome.code,retry,retry?backoff(n.attempts,now,v.retryAfterSeconds):null]);
   // A reported result ends this invocation, including uncertainty. The SAME
   // notification stays terminal unknown; other distinct messages are not frozen.
   await releaseRecipient(c,a.id);
   if(!retry&&outcome.state!=="skipped")await incident(c,n,outcome.code??"failed");
  }
  // A provider read may beat its result callback. Merge only the exact external
  // identity in the same conversation; never bind by phone/time/body alone.
  if(outcome.state==="accepted" && v.externalMessageId && n.conversation_id) await c.query(`DELETE FROM conversation_messages m
    WHERE m.external_message_id=$2 AND m.notification_id IS NULL AND m.conversation_id=$3 AND m.direction='outbound'
    AND EXISTS(SELECT 1 FROM conversation_messages own WHERE own.notification_id=$1)`,[id,v.externalMessageId,n.conversation_id]);
  if(current || outcome.state==="accepted") await c.query(`UPDATE conversation_messages SET
    status=CASE WHEN $2='accepted' THEN 'accepted' WHEN status='accepted' THEN status ELSE $2 END,
    external_message_id=COALESCE(external_message_id,$3) WHERE notification_id=$1`,[id,outcome.state,v.externalMessageId??null]);
  if(outcome.state==="accepted" && n.channel==="whatsapp")await c.query(`UPDATE notifications n SET delivery_status=CASE
    WHEN r.ack>=3 THEN 'read' WHEN r.ack>=2 THEN 'delivered' WHEN r.ack>=0 THEN 'pending' ELSE 'failed' END
    FROM wawp_message_receipts r WHERE n.id=$1 AND r.external_message_id=n.external_message_id
    AND r.provider_chat_id=substring(n.recipient from 2)||'@c.us'`,[id]);
  return {processed:true};
 }));
}
export async function sweep(pool:Pool){
 return transact(pool,async c=>{
  const rows=z.array(notification).parse((await c.query("SELECT * FROM notifications WHERE status='sending' AND lease_expires_at<=clock_timestamp() ORDER BY id FOR UPDATE SKIP LOCKED")).rows);
  let unknown=0,requeued=0;
  for(const n of rows){
   const a=attempt.parse((await c.query("SELECT * FROM notification_attempts WHERE id=$1 FOR UPDATE",[n.current_attempt_id])).rows[0]);
   const state=a.authorized_at?"unknown":n.cancel_requested_at?"cancelled":"pending";
   await c.query("UPDATE notifications SET status=$2,lease_expires_at=NULL,last_error_code=$3,terminal_at=CASE WHEN $2='pending' THEN NULL ELSE clock_timestamp() END,terminal_reason=$3,next_attempt_at=CASE WHEN $2='pending' THEN clock_timestamp()+interval '1 minute' ELSE NULL END WHERE id=$1",[n.id,state,a.authorized_at?"lease_expired_after_authorization":"lease_expired_before_authorization"]);
   await c.query("UPDATE notification_attempts SET outcome=$2,finished_at=clock_timestamp(),error_code='lease_expired' WHERE id=$1",[a.id,a.authorized_at?"unknown":"skipped"]);
   await event(c,a.id,"lease_expired",{authorized:!!a.authorized_at});
   // Lease resolution is not permission to resend: unknown remains terminal.
   await releaseRecipient(c,a.id);
   if(a.authorized_at){unknown++;await incident(c,n,"lease_expired_after_authorization");}else requeued++;
  }
  // A late acceptance may have finalized the notification while a newer
  // authorized attempt was still in flight. Its recipient lease must still end,
  // even though the accepted notification is no longer in the sending scan.
  const orphans=z.array(z.object({id:z.uuid(),active_attempt_id:z.uuid()})).parse((await c.query(`SELECT n.id,r.active_attempt_id
   FROM recipient_dispatch_state r JOIN notification_attempts a ON a.id=r.active_attempt_id
   JOIN notifications n ON n.id=a.notification_id
   WHERE r.lease_expires_at<=clock_timestamp() AND n.status<>'sending'
   ORDER BY n.id FOR UPDATE OF n SKIP LOCKED`)).rows);
  for(const orphan of orphans){
   const a=attempt.parse((await c.query("SELECT * FROM notification_attempts WHERE id=$1 FOR UPDATE",[orphan.active_attempt_id])).rows[0]);
   if(!a.finished_at){
    await c.query("UPDATE notification_attempts SET outcome='unknown',finished_at=clock_timestamp(),error_code='orphan_lease_expired' WHERE id=$1",[a.id]);
    await event(c,a.id,"orphan_lease_expired",{notificationAlreadyFinal:true});unknown++;
   }
   await releaseRecipient(c,a.id);
  }
  return {unknown,requeued};
 });
}
export async function dispatchVariables(c:PoolClient,n:Notification,appUrl:string){
 const s=z.object({clinic_name:z.string(),clinic_address:z.string(),timezone:z.string(),cancellation_window_hours:z.number()}).parse((await c.query("SELECT clinic_name,clinic_address,timezone,cancellation_window_hours FROM app_settings WHERE id=1")).rows[0]);
 const a=n.appointment_id?z.object({id:z.uuid(),version:z.number(),starts_at:z.date(),patient_name:z.string()}).parse((await c.query("SELECT id,version,starts_at,patient_name FROM appointments WHERE id=$1",[n.appointment_id])).rows[0]):null;
 const action=n.kind==="clinic_notice"?z.object({type:z.enum(["created","cancelled","rescheduled","change_requested"])}).parse((await c.query("SELECT type FROM appointment_events WHERE id=$1",[n.event_id])).rows[0]).type:undefined;
 return variablesSchema.parse({
  clinicName:s.clinic_name,clinicAddress:s.clinic_address,timezone:s.timezone,eventKind:n.kind,
  manageUrl:a&&["confirmation","reschedule","reminder"].includes(n.kind)?rescheduleUrl(a,s.cancellation_window_hours,appUrl):new URL(n.appointment_id?"/mis-citas/"+n.appointment_id:"/admin/notificaciones",appUrl).href,
  ...(action?{eventAction:action}:{}),
  ...(a?{appointmentId:n.appointment_id,patientName:a.patient_name,dateLabel:formatInTimeZone(a.starts_at,s.timezone,"date"),timeLabel:formatInTimeZone(a.starts_at,s.timezone,"time")}:
  n.kind==="daily_digest"?{count:z.object({count:z.number().int().min(0)}).parse(n.payload).count}:{}),
 });
}
export async function dispatch(pool:Pool,config:TransportConfig,fetcher:typeof fetch=fetch){
 if(!config.enabled&&!config.testPhoneAllowlist?.length)fail("TRANSPORT_DISABLED",503);
 const runId=z.object({id:z.uuid()}).parse((await pool.query("INSERT INTO dispatcher_runs(status) VALUES('running') RETURNING id")).rows[0]).id;
 let count=0;
 try{
  const rows=await claim(pool,config.enabled,config.testPhoneAllowlist);
  await Promise.all(rows.map(async n=>{
   const c=await pool.connect();let variables;try{variables=n.channel==="calendar"?undefined:await dispatchVariables(c,n,config.appUrl);}finally{c.release();}
   const eventId=randomUUID();
   const payload={eventId,notificationId:n.id,attemptId:n.current_attempt_id,attemptNo:n.claims_count,lockToken:n.lock_token,
    expiresAt:n.lease_expires_at!.toISOString(),dedupeKey:n.dedupe_key,channel:n.channel,recipient:n.recipient,kind:n.kind,template:n.template,variables,
    ...(n.rendered_content?{rendered:n.rendered_content}:{}),
    ...(n.channel==="calendar"?{calendar:calendarPayload.parse(n.payload)}:{})};
   if(n.channel==="whatsapp"){
    // Validate everything before the one-use permit and any provider effect.
    if(!config.wawp || !wawpConfigured(config.wawp)){
     await transact(pool,async c=>{
      await c.query("UPDATE notification_attempts SET outcome='skipped',finished_at=clock_timestamp(),error_code='wawp_not_configured' WHERE id=$1 AND authorized_at IS NULL",[n.current_attempt_id]);
      await c.query(`UPDATE notifications SET status='failed',terminal_at=clock_timestamp(),terminal_reason='wawp_not_configured',
       last_error_code='wawp_not_configured',lease_expires_at=NULL WHERE id=$1 AND current_attempt_id=$2 AND status='sending'`,[n.id,n.current_attempt_id]);
      await event(c,n.current_attempt_id!,"skipped",{reason:"wawp_not_configured"});
     });
     fail("WAWP_NOT_CONFIGURED",503);
    }
    const request=wawpRequest(payload,config.wawp);
    const permit={eventId:`${n.current_attempt_id}:authorize`,attemptId:n.current_attempt_id,attemptNo:n.claims_count,lockToken:n.lock_token};
    const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
    const decision=await authorize(pool,n.id,permit,hash(permit),config,"wawp-direct");
    if(decision.decision==="send"){
     const outcome=await sendWawp(request,n.recipient,fetcher);
     const value={...permit,eventId:`${n.current_attempt_id}:result`,provider:"wawp",...outcome,templateVersion:request.templateVersion};
     await result(pool,n.id,value,hash(value),"wawp-direct");
    }
    count++;return;
   }
   // Calendar has a separate workflow; never route it into email/WhatsApp.
   const webhook=new URL(n.channel==="calendar"?env().N8N_GCAL_WEBHOOK_URL:config.webhookUrl);
   const raw=JSON.stringify(payload);
   // A webhook HTTP timeout/error never proves whether n8n authorized the send.
   // Do not mutate state here: sweep distinguishes pre-permit from post-permit.
   try{const response=await fetcher(webhook,{method:"POST",redirect:"error",signal:AbortSignal.timeout(15_000),
    headers:{"content-type":"application/json",...sign(config.webhookSecret,"POST",webhook.pathname,eventId,raw)},body:raw});
    await response.body?.cancel();
   }catch{/* No response/body/URL is logged: these can contain credentials or PII. */}
   count++;
  }));
  await pool.query("UPDATE dispatcher_runs SET status='completed',finished_at=clock_timestamp(),counts=$2 WHERE id=$1",[runId,{claimed:count}]);
 }catch(e){await pool.query("UPDATE dispatcher_runs SET status='failed',finished_at=clock_timestamp(),error_code='dispatch_failed' WHERE id=$1",[runId]);throw e;}
 return {claimed:count};
}
