import { createHmac,timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { fail } from "./errors";

const claims=z.strictObject({id:z.uuid(),version:z.number().int().positive(),expires:z.number().int().positive()});
type Claims=z.infer<typeof claims>;
function sign(payload:string,secret:string){
 return createHmac("sha256",secret).update("appointment-reschedule:v1:"+payload).digest("base64url");
}
/** No identity/contact/clinical data. Expiry is the clinic's change deadline. */
export function issueRescheduleCapability(value:Claims,secret:string){
 const payload=Buffer.from(JSON.stringify(claims.parse(value))).toString("base64url");
 return payload+"."+sign(payload,secret);
}
export function readRescheduleCapability(token:unknown,secret:string):Claims{
 if(typeof token!=="string"||token.length>400)fail("RESCHEDULE_LINK_INVALID",403);
 const parts=token.split(".");
 if(parts.length!==2||!/^[A-Za-z0-9_-]+$/.test(parts[0])||!/^[A-Za-z0-9_-]{43}$/.test(parts[1]))fail("RESCHEDULE_LINK_INVALID",403);
 const [payload,signature]=parts,expected=sign(payload,secret);
 if(!timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))fail("RESCHEDULE_LINK_INVALID",403);
 try{return claims.parse(JSON.parse(Buffer.from(payload,"base64url").toString("utf8")));}
 catch{return fail("RESCHEDULE_LINK_INVALID",403);}
}
export function assertRescheduleCapability(value:Claims,appointment:{id:string;version:number;status:string;starts_at:Date},now:Date){
 if(value.id!==appointment.id||value.version!==appointment.version||appointment.status!=="confirmed"||
    now.getTime()>=value.expires*1000||now>=appointment.starts_at)fail("RESCHEDULE_LINK_INVALID",403);
}
