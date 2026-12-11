import "server-only";
import { createHmac } from "node:crypto";
import { z,ZodError } from "zod";
import { db } from "../db";
import { env } from "../env";
import { apiIdentity } from "../identity/guards";
import { errorResponse } from "../http";
import { BusinessError,fail } from "./errors";
import type { Actor } from "./scheduling";
export function json(v:unknown,status=200){return Response.json(v,{status,headers:{"Cache-Control":"private, no-store"}});}
const messages:Record<string,string>={
 RESCHEDULE_LINK_INVALID:"Este enlace no es válido, ha caducado o la cita ya ha cambiado. Contacta con la clínica.",
 SLOT_UNCHANGED:"Elige un horario diferente al de tu cita actual.",
 WORKING_HOURS_BREAK_REQUIRED:"La tarde debe empezar al menos 1 hora después del cierre de mañana.",
 WORKING_HOURS_CONFLICT:"El horario ha cambiado. Recárgalo antes de guardar.",
 WORKING_HOURS_NOT_CONFIGURED:"No hay una agenda configurada. Contacta con administración técnica.",
 EMAIL_ALREADY_IN_USE:"Este correo ya pertenece a otra cuenta. Usa un correo diferente.",
 WAWP_NOT_CONFIGURED:"WhatsApp cerrado: configura WAWP_INSTANCE_ID, WAWP_ACCESS_TOKEN y WAWP_WEBHOOK_SECRET (mínimo 48 caracteres) en el servidor.",
 WAWP_WEBHOOK_NOT_CONFIGURED:"El webhook Wawp no tiene un secreto de servidor válido.",
 N8N_WHATSAPP_DISPATCH_DISABLED:"n8n ya no tiene permiso para enviar WhatsApp; usa el transporte directo.",
 PRECONDITION_FAILED:"La plantilla ha cambiado. Vuelve a cargarla antes de guardar.",
 MESSAGE_TEMPLATES_GATE_CLOSED:"El envío de plantillas sigue cerrado.",
 TEMPLATE_ASSIGNED:"La plantilla está asignada a un evento. Asigna otra antes de eliminarla.",
 TEMPLATE_NOT_CONFIGURED:"No hay una plantilla válida configurada para este canal y evento.",
 CONVERSATION_REPLIES_GATE_CLOSED:"Las respuestas desde la aplicación siguen cerradas.",
 WHATSAPP_SYNC_GATE_CLOSED:"La sincronización con Wawp sigue cerrada.",
 WHATSAPP_24H_WINDOW_CLOSED:"No hay un mensaje entrante dentro de las últimas 24 horas.",
 WHATSAPP_CONSENT_REQUIRED:"Falta un consentimiento vigente o el teléfono ya no coincide.",
 CONVERSATION_PATIENT_NOT_LINKED:"El teléfono no identifica de forma inequívoca a un paciente activo.",
 IDEMPOTENCY_CONFLICT:"La solicitud ya existe con otro contenido. Vuelve a cargar.",
 SLOT_TAKEN:"Ese horario acaba de ocuparse. Elige otro.",SLOT_UNAVAILABLE:"El horario ya no está disponible.",
 BOOKING_CLOSED:"Las reservas aún no están habilitadas.",NO_USABLE_CHANNEL:"Revisa tus preferencias de avisos.",
 PROFILE_INCOMPLETE:"Completa tu nombre y teléfono antes de confirmar.",CANCELLATION_WINDOW_PASSED:"El plazo de cambio ha terminado. Contacta con la clínica.",
 APPOINTMENT_STATE_CONFLICT:"La cita ya ha cambiado. Actualiza la página.",NOT_FOUND:"Cita no encontrada.",
};
export async function handle(fn:()=>Promise<Response>){
 try{return await fn();}catch(e){
  if(e instanceof ZodError||e instanceof SyntaxError)return errorResponse("VALIDATION_ERROR","Revisa los datos enviados.",422);
  if(e instanceof BusinessError)return errorResponse(e.code,messages[e.code]??"No se puede completar la operación.",e.status);
  // Never log input, SQL error detail or clinical data.
  console.error(JSON.stringify({event:"api_unavailable",code:"SERVICE_UNAVAILABLE"}));
  return errorResponse("SERVICE_UNAVAILABLE","Servicio temporalmente no disponible.",503);
 }
}
export async function body(req:Request){
 if(!req.headers.get("content-type")?.startsWith("application/json"))fail("VALIDATION_ERROR",422);
 const reader=req.body?.getReader();if(!reader)return {};
 let total=0;const parts:Uint8Array[]=[];
 for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>8192){await reader.cancel();fail("PAYLOAD_TOO_LARGE",413);}parts.push(value);}
 return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
export function origin(req:Request){if(req.headers.get("origin")!==new URL(env().AUTH_URL).origin)fail("FORBIDDEN",403);}
export async function identity(role?:"admin"):Promise<Actor|Response>{
 const r=await apiIdentity(role);if(r.error)return r.error;
 return {id:Number(r.identity!.id),role:r.identity!.role};
}
export function key(req:Request){const v=req.headers.get("Idempotency-Key")??undefined;if(v)z.string().min(16).max(128).regex(/^[\x21-\x7e]+$/).parse(v);return v;}
export async function quota(req:Request,scope:string,limit:number,actor?:number){
 const e=env(),ip=e.TRUST_PROXY?(req.headers.get("x-real-ip")??"unknown"):"untrusted-proxy";
 // Atomic shared DB windows; all relevant quotas charged together.
 const keys=[`${scope}:ip:${ip}`,...(actor?[`${scope}:actor:${actor}`]:[])].map(x=>createHmac("sha256",e.AUTH_SECRET).update(x).digest("hex")).sort();
 const c=await db().connect();try{
  await c.query("BEGIN");
  for(const key of keys){
   const count=z.object({count:z.number()}).parse((await c.query(`INSERT INTO api_rate_limits(key,window_start,count) VALUES($1,clock_timestamp(),1)
   ON CONFLICT(key) DO UPDATE SET count=CASE WHEN api_rate_limits.window_start<=clock_timestamp()-interval '1 minute' THEN 1 ELSE api_rate_limits.count+1 END,
   window_start=CASE WHEN api_rate_limits.window_start<=clock_timestamp()-interval '1 minute' THEN clock_timestamp() ELSE api_rate_limits.window_start END RETURNING count`,[key])).rows[0]).count;
   if(count>limit){await c.query("COMMIT");return false;}
  }
  await c.query("COMMIT");return true;
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
export function limited(){return errorResponse("RATE_LIMITED","Espera un minuto e inténtalo de nuevo.",429,{"Retry-After":"60"});}
