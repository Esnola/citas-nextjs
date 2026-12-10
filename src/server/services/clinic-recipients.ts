import "server-only";
import { env } from "../env";

type ClinicSettings={clinic_phone:string|null;email_enabled:boolean;whatsapp_enabled:boolean};
export function clinicRecipients(s:ClinicSettings,enabledOnly=true){
 const recipients:{channel:"email"|"whatsapp";recipient:string}[]=[];
 if(s.clinic_phone&&(!enabledOnly||s.whatsapp_enabled))recipients.push({channel:"whatsapp",recipient:s.clinic_phone});
 const email=env().CLINIC_NOTICE_EMAIL;
 if(email&&(!enabledOnly||s.email_enabled))recipients.push({channel:"email",recipient:email});
 return recipients;
}
export function isCurrentClinicRecipient(s:ClinicSettings,channel:"email"|"whatsapp",recipient:string){
 return clinicRecipients(s,false).some(r=>r.channel===channel&&r.recipient===recipient);
}
