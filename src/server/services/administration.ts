import "server-only";
import { createHash,createHmac,timingSafeEqual } from "node:crypto";
import type { Pool,PoolClient } from "pg";
import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { transaction,type Actor } from "./scheduling";
import * as repo from "../repositories/scheduling";
import { fail } from "./errors";
import { utc,timezone,dateInZone,nextDate,dayOfWeek,boundary } from "./time";
import { calendarId } from "./calendar-mirror";
import { afternoonBreakMinutes,clockMinutes } from "@/lib/working-hours";

const uuid=z.uuid(),channel=z.enum(["email","whatsapp"]);
const name=z.string().trim().min(1).max(100);
const phone=z.string().refine(v=>!!parsePhoneNumberFromString(v)?.isValid()).transform(v=>parsePhoneNumberFromString(v)!.number);
export const patientInput=z.strictObject({name,email:z.email().max(255).transform(v=>v.trim().toLowerCase()),phoneE164:phone,timezone,active:z.boolean().default(true),channels:z.array(channel).max(2).optional()});
const resourceInput=z.strictObject({name,active:z.boolean().default(false)});
const rule=z.strictObject({weekday:z.number().int().min(0).max(6),startTime:z.string().regex(/^\d{2}:\d{2}$/),endTime:z.string().regex(/^\d{2}:\d{2}$/),active:z.boolean()}).refine(v=>v.startTime<v.endTime&&v.endTime<="23:59"&&v.startTime<="23:59"&&Number(v.startTime.slice(3))<60&&Number(v.endTime.slice(3))<60);
function checkRules(v:{rules:z.infer<typeof rule>[]},ctx:z.RefinementCtx){
 for(let i=0;i<v.rules.length;i++)for(let j=i+1;j<v.rules.length;j++){
  const a=v.rules[i],b=v.rules[j];
  if(a.active&&b.active&&a.weekday===b.weekday&&a.startTime<b.endTime&&a.endTime>b.startTime)ctx.addIssue({code:"custom",message:"Overlapping rules",path:["rules"]});
 }
}
export const rulesInput=z.strictObject({resourceId:uuid,rules:z.array(rule).max(100)}).superRefine(checkRules);
const workingHoursInput=z.strictObject({rules:z.array(rule).max(100)}).superRefine(checkRules);
function requireWorkingHoursBreak(rules:z.infer<typeof rule>[]){
 for(let weekday=0;weekday<7;weekday++){
  const active=rules.filter(r=>r.active&&r.weekday===weekday).sort((a,b)=>a.startTime.localeCompare(b.startTime));
  for(let i=1;i<active.length;i++)
   if(clockMinutes(active[i].startTime)!<clockMinutes(active[i-1].endTime)!+afternoonBreakMinutes)
    fail("WORKING_HOURS_BREAK_REQUIRED",422);
 }
}
export const settingsInput=z.strictObject({
 clinicName:z.string().trim().max(100),clinicAddress:z.string().max(500),
 customTimezone:z.boolean(),timezone:timezone.default("Europe/Madrid"),
 durationMinutes:z.number().int().min(5).max(480),minNoticeMinutes:z.number().int().min(0).max(525600),
 maxHorizonDays:z.number().int().min(1).max(365),cancellationWindowHours:z.number().int().min(0).max(720),
 reminderHours:z.number().int().min(1).max(8),reminderDays:z.number().int().min(1).max(7),
 emailEnabled:z.boolean(),whatsappEnabled:z.boolean(),bookingEnabled:z.boolean(),
 calendarMirrorEnabled:z.boolean().default(false),googleCalendarId:calendarId.default(""),
}).refine(v=>!v.calendarMirrorEnabled||!!v.googleCalendarId,{message:"Indica el ID del calendario",path:["googleCalendarId"]});
const range=z.strictObject({from:utc,to:utc,resourceId:uuid.optional()}).refine(v=>+new Date(v.to)>+new Date(v.from)&&+new Date(v.to)-+new Date(v.from)<=31*86400000);
export function admin(actor:Actor){if(actor.role!=="admin")fail("FORBIDDEN",403);}
export function version(header:string|null){if(!header)fail("PRECONDITION_REQUIRED",428);return z.coerce.number().int().positive().parse(header.replace(/^"|"$/g,""));}
function match(actual:number,expected:number){if(actual!==expected)fail("PRECONDITION_FAILED",412);}
async function resource(c:PoolClient,id:string){const r=(await c.query("SELECT id,name,active,version FROM resources WHERE id=$1",[uuid.parse(id)])).rows[0];if(!r)fail("NOT_FOUND",404);return r as {id:string;name:string;active:boolean;version:number};}
async function warnings(c:PoolClient,id?:string){return Number((await c.query("SELECT count(*) FROM appointments WHERE status='confirmed' AND starts_at>clock_timestamp() AND ($1::uuid IS NULL OR resource_id=$1)",[id??null])).rows[0].count);}
export async function resources(pool:Pool,actor:Actor){admin(actor);return {items:(await pool.query("SELECT id,name,active,version FROM resources ORDER BY created_at,id")).rows};}
export async function saveResource(pool:Pool,actor:Actor,input:unknown,id?:string,expected?:number){
 admin(actor);const v=resourceInput.parse(input);
 return transaction(pool,async c=>{
  if(id){const old=await resource(c,id);match(old.version,expected!);
   if(v.active&&!(await c.query("SELECT 1 FROM availability_rules WHERE resource_id=$1 AND active LIMIT 1",[id])).rowCount)fail("RESOURCE_NEEDS_HOURS",422);
   await c.query("UPDATE resources SET name=$2,active=$3,version=version+1,updated_at=clock_timestamp() WHERE id=$1",[id,v.name,v.active]);
  }else{id=(await c.query("INSERT INTO resources(name,active) VALUES($1,false) RETURNING id",[v.name])).rows[0].id;}
  await repo.audit(c,actor.id,"resource.saved",id!,"resource");
  return {...await resource(c,id!),affectedAppointments:await warnings(c,id)};
 });
}
export async function removeResource(pool:Pool,actor:Actor,id:string,expected:number){admin(actor);return transaction(pool,async c=>{const r=await resource(c,id);match(r.version,expected);if(r.active){await c.query("UPDATE resources SET active=false,version=version+1,updated_at=clock_timestamp() WHERE id=$1",[id]);await repo.audit(c,actor.id,"resource.deactivated",id,"resource");}return {affectedAppointments:await warnings(c,id)};});}
export async function availability(pool:Pool,actor:Actor,id:string){
 admin(actor);const c=await pool.connect();try{return {resource:await resource(c,id),rules:(await c.query('SELECT weekday,start_time::text AS "startTime",end_time::text AS "endTime",active FROM availability_rules WHERE resource_id=$1 ORDER BY weekday,start_time',[id])).rows.map(x=>({...x,startTime:x.startTime.slice(0,5),endTime:x.endTime.slice(0,5)}))};}finally{c.release();}
}
export async function saveRules(pool:Pool,actor:Actor,input:unknown,expected:number){
 admin(actor);const v=rulesInput.parse(input);requireWorkingHoursBreak(v.rules);return transaction(pool,async c=>{
  const r=await resource(c,v.resourceId);match(r.version,expected);
  await c.query("DELETE FROM availability_rules WHERE resource_id=$1",[v.resourceId]);
  for(const x of v.rules)await c.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time,active) VALUES($1,$2,$3,$4,$5)",[r.id,x.weekday,x.startTime,x.endTime,x.active]);
  await c.query("UPDATE resources SET version=version+1,updated_at=clock_timestamp() WHERE id=$1",[r.id]);
  await repo.audit(c,actor.id,"availability.replaced",r.id,"resource");
  return {version:r.version+1,affectedAppointments:await warnings(c,r.id)};
 });
}
// A clinic-wide editor over the existing per-capacity rules, not a second calendar.
async function workingHoursState(c:PoolClient){
 const resources=z.array(z.object({id:uuid,version:z.number(),active:z.boolean()})).parse((await c.query("SELECT id,version,active FROM resources ORDER BY id")).rows);
 const rows=z.array(z.object({resourceId:uuid,weekday:z.number(),startTime:z.string(),endTime:z.string(),active:z.boolean()})).parse((await c.query(`SELECT resource_id AS "resourceId",weekday,start_time::text AS "startTime",end_time::text AS "endTime",active
  FROM availability_rules ORDER BY resource_id,weekday,start_time,end_time,active`)).rows);
 const {timezone}=await repo.settings(c);
 const version=createHash("sha256").update(JSON.stringify({resources,rows,timezone})).digest("hex");
 const active=resources.filter(r=>r.active),scope=active.length?active:resources;
 const schedule=(id:string)=>rows.filter(r=>r.resourceId===id&&r.active).map(r=>({weekday:r.weekday,startTime:r.startTime.slice(0,5),endTime:r.endTime.slice(0,5),active:true}));
 const rules=scope.length?schedule(scope[0].id):[];
 const mixed=scope.some(r=>JSON.stringify(schedule(r.id))!==JSON.stringify(rules));
 return {version,rules,mixed,timezone,canEdit:resources.length>0,enabled:active.length>0};
}
export async function workingHours(pool:Pool,actor:Actor){
 admin(actor);return transaction(pool,workingHoursState);
}
export async function saveWorkingHours(pool:Pool,actor:Actor,input:unknown,header:string|null){
 admin(actor);const v=workingHoursInput.parse(input);requireWorkingHoursBreak(v.rules);
 if(!header)fail("PRECONDITION_REQUIRED",428);
 const expected=z.string().regex(/^"[a-f0-9]{64}"$/).parse(header).slice(1,-1);
 return transaction(pool,async c=>{
  const before=await workingHoursState(c);
  if(before.version!==expected)fail("WORKING_HOURS_CONFLICT",412);
  if(!before.canEdit)fail("WORKING_HOURS_NOT_CONFIGURED",422);
  // Replace only future availability. Appointments, capacity activation and
  // notification/calendar queues are deliberately untouched.
  await c.query("DELETE FROM availability_rules");
  for(const x of v.rules)await c.query(`INSERT INTO availability_rules(resource_id,weekday,start_time,end_time,active)
   SELECT id,$1,$2,$3,$4 FROM resources`,[x.weekday,x.startTime,x.endTime,x.active]);
  await c.query("UPDATE resources SET version=version+1,updated_at=clock_timestamp()");
  await repo.audit(c,actor.id,"availability.weekly_replaced","clinic","settings");
  return {...await workingHoursState(c),affectedAppointments:await warnings(c)};
 });
}
export async function timeOff(pool:Pool,actor:Actor,input:unknown){admin(actor);const v=range.parse(input);return {items:(await pool.query('SELECT id,resource_id AS "resourceId",starts_at AS "startsAt",ends_at AS "endsAt",reason FROM time_off WHERE starts_at<$2 AND ends_at>$1 AND ($3::uuid IS NULL OR resource_id=$3) ORDER BY starts_at,id LIMIT 2001',[v.from,v.to,v.resourceId??null])).rows};}
export async function removeTimeOff(pool:Pool,actor:Actor,id:string){admin(actor);uuid.parse(id);return transaction(pool,async c=>{await c.query("DELETE FROM time_off WHERE id=$1",[id]);await repo.audit(c,actor.id,"time_off.removed",id,"time_off");});}

