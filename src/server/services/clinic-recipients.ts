import "server-only";
import { env } from "../env";
import { wawpOwnPhone } from "../integrations/wawp";

type ClinicSettings={email_enabled:boolean;whatsapp_enabled:boolean};
export async function clinicRecipients(s:ClinicSettings,enabledOnly=true){
 const recipients:{channel:"email"|"whatsapp";recipient:string}[]=[];
 const e=env();
 if(!enabledOnly||s.whatsapp_enabled){
  const phone=await wawpOwnPhone({instanceId:e.WAWP_INSTANCE_ID,accessToken:e.WAWP_ACCESS_TOKEN})||e.CLINIC_NOTICE_WHATSAPP;
  if(phone)recipients.push({channel:"whatsapp",recipient:phone});
 }
 const email=e.CLINIC_NOTICE_EMAIL;
 if(email&&(!enabledOnly||s.email_enabled))recipients.push({channel:"email",recipient:email});
 return recipients;
}
export async function isCurrentClinicRecipient(s:ClinicSettings,channel:"email"|"whatsapp",recipient:string){
 if(channel==="email")return !!env().CLINIC_NOTICE_EMAIL&&env().CLINIC_NOTICE_EMAIL===recipient;
 return (await clinicRecipients({...s,email_enabled:false},false)).some(r=>r.channel===channel&&r.recipient===recipient);
}
