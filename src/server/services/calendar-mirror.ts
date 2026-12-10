import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { fail } from "./errors";

export const calendarId=z.string().trim().max(254).regex(/^[A-Za-z0-9@._+-]*$/);
export const calendarPayload=z.strictObject({
 appointmentId:z.uuid(),version:z.number().int().positive(),calendarId:calendarId.min(1),
 googleEventId:z.string().regex(/^a[0-9a-f]{32}$/),operation:z.enum(["upsert","delete"]),
 // PostgreSQL limits Unicode codepoints to 255; JS can use two UTF-16 units each.
 patientName:z.string().min(1).max(510).regex(/^[^\x00-\x1f\x7f]+$/),
 startsAt:z.iso.datetime(),endsAt:z.iso.datetime(),
}).refine(v=>Date.parse(v.endsAt)>Date.parse(v.startsAt))
 .refine(v=>v.googleEventId==="a"+v.appointmentId.replaceAll("-",""));
type CalendarNotification={id:string;appointment_id:string|null;recipient:string;payload:unknown};
export async function calendarEligibility(c:PoolClient,n:CalendarNotification){
 const p=calendarPayload.parse(n.payload);
 const s=z.object({calendar_mirror_enabled:z.boolean(),google_calendar_id:z.string()})
  .parse((await c.query("SELECT calendar_mirror_enabled,google_calendar_id FROM app_settings WHERE id=1")).rows[0]);
 if(!s.calendar_mirror_enabled || s.google_calendar_id!==p.calendarId || n.recipient!==p.calendarId)return "calendar_configuration_changed";
 if(p.appointmentId!==n.appointment_id)return "calendar_appointment_mismatch";
 const a=z.object({starts_at:z.date(),ends_at:z.date(),status:z.string(),mirror_name:z.string()})
  .parse((await c.query(`SELECT starts_at,ends_at,status,
   coalesce(nullif(left(btrim(regexp_replace(patient_name,'[[:cntrl:][:space:]]+',' ','g')),255),''),'Paciente') AS mirror_name
   FROM appointments WHERE id=$1`,[p.appointmentId])).rows[0]);
 // Non-scheduling edits (e.g. request-change) also increment appointments.version:
 // compare the mirrored properties, not that unrelated optimistic-lock version.
 if((a.status==="cancelled")!==(p.operation==="delete") ||
  +a.starts_at!==Date.parse(p.startsAt) || +a.ends_at!==Date.parse(p.endsAt) ||
  a.mirror_name!==p.patientName)return "calendar_superseded";
 if((await c.query(`SELECT 1 FROM notifications WHERE channel='calendar' AND appointment_id=$1
  AND id<>$2 AND status IN ('sending','unknown') LIMIT 1`,[p.appointmentId,n.id])).rowCount)
  fail("CALENDAR_PREVIOUS_UNRESOLVED",409);
 return null;
}
export async function saveCalendarResult(c:PoolClient,n:CalendarNotification,externalId:string|undefined){
 const p=calendarPayload.parse(n.payload);
 if(externalId!==p.googleEventId)fail("CALENDAR_EVENT_ID_MISMATCH",422);
 await c.query(`INSERT INTO appointment_calendar_events(appointment_id,calendar_id,google_event_id,last_version,deleted_at)
  VALUES($1,$2,$3,$4,CASE WHEN $5 THEN clock_timestamp() ELSE NULL END)
  ON CONFLICT(appointment_id,calendar_id) DO UPDATE SET google_event_id=EXCLUDED.google_event_id,
  last_version=EXCLUDED.last_version,deleted_at=EXCLUDED.deleted_at,updated_at=clock_timestamp()
  WHERE appointment_calendar_events.last_version<=EXCLUDED.last_version`,
  [p.appointmentId,p.calendarId,externalId,p.version,p.operation==="delete"]);
}
