import { addMilliseconds } from "date-fns";
import { z } from "zod";
export const correlation=z.strictObject({eventId:z.string().regex(/^[a-zA-Z0-9:_-]{16,128}$/),attemptId:z.uuid(),attemptNo:z.number().int().positive(),lockToken:z.uuid()});
export const resultInput=correlation.extend({
 outcome:z.enum(["accepted","rejected","skipped","unknown"]),provider:z.enum(["wawp","smtp","google_calendar"]),
 externalMessageId:z.string().min(1).max(256).regex(/^[\x21-\x7e]+$/).optional(),
 errorCode:z.string().max(80).regex(/^[a-z0-9_]+$/).optional(),retryable:z.boolean().optional(),
 retryAfterSeconds:z.number().int().min(0).max(21600).optional(),noEffect:z.boolean().optional(),
 templateVersion:z.string().max(40).regex(/^[a-zA-Z0-9._-]+$/).optional(),
});
export type ResultInput=z.infer<typeof resultInput>;
// Only explicit, pre-effect refusals may be retried. HTTP codes alone prove nothing.
const safeTransient=new Set(["rate_limited_before_send","service_unavailable_before_send"]);
const skipped=new Set(["invalid_chat_id","blocked_number","unsubscribed_number"]);
const terminal=new Set(["invalid_access_token","invalid_recipient","configuration_error","smtp_auth_rejected"]);
export function classify(v:ResultInput){
 if(v.outcome==="accepted")return {state:"accepted",retry:false,code:null} as const;
 if(v.outcome==="skipped"&&skipped.has(v.errorCode??""))return {state:"skipped",retry:false,code:v.errorCode!} as const;
 if(v.outcome==="rejected"&&v.noEffect===true){
  if(skipped.has(v.errorCode??""))return {state:"skipped",retry:false,code:v.errorCode!} as const;
  if(terminal.has(v.errorCode??""))return {state:"failed",retry:false,code:v.errorCode!} as const;
  if(safeTransient.has(v.errorCode??""))return {state:"failed",retry:true,code:v.errorCode!} as const;
 }
 return {state:"unknown",retry:false,code:"ambiguous_provider_result"} as const;
}
export function backoff(attempt:number,now:Date,retryAfter=0,random=Math.random){
 const minutes=[1,5,15,60][Math.min(Math.max(attempt-1,0),3)];
 return addMilliseconds(now,Math.max(minutes*60_000*(1+Math.min(1,Math.max(0,random()))*.1),retryAfter*1000));
}
export const variablesSchema=z.strictObject({
 appointmentId:z.uuid().optional(),patientName:z.string().max(255).optional(),
 clinicName:z.string().max(100),clinicAddress:z.string().max(500),dateLabel:z.string().max(100).optional(),
 timeLabel:z.string().max(20).optional(),timezone:z.string().max(100),manageUrl:z.url().max(500),
 eventKind:z.enum(["confirmation","reminder","cancellation","reschedule","clinic_notice","daily_digest","system_alert","conversation_reply"]),
 eventAction:z.enum(["created","cancelled","rescheduled","change_requested"]).optional(),
 count:z.number().int().min(0).optional(),
});
