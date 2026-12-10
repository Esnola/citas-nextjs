import type { PoolClient } from "pg";
import { z } from "zod";
export const settingsSchema=z.object({
 id:z.number(),timezone:z.string(),appointment_duration_minutes:z.number(),min_notice_minutes:z.number(),
 max_horizon_days:z.number(),cancellation_window_hours:z.number(),reminder_offsets_minutes:z.array(z.number()),
 email_enabled:z.boolean(),whatsapp_enabled:z.boolean(),booking_enabled:z.boolean(),version:z.number(),
 clinic_name:z.string(),clinic_address:z.string(),clinic_phone:z.string().nullable(),
 calendar_mirror_enabled:z.boolean(),google_calendar_id:z.string(),
});
export type Settings=z.infer<typeof settingsSchema>;
export const appointmentSchema=z.object({
 id:z.uuid(),patient_id:z.number(),resource_id:z.uuid(),starts_at:z.date(),ends_at:z.date(),duration_minutes:z.number(),
 status:z.enum(["confirmed","cancelled","completed","no_show"]),patient_timezone:z.string(),
 patient_notes:z.string().nullable(),is_first_visit:z.boolean().nullable(),insurance_provider:z.string().nullable(),
 booking_channels:z.array(z.enum(["email","whatsapp"])),patient_name:z.string(),email_snapshot:z.string(),phone_snapshot:z.string(),
 version:z.number(),created_at:z.date(),rescheduled_from:z.uuid().nullable(),
});
export type Appointment=z.infer<typeof appointmentSchema>;
export const profileSchema=z.object({id:z.number(),name:z.string().nullable(),email:z.email(),emailVerified:z.date().nullable(),phone_e164:z.string().nullable(),timezone:z.string()});
export async function settings(c:PoolClient){return settingsSchema.parse((await c.query("SELECT * FROM app_settings WHERE id=1")).rows[0]);}
export async function clock(c:PoolClient){return z.date().parse((await c.query("SELECT clock_timestamp() AS now")).rows[0].now);}
export async function appointment(c:PoolClient,id:string){const r=await c.query("SELECT * FROM appointments WHERE id=$1 FOR UPDATE",[id]);return r.rows[0]?appointmentSchema.parse(r.rows[0]):null;}
export async function profile(c:PoolClient,id:number){return profileSchema.parse((await c.query('SELECT id,name,email,"emailVerified",phone_e164,timezone FROM users WHERE id=$1',[id])).rows[0]);}
export async function rules(c:PoolClient){
 return z.array(z.object({resource_id:z.uuid(),weekday:z.number(),start_time:z.string(),end_time:z.string()})).parse((await c.query("SELECT a.resource_id,a.weekday,a.start_time::text,a.end_time::text FROM availability_rules a JOIN resources r ON r.id=a.resource_id WHERE a.active AND r.active")).rows);
}
export async function occupied(c:PoolClient,from:Date,to:Date){
 return z.array(z.object({resource_id:z.uuid(),starts_at:z.date(),ends_at:z.date()})).parse((await c.query(`SELECT resource_id,starts_at,ends_at FROM appointments WHERE status='confirmed' AND starts_at<$2 AND ends_at>$1 UNION ALL SELECT resource_id,starts_at,ends_at FROM time_off WHERE starts_at<$2 AND ends_at>$1`,[from,to])).rows);
}
export async function event(c:PoolClient,id:string,type:string,actor:number,metadata:Record<string,unknown>={}){
 const row=z.object({id:z.string()}).parse((await c.query("INSERT INTO appointment_events(appointment_id,type,actor_id,metadata) VALUES($1,$2,$3,$4) RETURNING id",[id,type,actor,metadata])).rows[0]);return row.id;
}
export async function audit(c:PoolClient,actor:number,action:string,id:string,entity="appointment"){
 await c.query("INSERT INTO audit_events(actor_id,action,entity,entity_id) VALUES($1,$2,$4,$3)",[actor,action,id,entity]);
}
