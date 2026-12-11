import "server-only";
import type { Pool,PoolClient } from "pg";
import { createHash,createHmac,timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import * as repo from "../repositories/scheduling";
import { fail } from "./errors";
import { addDaysLocal,addMinutes,addHours,boundary,dateInZone,nextDate,dateSpan,dayOfWeek,expandRule,label,timezone,localDate,utc } from "./time";
import { enqueue,enqueueChangeRequest,invalidate,summaries } from "./notifications";
import { clinicRecipients } from "./clinic-recipients";
import { env } from "../env";
import { readRescheduleCapability,assertRescheduleCapability } from "./reschedule-capability";
export type Actor={id:number;role:"patient"|"admin"};
const channel=z.enum(["email","whatsapp"]);
export const bookingInput=z.strictObject({
 startsAt:utc,tz:timezone,notes:z.string().max(2000).optional(),
 channels:z.array(channel).min(1).max(2).refine(v=>new Set(v).size===v.length),
 isFirstVisit:z.boolean().optional(),insuranceProvider:z.string().trim().max(120).optional(),
});
export const rescheduleInput=z.strictObject({startsAt:utc,tz:timezone});
export const cancelInput=z.strictObject({reason:z.string().max(500).optional()});
export const availabilityInput=z.strictObject({from:localDate,to:localDate,tz:timezone.default("Europe/Madrid"),includeTaken:z.enum(["true","false"]).default("false")}).refine(v=>dateSpan(v.from,v.to)>0&&dateSpan(v.from,v.to)<=31);
type Booking=z.infer<typeof bookingInput>;
export async function transaction<T>(pool:Pool,fn:(c:PoolClient)=>Promise<T>,retryExclusion=false):Promise<T>{
 for(let i=0;i<3;i++){
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   await c.query("SET LOCAL lock_timeout='5s'");
   await c.query("SELECT pg_advisory_xact_lock(731042,1)");
   const result=await fn(c);await c.query("COMMIT");return result;
  }catch(e){
   await c.query("ROLLBACK");
   if(retryExclusion && (e as {code?:string}).code==="23P01"){if(i===2) fail("SLOT_TAKEN");continue;}
   throw e;
  }finally{c.release();}
 }
 return fail("SLOT_TAKEN");
}
async function catalog(c:PoolClient,s:repo.Settings,from:string,to:string,now:Date,force=false){
 const rules=await repo.rules(c);
 const occupied=await repo.occupied(c,boundary(from,"00:00",s.timezone),boundary(to,"00:00",s.timezone));
 const slots=new Map<string,{start:Date;end:Date;resources:string[]}>();
 const expansion=new Map<string,Date[]>();
 const earliest=force?now:addMinutes(now,s.min_notice_minutes),horizon=addDaysLocal(now,s.max_horizon_days,s.timezone);
 for(let date=from;date<to;date=nextDate(date)) for(const rule of rules.filter(r=>r.weekday===dayOfWeek(date))){
  const expansionKey=`${date}:${rule.start_time}:${rule.end_time}`;
  let starts=expansion.get(expansionKey);
  if(!starts){starts=expandRule(date,rule.start_time,rule.end_time,s.appointment_duration_minutes,s.timezone);expansion.set(expansionKey,starts);}
  for(const start of starts){
   if(start<now||start<earliest||start>horizon) continue;
   const end=addMinutes(start,s.appointment_duration_minutes),key=start.toISOString();
   const slot=slots.get(key)??{start,end,resources:[]};
   if(!occupied.some(o=>o.resource_id===rule.resource_id&&o.starts_at<end&&o.ends_at>start)) slot.resources.push(rule.resource_id);
   slots.set(key,slot);
  }
 }
 return [...slots.values()].sort((a,b)=>+a.start-+b.start);
}
export async function availability(pool:Pool,input:unknown){
 const v=availabilityInput.parse(input),c=await pool.connect();
 try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const s=await repo.settings(c),now=await repo.clock(c);
  const slots=await catalog(c,s,v.from,v.to,now);
  await c.query("COMMIT");
  return {clinicTimezone:s.timezone,displayTimezone:v.tz,generatedAt:now.toISOString(),slots:slots.filter(x=>v.includeTaken==="true"||x.resources.length>0).map(x=>({startUtc:x.start.toISOString(),endUtc:x.end.toISOString(),labelLocal:label(x.start,v.tz),available:x.resources.length>0}))};
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
export async function publicReadiness(pool:Pool){
 const c=await pool.connect();
 try{const s=await repo.settings(c);return {clinicTimezone:s.timezone,enabled:s.booking_enabled&&(await clinicRecipients(s)).length>0&&(s.email_enabled||s.whatsapp_enabled),channels:[...(s.email_enabled?["email" as const]:[]),...(s.whatsapp_enabled?["whatsapp" as const]:[])]};}finally{c.release();}
}
async function authorizedChannels(c:PoolClient,s:repo.Settings,patientId:number,channels:("email"|"whatsapp")[]){
 const preferences=z.array(z.object({channel,enabled:z.boolean(),opted_out_at:z.date().nullable(),consent_record_id:z.uuid().nullable()})).parse((await c.query("SELECT channel,enabled,opted_out_at,consent_record_id FROM patient_contact_preferences WHERE user_id=$1",[patientId])).rows);
 const active=channels.filter(ch=>s[ch==="email"?"email_enabled":"whatsapp_enabled"]&&preferences.some(p=>p.channel===ch&&p.enabled&&!p.opted_out_at&&p.consent_record_id));
 return active;
}
async function usable(c:PoolClient,s:repo.Settings,actor:Actor,channels:("email"|"whatsapp")[]){
 const p=await repo.profile(c,actor.id);
 if(!(await c.query("SELECT active FROM users WHERE id=$1",[actor.id])).rows[0]?.active)fail("PATIENT_INACTIVE",422);
 if(!p.name?.trim()||!p.phone_e164||!p.emailVerified) fail("PROFILE_INCOMPLETE",422);
 const active=await authorizedChannels(c,s,actor.id,channels);
 if(!active.length||active.length!==channels.length) fail("NO_USABLE_CHANNEL",422);
 if(!s.booking_enabled||!(await clinicRecipients(s)).length) fail("BOOKING_CLOSED",503);
 return p;
}
function own(a:repo.Appointment|null,actor:Actor):asserts a is repo.Appointment{if(!a||(a.patient_id!==actor.id&&actor.role!=="admin"))fail("NOT_FOUND",404);}
function window(a:repo.Appointment,s:repo.Settings,now:Date,actor:Actor){if(actor.role!=="admin"&&now>addHours(a.starts_at,-s.cancellation_window_hours))fail("CANCELLATION_WINDOW_PASSED");}
export async function dto(c:PoolClient,a:repo.Appointment,s:repo.Settings,now:Date){
 const successor=z.object({id:z.uuid()}).optional().parse((await c.query("SELECT id FROM appointments WHERE rescheduled_from=$1",[a.id])).rows[0]);
 const deadline=addHours(a.starts_at,-s.cancellation_window_hours);
 return {id:a.id,startsAt:a.starts_at.toISOString(),endsAt:a.ends_at.toISOString(),status:a.status,patientTimezone:a.patient_timezone,patientNotes:a.patient_notes,isFirstVisit:a.is_first_visit,insuranceProvider:a.insurance_provider,createdAt:a.created_at.toISOString(),version:a.version,rescheduledFrom:a.rescheduled_from,rescheduledTo:successor?.id??null,clinic:{name:s.clinic_name,address:s.clinic_address,phone:s.clinic_phone,timezone:s.timezone},canCancel:a.status==="confirmed"&&now<=deadline,canReschedule:a.status==="confirmed"&&now<=deadline,cancellationDeadline:deadline.toISOString()};
}
function canonical(v:unknown):string{
 if(Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
 if(v&&typeof v==="object") return `{${Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+":"+canonical(v)).join(",")}}`;
 return JSON.stringify(v);
}
async function idempotent<T>(c:PoolClient,actor:Actor,scope:string,key:string|undefined,input:unknown,run:()=>Promise<{result:T;id:string;status:number}>):Promise<T>{
 if(!key)return (await run()).result;
 z.string().min(16).max(128).regex(/^[\x21-\x7e]+$/).parse(key);
 const hash=createHash("sha256").update(canonical(input)).digest("hex");
 const previous=z.object({request_hash:z.string(),response:z.unknown()}).optional().parse((await c.query("SELECT request_hash,response FROM api_idempotency_keys WHERE actor_scope=$1 AND route_scope=$2 AND key=$3 AND expires_at>clock_timestamp()",[String(actor.id),scope,key])).rows[0]);
 if(previous){if(previous.request_hash!==hash)fail("IDEMPOTENCY_KEY_REUSED");return previous.response as T;}
 const out=await run();
 await c.query(`INSERT INTO api_idempotency_keys(actor_scope,route_scope,key,request_hash,resource_id,response,http_status) VALUES($1,$2,$3,$4,$5,$6,$7)
 ON CONFLICT(actor_scope,route_scope,key) DO UPDATE SET request_hash=EXCLUDED.request_hash,resource_id=EXCLUDED.resource_id,response=EXCLUDED.response,http_status=EXCLUDED.http_status,created_at=clock_timestamp(),expires_at=clock_timestamp()+interval '7 days'`,[String(actor.id),scope,key,hash,out.id,out.result,out.status]);
 return out.result;
}
export function validateTiming(start:Date,s:Pick<repo.Settings,"min_notice_minutes"|"max_horizon_days"|"timezone">,now:Date,force=false){
 if(start<now)fail("TIME_IN_PAST",422);
 if(!force&&start<addMinutes(now,s.min_notice_minutes))fail("TOO_SOON",422);
 if(start>addDaysLocal(now,s.max_horizon_days,s.timezone))fail("HORIZON_EXCEEDED",422);
}
type Manual={resourceId?:string;adminNotes?:string;notificationExceptionReason?:string;manual:true};
type LinkedReschedule={appointment:repo.Appointment;adminNotes?:string;notificationExceptionReason?:string};
async function create(c:PoolClient,actor:Actor,v:Booking,s:repo.Settings,now:Date,previous?:string,force=false,eventActor=actor.id,manual?:Manual,linked?:LinkedReschedule){
 // Only the validated signed-link path supplies an existing appointment snapshot.
 const profile=linked?{name:linked.appointment.patient_name,email:linked.appointment.email_snapshot,phone_e164:linked.appointment.phone_snapshot}:manual?await repo.profile(c,actor.id):await usable(c,s,actor,v.channels);
 if(manual){
  if(!(await c.query("SELECT active FROM users WHERE id=$1",[actor.id])).rows[0]?.active)fail("PATIENT_INACTIVE",422);
  if(!profile.name?.trim()||!profile.phone_e164)fail("PROFILE_INCOMPLETE",422);
  const allowed=await authorizedChannels(c,s,actor.id,v.channels);
  if(allowed.length!==v.channels.length||(!allowed.length&&!manual.notificationExceptionReason))fail("NO_USABLE_CHANNEL",422);
 }
 const start=new Date(v.startsAt);
 validateTiming(start,s,now,force);
 const date=dateInZone(start,s.timezone);
 const slot=(await catalog(c,s,date,nextDate(date),now,force)).find(x=>+x.start===+start);
 if(!slot)fail("SLOT_UNAVAILABLE");
 if(manual?.resourceId)slot.resources=slot.resources.filter(id=>id===manual.resourceId);
 if(!slot.resources.length)fail("SLOT_TAKEN");
 // All eligible resources are considered. Balance local-day load, then UUID.
 const counts=z.array(z.object({resource_id:z.uuid(),count:z.string()})).parse((await c.query(`SELECT resource_id,count(*)::text FROM appointments WHERE status='confirmed' AND starts_at >= $1 AND starts_at < $2 GROUP BY resource_id`,[boundary(date,"00:00",s.timezone),boundary(nextDate(date),"00:00",s.timezone)])).rows);
 const candidates=slot.resources.sort((a,b)=>Number(counts.find(x=>x.resource_id===a)?.count??0)-Number(counts.find(x=>x.resource_id===b)?.count??0)||a.localeCompare(b));
 const a=repo.appointmentSchema.parse((await c.query(`INSERT INTO appointments(patient_id,resource_id,starts_at,ends_at,duration_minutes,patient_timezone,patient_notes,is_first_visit,insurance_provider,booking_channels,patient_name,email_snapshot,phone_snapshot,rescheduled_from,admin_notes,notification_exception_reason)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
 [actor.id,candidates[0],start,slot.end,s.appointment_duration_minutes,linked?.appointment.patient_timezone??v.tz,v.notes??null,v.isFirstVisit??null,v.insuranceProvider??null,v.channels,profile.name,profile.email,profile.phone_e164,previous??null,linked?.adminNotes??manual?.adminNotes??null,linked?(v.channels.length?linked.notificationExceptionReason??null:"signed_link_no_usable_channel"):manual?.notificationExceptionReason??null])).rows[0]);
 const eventId=await repo.event(c,a.id,previous?"rescheduled":"created",eventActor,previous?{previousAppointmentId:previous}:{});
 await enqueue(c,a,s,eventId,now,previous?"reschedule":"confirmation");await repo.audit(c,eventActor,previous?"appointment.rescheduled":"appointment.created",a.id);
 return {appointment:await dto(c,a,s,now),notifications:await summaries(c,a.id,actor.id)};
}
export async function book(pool:Pool,actor:Actor,input:unknown,key?:string){
 const v=bookingInput.parse(input);
 return transaction(pool,async c=>idempotent(c,actor,"create",key,v,async()=>{const s=await repo.settings(c),now=await repo.clock(c);const result=await create(c,actor,v,s,now);return {result,id:result.appointment.id,status:201};}),true);
}
export async function cancel(pool:Pool,actor:Actor,id:string,input:unknown,key?:string){
 z.uuid().parse(id);const v=cancelInput.parse(input);
 return transaction(pool,async c=>idempotent(c,actor,`cancel:${id}`,key,v,async()=>{
  const result=await cancelInTransaction(c,actor,id);return {result,id,status:200};
 }));
}
// Shared by HTTP and the authenticated WhatsApp selection, in their transaction.
// The caller holds the scheduling advisory lock; never open a nested transaction.
export async function cancelInTransaction(c:PoolClient,actor:Actor,id:string){
  z.uuid().parse(id);
  const a=await repo.appointment(c,id);own(a,actor);const s=await repo.settings(c),now=await repo.clock(c);
  if(a.status!=="cancelled"){
   if(a.status!=="confirmed")fail("APPOINTMENT_STATE_CONFLICT");window(a,s,now,actor);
   await c.query("UPDATE appointments SET status='cancelled',cancelled_at=$2,cancelled_by=$3,version=version+1,updated_at=$2 WHERE id=$1",[id,now,actor.id]);
   await invalidate(c,id);const event=await repo.event(c,id,"cancelled",actor.id);await enqueue(c,{...a,booking_channels:await authorizedChannels(c,s,a.patient_id,a.booking_channels)},s,event,now,"cancellation");await repo.audit(c,actor.id,"appointment.cancelled",id);
  }
  return {appointment:await dto(c,(await repo.appointment(c,id))!,s,now)};
}
export async function requestChangeInTransaction(c:PoolClient,actor:Actor,id:string,source:"link"|"whatsapp"){
 z.uuid().parse(id);
 const a=await repo.appointment(c,id);own(a,actor);
 const s=await repo.settings(c),now=await repo.clock(c);
 if(a.status!=="confirmed")fail("APPOINTMENT_STATE_CONFLICT");
 window(a,s,now,actor);
 const inserted=await c.query(`INSERT INTO appointment_change_requests(appointment_id,source)
  VALUES($1,$2) ON CONFLICT(appointment_id) DO NOTHING RETURNING appointment_id`,[id,source]);
 if(!inserted.rowCount)return {recorded:false};
 await c.query("UPDATE appointments SET reschedule_requested_at=$2,version=version+1,updated_at=$2 WHERE id=$1",[id,now]);
 const event=await repo.event(c,id,"change_requested",actor.id,{source});
 await enqueueChangeRequest(c,a,s,event,now);
 await repo.audit(c,actor.id,"appointment.change_requested",id);
 return {recorded:true};
}
export async function requestChange(pool:Pool,actor:Actor,id:string){
 return transaction(pool,c=>requestChangeInTransaction(c,actor,id,"link"));
}
export async function reschedule(pool:Pool,actor:Actor,id:string,input:unknown,key?:string){
 z.uuid().parse(id);const v=rescheduleInput.parse(input);
 return transaction(pool,async c=>idempotent(c,actor,`reschedule:${id}`,key,v,async()=>{
  return rescheduleInTransaction(c,actor,id,v);
 }),true);
}
async function rescheduleInTransaction(c:PoolClient,actor:Actor,id:string,v:z.infer<typeof rescheduleInput>,signedLink=false){
  const a=await repo.appointment(c,id);own(a,actor);const s=await repo.settings(c),now=await repo.clock(c);
  if(a.status!=="confirmed")fail("APPOINTMENT_STATE_CONFLICT");
  window(a,s,now,actor);
  if(+a.starts_at===+new Date(v.startsAt)){const result={appointment:await dto(c,a,s,now),previousAppointmentId:id,notifications:await summaries(c,id,actor.id)};return {result,id,status:201};}
  let channels=await authorizedChannels(c,s,a.patient_id,a.booking_channels);
  if(signedLink&&channels.length){
   // Keep the original snapshots, but never enqueue to a changed/removed contact.
   // Consent and enabled-channel filtering above still apply; none is also valid.
   const current=(await c.query<{email:string|null;phone_e164:string|null}>("SELECT email,phone_e164 FROM users WHERE id=$1",[a.patient_id])).rows[0];
   channels=channels.filter(ch=>ch==="email"?!!a.email_snapshot&&a.email_snapshot===current?.email:!!a.phone_snapshot&&a.phone_snapshot===current?.phone_e164);
  }
  if(!channels.length&&actor.role!=="admin"&&!signedLink)fail("NO_USABLE_CHANNEL",422);
  await c.query("UPDATE appointments SET status='cancelled',cancelled_at=$2,cancelled_by=$3,version=version+1,updated_at=$2 WHERE id=$1",[id,now,actor.id]);await invalidate(c,id);
  await repo.event(c,id,"rescheduled",actor.id);
  // Retire the old slot without a cancellation notice. create() below enqueues
  // the reschedule notice and reminders for the replacement appointment.
  // Account/admin changes retain their existing profile rules. Signed links reuse
  // the original owner's contact and clinical snapshots, not new-booking eligibility.
  const owner={id:a.patient_id,role:"patient" as const};
  const metadata=actor.role==="admin"||signedLink?(await c.query("SELECT admin_notes,notification_exception_reason FROM appointments WHERE id=$1",[id])).rows[0]:null;
  const preserved=metadata?{adminNotes:metadata.admin_notes??undefined,notificationExceptionReason:metadata.notification_exception_reason??undefined}:undefined;
  const created=await create(c,owner,{...v,channels,notes:a.patient_notes??undefined,isFirstVisit:a.is_first_visit??undefined,insuranceProvider:a.insurance_provider??undefined},s,now,id,false,actor.id,actor.role==="admin"?{manual:true,...preserved}:undefined,signedLink?{appointment:a,...preserved}:undefined);
  const result={...created,previousAppointmentId:id};return {result,id:created.appointment.id,status:201};
}
/** A capability never becomes a session or a general patient Actor at the API boundary. */
export async function rescheduleWithLink(pool:Pool,token:unknown,input?:unknown){
 const capability=readRescheduleCapability(token,env().AUTH_SECRET);
 const v=input===undefined?undefined:rescheduleInput.parse(input);
 return transaction(pool,async c=>{
  const a=await repo.appointment(c,capability.id),now=await repo.clock(c);
  if(!a)fail("RESCHEDULE_LINK_INVALID",403);
  assertRescheduleCapability(capability,a,now);
  if(!(await c.query("SELECT active FROM users WHERE id=$1",[a.patient_id])).rows[0]?.active)fail("RESCHEDULE_LINK_INVALID",403);
  const s=await repo.settings(c),actor:Actor={id:a.patient_id,role:"patient"};
  window(a,s,now,actor);
  // Only this small allowlisted view is ever returned; never notes, contacts or successor IDs.
  const view=(startsAt:string,endsAt:string)=>({startsAt,endsAt,clinic:{name:s.clinic_name,address:s.clinic_address,timezone:s.timezone}});
  if(!v)return view(a.starts_at.toISOString(),a.ends_at.toISOString());
  if(+a.starts_at===+new Date(v.startsAt))fail("SLOT_UNCHANGED",422);
  // Validation and mutation share the scheduling lock and transaction. Success cancels
  // the original row (and increments its version); rollback leaves the link usable.
  const {result}=await rescheduleInTransaction(c,actor,a.id,v,true);
  return view(result.appointment.startsAt,result.appointment.endsAt);
 },true);
}
export async function detail(pool:Pool,actor:Actor,id:string){
 z.uuid().parse(id);const c=await pool.connect();
 try{const r=await c.query("SELECT * FROM appointments WHERE id=$1",[id]);const a=r.rows[0]?repo.appointmentSchema.parse(r.rows[0]):null;own(a,actor);return {appointment:await dto(c,a,await repo.settings(c),await repo.clock(c)),notifications:await summaries(c,id,a.patient_id)};}finally{c.release();}
}
function cursorSign(value:string,secret:string){return createHmac("sha256",secret).update(value).digest("base64url");}
export async function list(pool:Pool,actor:Actor,input:Record<string,string>,secret:string){
 const v=z.strictObject({status:z.enum(["confirmed","cancelled","completed","no_show"]).optional(),upcoming:z.enum(["true","false"]).optional(),limit:z.coerce.number().int().min(1).max(100).default(25),cursor:z.string().max(2000).optional()}).parse(input);
 const filter=JSON.stringify({status:v.status,upcoming:v.upcoming,actor:actor.id});
 let last:{startsAt:string;id:string}|null=null;
 if(v.cursor){
  const [payload,sig]=v.cursor.split(".");
  const expected=cursorSign(payload,secret);
  if(!sig||sig.length!==expected.length||!timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))fail("VALIDATION_ERROR",422);
  const decoded=z.object({filter:z.string(),startsAt:utc,id:z.uuid()}).parse(JSON.parse(Buffer.from(payload,"base64url").toString()));
  if(decoded.filter!==filter)fail("VALIDATION_ERROR",422);last=decoded;
 }
 const c=await pool.connect();try{
  const rows=z.array(repo.appointmentSchema).parse((await c.query(`SELECT * FROM appointments WHERE patient_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::boolean IS NULL OR (starts_at>=clock_timestamp())=$3)
  AND ($4::timestamptz IS NULL OR (starts_at,id)>($4,$5::uuid)) ORDER BY starts_at,id LIMIT $6`,[actor.id,v.status??null,v.upcoming===undefined?null:v.upcoming==="true",last?.startsAt??null,last?.id??null,v.limit+1])).rows);
  const s=await repo.settings(c),now=await repo.clock(c),items=await Promise.all(rows.slice(0,v.limit).map(a=>dto(c,a,s,now)));
  const end=items.at(-1);let nextCursor:string|null=null;
  if(rows.length>v.limit&&end){const payload=Buffer.from(JSON.stringify({filter,startsAt:end.startsAt,id:end.id})).toString("base64url");nextCursor=payload+"."+cursorSign(payload,secret);}
  return {items,nextCursor};
 }finally{c.release();}
}
export async function blockTime(pool:Pool,actor:Actor,input:unknown,key?:string){
 if(actor.role!=="admin")fail("FORBIDDEN",403);
 const v=z.strictObject({resourceIds:z.array(z.uuid()).min(1).max(100).refine(v=>new Set(v).size===v.length),startsAt:utc,endsAt:utc,reason:z.string().max(500).optional()}).refine(v=>v.endsAt>v.startsAt).parse(input);
 return transaction(pool,async c=>{
  let hash="";
  if(key){
   z.string().min(16).max(128).regex(/^[!-~]+$/).parse(key);
   hash=createHash("sha256").update(canonical(v)).digest("hex");
   const old=(await c.query("SELECT request_hash,response FROM admin_operation_keys WHERE actor_id=$1 AND scope='time-off' AND key=$2 AND expires_at>clock_timestamp()",[actor.id,key])).rows[0];
   if(old){if(old.request_hash!==hash)fail("IDEMPOTENCY_KEY_REUSED");return z.object({items:z.array(z.uuid())}).parse(old.response);}
  }
 const active=z.array(z.object({id:z.uuid()})).parse((await c.query("SELECT id FROM resources WHERE id=ANY($1::uuid[])",[v.resourceIds])).rows);
  if(active.length!==v.resourceIds.length)fail("NOT_FOUND",404);
  if((await c.query("SELECT id FROM appointments WHERE resource_id=ANY($1::uuid[]) AND status='confirmed' AND starts_at<$3 AND ends_at>$2",[v.resourceIds,v.startsAt,v.endsAt])).rowCount)fail("APPOINTMENTS_CONFLICT");
  if((await c.query("SELECT id FROM time_off WHERE resource_id=ANY($1::uuid[]) AND starts_at<$3 AND ends_at>$2",[v.resourceIds,v.startsAt,v.endsAt])).rowCount)fail("TIME_OFF_CONFLICT");
  const items:string[]=[];for(const id of [...v.resourceIds].sort()){const row=z.object({id:z.uuid()}).parse((await c.query("INSERT INTO time_off(resource_id,starts_at,ends_at,reason,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id",[id,v.startsAt,v.endsAt,v.reason??null,actor.id])).rows[0]);items.push(row.id);}
  await repo.audit(c,actor.id,"time_off.created",items[0],"time_off");
  if(key)await c.query("INSERT INTO admin_operation_keys(actor_id,scope,key,request_hash,response) VALUES($1,'time-off',$2,$3,$4) ON CONFLICT(actor_id,scope,key) DO UPDATE SET request_hash=EXCLUDED.request_hash,response=EXCLUDED.response,expires_at=clock_timestamp()+interval '7 days'",[actor.id,key,hash,{items}]);
  return {items};
 });
}
export async function configure(pool:Pool,actor:Actor,input:unknown,version:number){
 if(actor.role!=="admin")fail("FORBIDDEN",403);
 const v=z.strictObject({durationMinutes:z.number().int().min(5).max(480).optional(),resourceId:z.uuid().optional(),active:z.boolean().optional(),timezone:timezone.optional()}).refine(v=>v.resourceId!==undefined?v.active!==undefined:v.active===undefined).parse(input);
 return transaction(pool,async c=>{
  const s=await repo.settings(c);
  if(s.version!==version)fail("PRECONDITION_FAILED",412);
  if(v.timezone&&v.timezone!==s.timezone&&(await c.query("SELECT 1 FROM appointments WHERE status='confirmed' AND starts_at>clock_timestamp() LIMIT 1")).rowCount)fail("TIMEZONE_CHANGE_REQUIRES_REVIEW");
  if(v.resourceId)await c.query("UPDATE resources SET active=$2,version=version+1 WHERE id=$1",[v.resourceId,v.active]);
  await c.query("UPDATE app_settings SET appointment_duration_minutes=COALESCE($1,appointment_duration_minutes),timezone=COALESCE($2,timezone),version=version+1 WHERE id=1",[v.durationMinutes??null,v.timezone??null]);
  await repo.audit(c,actor.id,"schedule.configured","1","app_settings");return {version:s.version+1};
 });
}

// Manual operation records staff authorization, never authenticates as the patient.
export async function adminBook(pool:Pool,actor:Actor,input:unknown,key?:string){
 if(actor.role!=="admin")fail("FORBIDDEN",403);
 const patient=z.strictObject({name:z.string().trim().min(1).max(100),email:z.email().transform(v=>v.trim().toLowerCase()),phoneE164:z.string().refine(v=>!!parsePhoneNumberFromString(v)?.isValid()),timezone});
 const schema=bookingInput.omit({channels:true}).extend({
  patientId:z.number().int().positive().optional(),patient:patient.optional(),
  channels:z.array(channel).max(2).refine(v=>new Set(v).size===v.length),
  resourceId:z.uuid().optional(),force:z.boolean().default(false),adminNotes:z.string().max(4000).optional(),
  notificationExceptionReason:z.string().trim().min(1).max(500).optional(),
  authorizationSource:z.string().trim().min(5).max(120).optional(),
 }).refine(v=>!!v.patientId!==!!v.patient).refine(v=>v.channels.length>0||!!v.notificationExceptionReason);
 const v=schema.parse(input);
 return transaction(pool,async c=>idempotent(c,actor,"admin-create",key,v,async()=>{
  let patientId=v.patientId;
  if(v.patient){
   const existing=(await c.query("SELECT id FROM users WHERE email=$1",[v.patient.email])).rows[0];
   patientId=existing?.id;
   if(!patientId)patientId=(await c.query("INSERT INTO users(name,email,phone_e164,timezone) VALUES($1,$2,$3,$4) RETURNING id",[v.patient.name,v.patient.email,parsePhoneNumberFromString(v.patient.phoneE164)!.number,v.patient.timezone])).rows[0].id;
  }
  if(!(await c.query("SELECT id FROM users WHERE id=$1",[patientId])).rowCount)fail("NOT_FOUND",404);
  if(v.authorizationSource)for(const ch of v.channels){
   // Never reset a provider opt-out from an administrator's booking form.
   const optout=(await c.query("SELECT opted_out_at FROM patient_contact_preferences WHERE user_id=$1 AND channel=$2",[patientId,ch])).rows[0];
   if(optout?.opted_out_at)fail("NO_USABLE_CHANNEL",422);
   const consent=(await c.query("INSERT INTO consent_records(user_id,purpose,channel,policy_version,action,source) VALUES($1,'appointment_notifications',$2,'staff-recorded-v1','grant',$3) RETURNING id",[patientId,ch,"admin:"+v.authorizationSource])).rows[0].id;
   await c.query("INSERT INTO patient_contact_preferences(user_id,channel,enabled,consent_record_id) VALUES($1,$2,true,$3) ON CONFLICT(user_id,channel) DO UPDATE SET enabled=true,consent_record_id=EXCLUDED.consent_record_id,updated_at=clock_timestamp()",[patientId,ch,consent]);
  }
  const s=await repo.settings(c),now=await repo.clock(c);
  const result=await create(c,{id:patientId!,role:"patient"},v,s,now,undefined,v.force,actor.id,{manual:true,resourceId:v.resourceId,adminNotes:v.adminNotes,notificationExceptionReason:v.notificationExceptionReason});
  await repo.audit(c,actor.id,v.force?"appointment.manual_force":"appointment.manual",result.appointment.id);
  return {result,id:result.appointment.id,status:201};
 }),true);
}
