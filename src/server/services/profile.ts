import "server-only";
import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import type { Pool } from "pg";
import { timezone } from "./time";
import { transaction,type Actor } from "./scheduling";
import { profile as readProfile } from "../repositories/scheduling";
import { fail } from "./errors";
export const profileInput=z.strictObject({
 name:z.string().trim().min(2).max(255).optional(),
 phoneE164:z.string().max(30).transform((v,ctx)=>{const p=parsePhoneNumberFromString(v);if(!p?.isValid()){ctx.addIssue({code:"custom",message:"Teléfono internacional inválido."});return z.NEVER;}return p.number;}).optional(),
 timezone:timezone.optional(),
 notificationPreferences:z.array(z.strictObject({channel:z.enum(["email","whatsapp"]),enabled:z.boolean()})).max(2).refine(v=>new Set(v.map(x=>x.channel)).size===v.length).optional(),
 privacyAcknowledgement:z.literal("booking-v1").optional(),
});
export async function getProfile(pool:Pool,actor:Actor){
 const c=await pool.connect();try{
  const p=await readProfile(c,actor.id);
  const prefs=z.array(z.object({channel:z.enum(["email","whatsapp"]),enabled:z.boolean(),opted_out_at:z.date().nullable()})).parse((await c.query("SELECT channel,enabled,opted_out_at FROM patient_contact_preferences WHERE user_id=$1",[actor.id])).rows);
  return {name:p.name,email:p.email,emailVerified:p.emailVerified!==null,phoneE164:p.phone_e164,timezone:p.timezone,notificationPreferences:prefs.map(x=>({channel:x.channel,enabled:x.enabled,optedOut:x.opted_out_at!==null}))};
 }finally{c.release();}
}
export async function updateProfile(pool:Pool,actor:Actor,input:unknown){
 const v=profileInput.parse(input);
 await transaction(pool,async c=>{
  await c.query("UPDATE users SET name=COALESCE($2,name),phone_e164=COALESCE($3,phone_e164),timezone=COALESCE($4,timezone) WHERE id=$1",[actor.id,v.name??null,v.phoneE164??null,v.timezone??null]);
  for(const pref of v.notificationPreferences??[]){
   const previous=z.object({opted_out_at:z.date().nullable()}).optional().parse((await c.query("SELECT opted_out_at FROM patient_contact_preferences WHERE user_id=$1 AND channel=$2 FOR UPDATE",[actor.id,pref.channel])).rows[0]);
   if(pref.enabled&&previous?.opted_out_at)fail("CHANNEL_OPTED_OUT",422);
   if(pref.enabled&&!v.privacyAcknowledgement)fail("PRIVACY_ACKNOWLEDGEMENT_REQUIRED",422);
   const consent=z.object({id:z.uuid()}).parse((await c.query("INSERT INTO consent_records(user_id,purpose,channel,policy_version,action,source) VALUES($1,'appointment_notifications',$2,'booking-v1',$3,'profile') RETURNING id",[actor.id,pref.channel,pref.enabled?"grant":"withdraw"])).rows[0]);
   await c.query(`INSERT INTO patient_contact_preferences(user_id,channel,enabled,consent_record_id) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,channel) DO UPDATE SET enabled=EXCLUDED.enabled,consent_record_id=EXCLUDED.consent_record_id,updated_at=clock_timestamp()`,[actor.id,pref.channel,pref.enabled,consent.id]);
   if(!pref.enabled) await c.query("UPDATE notifications SET status='skipped',terminal_at=clock_timestamp(),terminal_reason='patient_preference' WHERE patient_id=$1 AND channel=$2 AND status IN ('pending','failed')",[actor.id,pref.channel]);
  }
 });
 return getProfile(pool,actor);
}