function sign(v:string,secret:string){return createHmac("sha256",secret).update(v).digest("base64url");}
function cursor(raw:string|undefined,filter:string,secret:string){
 if(!raw)return null;const [v,sig]=raw.split("."),expected=sign(v,secret);
 if(!sig||sig.length!==expected.length||!timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))fail("VALIDATION_ERROR",422);
 const out=z.object({filter:z.string(),value:z.string(),id:z.string()}).parse(JSON.parse(Buffer.from(v,"base64url").toString()));if(out.filter!==filter)fail("VALIDATION_ERROR",422);return out;
}
function page<T>(rows:T[],limit:number,filter:string,secret:string,key:(r:T)=>{value:string;id:string}){
 const items=rows.slice(0,limit),end=items.at(-1);let nextCursor:string|null=null;
 if(rows.length>limit&&end){const value=Buffer.from(JSON.stringify({filter,...key(end)})).toString("base64url");nextCursor=value+"."+sign(value,secret);}
 return {items,nextCursor};
}
const paging={q:z.string().max(100).default(""),limit:z.coerce.number().int().min(1).max(100).default(25),cursor:z.string().max(2000).optional()};
export async function patients(pool:Pool,actor:Actor,input:unknown,secret:string){
 admin(actor);const v=z.strictObject(paging).parse(input),filter=JSON.stringify({q:v.q,scope:"patients"}),last=cursor(v.cursor,filter,secret);
 const rows=(await pool.query('SELECT id,name,email,phone_e164 AS "phoneE164",timezone,active,profile_version AS version FROM users WHERE role=\'patient\' AND email NOT LIKE \'%@eliminado.invalid\' AND (name ILIKE $1 OR email ILIKE $1 OR phone_e164 ILIKE $1) AND id>$2 ORDER BY id LIMIT $3',["%"+v.q+"%",last?z.coerce.number().int().positive().parse(last.id):0,v.limit+1])).rows;
 return page(rows,v.limit,filter,secret,r=>({value:String(r.id),id:String(r.id)}));
}
export async function patientDetail(pool:Pool,actor:Actor,id:number,input:unknown,secret:string){
 admin(actor);z.number().int().positive().parse(id);const v=z.strictObject({limit:paging.limit,cursor:paging.cursor}).parse(input);
 const c=await pool.connect();try{
  const profile=(await c.query('SELECT id,name,email,phone_e164 AS "phoneE164",timezone,active,profile_version AS version FROM users WHERE id=$1 AND role=\'patient\' AND email NOT LIKE \'%@eliminado.invalid\'',[id])).rows[0];if(!profile)fail("NOT_FOUND",404);
  const pendingAppointments=await pendingCount(c,id);
  const filter=JSON.stringify({id,scope:"history"}),last=cursor(v.cursor,filter,secret);
  const rows=(await c.query('SELECT id,starts_at AS "startsAt",ends_at AS "endsAt",status,version FROM appointments WHERE patient_id=$1 AND ($2::timestamptz IS NULL OR (starts_at,id)>($2,$3::uuid)) ORDER BY starts_at,id LIMIT $4',[id,last?.value??null,last?.id??null,v.limit+1])).rows;
  await repo.audit(c,actor.id,"patient.viewed",String(id),"patient");return {profile,pendingAppointments,channels:await patientChannels(c,id),...page(rows,v.limit,filter,secret,r=>({value:r.startsAt.toISOString(),id:r.id}))};
 }finally{c.release();}
}
async function patientChannels(c:PoolClient,id:number){
 const rows=(await c.query("SELECT channel,enabled,opted_out_at FROM patient_contact_preferences WHERE user_id=$1",[id])).rows as {channel:"email"|"whatsapp";enabled:boolean;opted_out_at:Date|null}[];
 const one=(ch:"email"|"whatsapp")=>{const r=rows.find(x=>x.channel===ch);return {enabled:!!r?.enabled&&!r.opted_out_at,optedOut:!!r?.opted_out_at};};
 return {email:one("email"),whatsapp:one("whatsapp")};
}
// Canales aprobados por paciente, registrados por recepción. El motor de envío solo usa canales con preferencia activa y consentimiento.
// Nunca se reactiva un canal del que el propio paciente se dio de baja.
async function setPatientChannels(c:PoolClient,id:number,wanted:("email"|"whatsapp")[]){
 const current=await patientChannels(c,id);
 for(const ch of ["email","whatsapp"] as const){
  const enable=wanted.includes(ch);
  if(enable===current[ch].enabled)continue;
  if(enable&&current[ch].optedOut)fail("CHANNEL_OPTED_OUT",422);
  const consent=(await c.query("INSERT INTO consent_records(user_id,purpose,channel,policy_version,action,source) VALUES($1,'appointment_notifications',$2,'staff-recorded-v1',$3,'admin:patient-edit') RETURNING id",[id,ch,enable?"grant":"withdraw"])).rows[0].id;
  await c.query("INSERT INTO patient_contact_preferences(user_id,channel,enabled,consent_record_id) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,channel) DO UPDATE SET enabled=EXCLUDED.enabled,consent_record_id=EXCLUDED.consent_record_id,updated_at=clock_timestamp()",[id,ch,enable,consent]);
  if(!enable)await c.query("UPDATE notifications SET status='skipped',terminal_at=clock_timestamp(),terminal_reason='patient_preference' WHERE patient_id=$1 AND channel=$2 AND status IN ('pending','failed')",[id,ch]);
 }
}
async function pendingCount(c:PoolClient,id:number){return Number((await c.query("SELECT count(*) AS n FROM appointments WHERE patient_id=$1 AND status='confirmed' AND ends_at>clock_timestamp()",[id])).rows[0].n);}
// "Eliminar" borra los datos personales y oculta al paciente. La fila y sus citas pasadas se conservan anonimizadas:
// citas, eventos y auditoría referencian al usuario y citas_app no tiene DELETE sobre users ni appointments.
export async function removePatient(pool:Pool,actor:Actor,id:number,expected:number){
 admin(actor);z.number().int().positive().parse(id);return transaction(pool,async c=>{
  const old=(await c.query("SELECT role,profile_version,email FROM users WHERE id=$1 FOR UPDATE",[id])).rows[0];
  if(!old||old.role!=="patient"||String(old.email).endsWith("@eliminado.invalid"))fail("NOT_FOUND",404);match(old.profile_version,expected);
  if(await pendingCount(c,id))fail("PATIENT_HAS_PENDING_APPOINTMENTS",409);
  const email=`eliminado-${id}@eliminado.invalid`;
  await c.query('DELETE FROM sessions WHERE "userId"=$1',[id]);
  await c.query('DELETE FROM accounts WHERE "userId"=$1',[id]);
  await c.query("DELETE FROM verification_token WHERE identifier=$1",[old.email]);
  await c.query("UPDATE patient_contact_preferences SET enabled=false,updated_at=clock_timestamp() WHERE user_id=$1",[id]);
  await c.query(`UPDATE notifications SET status='cancelled',cancel_requested_at=clock_timestamp(),terminal_at=clock_timestamp(),terminal_reason='patient_deleted',updated_at=clock_timestamp()
   WHERE patient_id=$1 AND status IN ('pending','failed')`,[id]);
  await c.query("UPDATE appointments SET patient_name='Paciente eliminado',email_snapshot=$2,phone_snapshot='',patient_notes=NULL,updated_at=clock_timestamp() WHERE patient_id=$1",[id,email]);
  await c.query('UPDATE users SET name=\'Paciente eliminado\',email=$2,"emailVerified"=NULL,image=NULL,phone_e164=NULL,active=false,profile_version=profile_version+1 WHERE id=$1',[id,email]);
  await repo.audit(c,actor.id,"patient.deleted",String(id),"patient");
 });
}
export async function savePatient(pool:Pool,actor:Actor,input:unknown,id?:number,expected?:number){
 admin(actor);const v=patientInput.parse(input);return transaction(pool,async c=>{
  if(id){const old=(await c.query("SELECT role,profile_version,email FROM users WHERE id=$1 FOR UPDATE",[id])).rows[0];if(!old||old.role!=="patient")fail("NOT_FOUND",404);match(old.profile_version,expected!);
   const emailChanged=old.email!==v.email;
   // An authenticated admin may approve the address directly. This does not
   // bypass patient self-service or the ordinary email-link sign-in flow.
   try{
    await c.query(`UPDATE users SET name=$2,phone_e164=$3,timezone=$4,active=$5,email=$6,
     "emailVerified"=CASE WHEN $7 THEN clock_timestamp() ELSE "emailVerified" END,
     profile_version=profile_version+1 WHERE id=$1`,[id,v.name,v.phoneE164,v.timezone,v.active,v.email,emailChanged]);
   }catch(error){
    // The DB unique constraint is authoritative, including concurrent changes.
    if(error&&typeof error==="object"&&"code" in error&&error.code==="23505"&&
     "constraint" in error&&error.constraint==="users_email_key")fail("EMAIL_ALREADY_IN_USE",409);
    throw error;
   }
   if(!v.active||emailChanged)await c.query('DELETE FROM sessions WHERE "userId"=$1',[id]);
   if(emailChanged){
    await c.query("DELETE FROM verification_token WHERE identifier=ANY($1::text[])",[[old.email,v.email]]);
    await repo.audit(c,actor.id,"patient.email_changed_by_admin",String(id),"patient");
   }
  }else{
   const existing=(await c.query("SELECT id FROM users WHERE email=$1",[v.email])).rows[0];
   if(existing)return {id:existing.id,reused:true};
   id=(await c.query("INSERT INTO users(name,email,phone_e164,timezone,active) VALUES($1,$2,$3,$4,$5) RETURNING id",[v.name,v.email,v.phoneE164,v.timezone,v.active])).rows[0].id;
  }
  if(v.channels)await setPatientChannels(c,id!,v.channels);
  await repo.audit(c,actor.id,"patient.saved",String(id),"patient");return {id,reused:false};
 });
}
export async function getSettings(pool:Pool,actor:Actor){
 admin(actor);const c=await pool.connect();try{
  const s=await repo.settings(c);
  const hours=s.reminder_offsets_minutes.find(n=>n!==120&&n>=60&&n<=480&&n%60===0)??120;
  const days=s.reminder_offsets_minutes.find(n=>n>=1440&&n<=10080&&n%1440===0)??1440;
  return {version:s.version,clinicName:s.clinic_name,clinicAddress:s.clinic_address,timezone:s.timezone,durationMinutes:s.appointment_duration_minutes,minNoticeMinutes:s.min_notice_minutes,maxHorizonDays:s.max_horizon_days,cancellationWindowHours:s.cancellation_window_hours,reminderHours:hours/60,reminderDays:days/1440,emailEnabled:s.email_enabled,whatsappEnabled:s.whatsapp_enabled,bookingEnabled:s.booking_enabled,calendarMirrorEnabled:s.calendar_mirror_enabled,googleCalendarId:s.google_calendar_id};
 }finally{c.release();}
}
export async function saveSettings(pool:Pool,actor:Actor,input:unknown,expected:number){
 admin(actor);const v=settingsInput.parse(input);return transaction(pool,async c=>{
  const s=await repo.settings(c);match(s.version,expected);
  // Moving a live mirror needs explicit cleanup, not silently orphaned events.
  if(s.google_calendar_id!==v.googleCalendarId && (await c.query("SELECT 1 FROM notifications WHERE channel='calendar' LIMIT 1")).rowCount)
   fail("CALENDAR_ID_CHANGE_REQUIRES_REVIEW",422);
  const zone=v.customTimezone?v.timezone:"Europe/Madrid";
  if(s.timezone!==zone&&await warnings(c))fail("TIMEZONE_CHANGE_REQUIRES_REVIEW");
  const offsets=[...new Set([120,v.reminderHours*60,v.reminderDays*1440])].sort((a,b)=>a-b);
  await c.query(`UPDATE app_settings SET clinic_name=$1,clinic_address=$2,timezone=$3,appointment_duration_minutes=$4,min_notice_minutes=$5,max_horizon_days=$6,cancellation_window_hours=$7,reminder_offsets_minutes=$8,email_enabled=$9,whatsapp_enabled=$10,booking_enabled=$11,version=version+1,updated_at=clock_timestamp() WHERE id=1`,[v.clinicName,v.clinicAddress,zone,v.durationMinutes,v.minNoticeMinutes,v.maxHorizonDays,v.cancellationWindowHours,offsets,v.emailEnabled,v.whatsappEnabled,v.bookingEnabled]);
  await c.query("UPDATE app_settings SET calendar_mirror_enabled=$1,google_calendar_id=$2 WHERE id=1",[v.calendarMirrorEnabled,v.googleCalendarId]);
  if(v.calendarMirrorEnabled && (!s.calendar_mirror_enabled || s.google_calendar_id!==v.googleCalendarId))
   await c.query("SELECT enqueue_calendar_mirror(id) FROM appointments WHERE status='confirmed' AND starts_at>clock_timestamp()");
  await repo.audit(c,actor.id,"settings.saved","1","app_settings");
  return {version:s.version+1,reminderOffsetsMinutes:offsets,affectedAppointments:await warnings(c),warnings:(!v.emailEnabled&&!v.whatsappEnabled)?["CHANNELS_PAUSED_NO_NOTIFICATIONS"]:[]};
 });
}
const adminColumns=`a.id,a.patient_id AS "patientId",a.resource_id AS "resourceId",r.name AS "resourceName",u.name AS "patientName",u.email,u.phone_e164 AS "phoneE164",a.starts_at AS "startsAt",a.ends_at AS "endsAt",a.status,a.version,a.patient_notes AS "patientNotes",a.admin_notes AS "adminNotes",a.patient_confirmed_at AS "patientConfirmedAt",a.reschedule_requested_at AS "rescheduleRequestedAt"`;
export async function appointments(pool:Pool,actor:Actor,input:unknown,secret:string){
 admin(actor);const v=z.strictObject({...paging,from:utc,to:utc,status:z.enum(["confirmed","cancelled","completed","no_show"]).optional(),resourceId:uuid.optional()}).refine(v=>+new Date(v.to)>+new Date(v.from)&&+new Date(v.to)-+new Date(v.from)<=31*86400000).parse(input);
 const filter=JSON.stringify({...v,cursor:undefined,limit:undefined}),last=cursor(v.cursor,filter,secret);
 const rows=(await pool.query(`SELECT ${adminColumns} FROM appointments a JOIN users u ON u.id=a.patient_id JOIN resources r ON r.id=a.resource_id WHERE a.starts_at<$2 AND a.ends_at>$1 AND ($3::uuid IS NULL OR a.resource_id=$3) AND ($4::text IS NULL OR a.status=$4) AND (u.name ILIKE $5 OR u.email ILIKE $5 OR u.phone_e164 ILIKE $5) AND ($6::timestamptz IS NULL OR (a.starts_at,a.id)>($6,$7::uuid)) ORDER BY a.starts_at,a.id LIMIT $8`,[v.from,v.to,v.resourceId??null,v.status??null,"%"+v.q+"%",last?.value??null,last?.id??null,v.limit+1])).rows;
 return page(rows,v.limit,filter,secret,r=>({value:r.startsAt.toISOString(),id:r.id}));
}
export async function agenda(pool:Pool,actor:Actor,input:unknown){
 admin(actor);const v=range.parse(input),c=await pool.connect();try{
  await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const s=await repo.settings(c);
  const appointments=(await c.query(`SELECT ${adminColumns} FROM appointments a JOIN users u ON u.id=a.patient_id JOIN resources r ON r.id=a.resource_id WHERE a.starts_at<$2 AND a.ends_at>$1 AND ($3::uuid IS NULL OR a.resource_id=$3) ORDER BY a.starts_at,a.id LIMIT 2001`,[v.from,v.to,v.resourceId??null])).rows;
  const blocks=(await c.query('SELECT id,resource_id AS "resourceId",starts_at AS "startsAt",ends_at AS "endsAt",reason FROM time_off WHERE starts_at<$2 AND ends_at>$1 AND ($3::uuid IS NULL OR resource_id=$3) ORDER BY starts_at,id LIMIT 2001',[v.from,v.to,v.resourceId??null])).rows;
  const rules=await repo.rules(c),hours:{resourceId:string;startsAt:string;endsAt:string}[]=[];
  for(let d=dateInZone(new Date(v.from),s.timezone);d<=dateInZone(new Date(v.to),s.timezone);d=nextDate(d)){
   for(const r of rules.filter(r=>r.weekday===dayOfWeek(d)&&(!v.resourceId||r.resource_id===v.resourceId))){
    const start=boundary(d,r.start_time,s.timezone),end=boundary(d,r.end_time,s.timezone,true);
    if(start<new Date(v.to)&&end>new Date(v.from))hours.push({resourceId:r.resource_id,startsAt:start.toISOString(),endsAt:end.toISOString()});
   }
  }
  await c.query("COMMIT");return {timezone:s.timezone,appointments:appointments.slice(0,2000),blocks:blocks.slice(0,2000),hours,truncated:appointments.length>2000||blocks.length>2000};
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
export async function updateAppointment(pool:Pool,actor:Actor,id:string,input:unknown,expected:number){
 admin(actor);uuid.parse(id);const v=z.strictObject({adminNotes:z.string().max(4000).optional(),status:z.enum(["completed","no_show"]).optional()}).refine(v=>Object.keys(v).length>0).parse(input);
 return transaction(pool,async c=>{
  const a=await repo.appointment(c,id);if(!a)fail("NOT_FOUND",404);match(a.version,expected);const now=await repo.clock(c);
  if(v.status&&(a.status!=="confirmed"||a.starts_at>now))fail("APPOINTMENT_STATE_CONFLICT");
  await c.query("UPDATE appointments SET admin_notes=COALESCE($2,admin_notes),status=COALESCE($3,status),version=version+1,updated_at=clock_timestamp() WHERE id=$1",[id,v.adminNotes??null,v.status??null]);
  if(v.status)await repo.event(c,id,v.status,actor.id);
  await repo.audit(c,actor.id,"appointment.updated",id);return {id,version:a.version+1};
 });
}
