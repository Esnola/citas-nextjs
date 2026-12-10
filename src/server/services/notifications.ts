import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { Appointment,Settings } from "../repositories/scheduling";
import { addMinutes } from "./time";
import { getTemplate } from "./message-templates";
import { renderMessage,renderedContentSchema,type RenderedContent } from "@/lib/message-templates";
import { formatInTimeZone } from "./notification-time";
import { env } from "../env";
import { trackOutgoing } from "./conversations";
export function canonicalOffsets(values:number[]){return [...new Set([120,...values])].sort((a,b)=>a-b);}
export function rescheduleUrl(id:string,appUrl=env().AUTH_URL){
 return new URL(`/mis-citas/${id}/reprogramar`,appUrl).href;
}
function clinicMessage(a:Appointment,s:Settings,intro:string):RenderedContent{
 return renderedContentSchema.parse({
  subject:"Aviso de cita",templateVersion:"clinic-5b-v1",buttons:[],
  message:`${intro}\nPaciente: ${a.patient_name}\nFecha actual: ${formatInTimeZone(a.starts_at,s.timezone,"date")}\nHora actual: ${formatInTimeZone(a.starts_at,s.timezone,"time")}\nTeléfono: ${a.phone_snapshot}`,
 });
}
export async function enqueueChangeRequest(c:PoolClient,a:Appointment,s:Settings,eventId:string,now:Date){
 const rendered=clinicMessage(a,s,"Solicitud de cambio de cita.");
 const destinations=new Map<string,{channel:"whatsapp"|"email";recipient:string;contactId:string|null;settingsRecipient:boolean}>();
 for(const [channel,recipient] of [["whatsapp",s.clinic_phone],["email",s.clinic_email]] as const){
  if(recipient)destinations.set(`${channel}:${recipient}`,{channel,recipient,contactId:null,settingsRecipient:true});
 }
 const contacts=(await c.query("SELECT id,normalized_value FROM clinic_contacts WHERE active AND channel='whatsapp' AND normalized_value IS NOT NULL")).rows;
 // Preserve existing active WhatsApp contacts as extras, without duplicating the center.
 for(const contact of contacts){
  const key=`whatsapp:${contact.normalized_value}`;
  if(!destinations.has(key))destinations.set(key,{channel:"whatsapp",recipient:contact.normalized_value,contactId:contact.id,settingsRecipient:false});
 }
 // Enqueue only; the existing dispatcher rechecks channel, contact and exact allowlist.
 for(const target of destinations.values()){
  const hash=createHash("sha256").update(target.recipient).digest("hex");
  await c.query(`INSERT INTO notifications(appointment_id,event_id,kind,channel,recipient,clinic_contact_id,template,
   payload,scheduled_for,dedupe_key,rendered_content,template_version)
   VALUES($1,$2,'clinic_notice',$3,$4,$5,'clinic_notice',$6,$7,$8,$9,$10)
   ON CONFLICT(dedupe_key) DO NOTHING`,
   [a.id,eventId,target.channel,target.recipient,target.contactId,
    {appointmentId:a.id,...(target.settingsRecipient?{clinicSettingsRecipient:true}:{})},now,
    `change-request:${a.id}:${target.channel}:${hash}`,rendered,rendered.templateVersion]);
 }
}
export async function invalidate(c:PoolClient,id:string){
 // Row ordering is deterministic after appointment locks, shared with authorize.
 await c.query("SELECT id FROM notifications WHERE appointment_id=$1 ORDER BY id FOR UPDATE",[id]);
 await c.query(`UPDATE notifications SET status=CASE WHEN status IN ('sending','unknown') THEN status ELSE 'cancelled' END,
 cancel_requested_at=clock_timestamp(),terminal_at=CASE WHEN status IN ('sending','unknown') THEN terminal_at ELSE clock_timestamp() END,
 terminal_reason='appointment_changed',updated_at=clock_timestamp()
 WHERE appointment_id=$1 AND status IN ('pending','failed','sending','unknown')`,[id]);
}
export async function enqueue(c:PoolClient,a:Appointment,s:Settings,eventId:string,now:Date,kind:"confirmation"|"cancellation"|"reschedule"){
 const payload={appointmentId:a.id,startsAt:a.starts_at.toISOString(),endsAt:a.ends_at.toISOString(),clinicTimezone:s.timezone,patientTimezone:a.patient_timezone};
 const jobs:{channel:string;recipient:string;patientId:number|null;contactId:string|null;kind:string;offset:number|null;at:Date}[]=[];
 for(const channel of a.booking_channels){
  jobs.push({channel,recipient:channel==="email"?a.email_snapshot:a.phone_snapshot,patientId:a.patient_id,contactId:null,kind,offset:null,at:now});
  if(kind!=="cancellation") for(const offset of canonicalOffsets(s.reminder_offsets_minutes)){
   const at=addMinutes(a.starts_at,-offset);
   if(at>=now) jobs.push({channel,recipient:channel==="email"?a.email_snapshot:a.phone_snapshot,patientId:a.patient_id,contactId:null,kind:"reminder",offset,at});
  }
 }
 const contacts=z.array(z.object({id:z.uuid(),channel:z.enum(["email","whatsapp"]),normalized_value:z.string()})).parse((await c.query("SELECT id,channel,normalized_value FROM clinic_contacts WHERE active AND normalized_value IS NOT NULL")).rows);
 for(const contact of contacts) if(s[contact.channel==="email"?"email_enabled":"whatsapp_enabled"]) jobs.push({channel:contact.channel,recipient:contact.normalized_value,patientId:null,contactId:contact.id,kind:"clinic_notice",offset:null,at:now});
 for(const job of jobs){
  const hash=createHash("sha256").update(job.recipient).digest("hex");
  const key=`appointment:${a.id}:event:${eventId}:${job.kind}:${job.channel}:${hash}:${job.offset??"now"}`;
  let rendered:RenderedContent|null=null,renderFailed=false;
  const notificationId=randomUUID();
  if(job.kind===kind || job.kind==="reminder")try{rendered=renderMessage(await getTemplate(c,job.kind,job.channel), {
   appointmentId:a.id,
   patientName:a.patient_name,clinicName:s.clinic_name,clinicAddress:s.clinic_address,
   dateLabel:formatInTimeZone(a.starts_at,s.timezone,"date"),timeLabel:formatInTimeZone(a.starts_at,s.timezone,"time"),
   manageUrl:kind==="confirmation"||kind==="reschedule"?rescheduleUrl(a.id):new URL("/mis-citas/"+a.id,env().AUTH_URL).href,
  },notificationId);}catch{renderFailed=true;}
  if(job.kind==="clinic_notice" && job.channel==="whatsapp" && kind==="cancellation")
   rendered=clinicMessage(a,s,"Cita anulada.");
  const inserted=await c.query(`INSERT INTO notifications(appointment_id,event_id,kind,channel,recipient,patient_id,clinic_contact_id,template,payload,scheduled_for,dedupe_key,rendered_content,template_version,id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$3,$8,$9,$10,$11,$12,$13) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
   [a.id,eventId,job.kind,job.channel,job.recipient,job.patientId,job.contactId,{...payload,...(job.offset===null?{}:{offsetMinutes:job.offset})},job.at,key,rendered,rendered?.templateVersion??null,notificationId]);
  if(inserted.rows[0] && renderFailed) await c.query("UPDATE notifications SET status='failed',terminal_at=clock_timestamp(),terminal_reason='template_render_invalid',last_error_code='template_render_invalid' WHERE id=$1",[inserted.rows[0].id]);
  if(inserted.rows[0] && rendered && job.channel==="whatsapp") await trackOutgoing(c,inserted.rows[0].id,job.recipient,rendered,now);
 }
 if(kind!=="cancellation" && addMinutes(a.starts_at,-120)<now) await c.query("UPDATE appointments SET notification_exception_reason='two_hour_reminder_unavailable' WHERE id=$1",[a.id]);
}
export async function summaries(c:PoolClient,id:string,actor:number){
 const rows=z.array(z.object({id:z.uuid(),channel:z.string(),kind:z.string(),scheduled_for:z.date(),status:z.string()})).parse((await c.query("SELECT id,channel,kind,scheduled_for,status FROM notifications WHERE appointment_id=$1 AND patient_id=$2 ORDER BY scheduled_for,id",[id,actor])).rows);
 return rows.map(n=>({id:n.id,channel:n.channel,kind:n.kind,scheduledFor:n.scheduled_for.toISOString(),status:n.status}));
}
