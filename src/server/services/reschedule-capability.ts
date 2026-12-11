import { createHmac,timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { fail } from "./errors";

const claims=z.strictObject({id:z.uuid(),version:z.number().int().positive(),expires:z.number().int().positive()});
type Claims=z.infer<typeof claims>;
function sign(payload:string,secret:string){
 return createHmac("sha256",secret).update("appointment-reschedule:v1:"+payload).digest("base64url");
}
// v2: UUID (16 bytes), version (uint32 BE), expiry (uint32 BE), HMAC tag (16).
// A separate domain prevents reusing signatures from legacy links or other purposes.
const compactPayloadBytes=24,compactTagBytes=16;
function compactSign(payload:Buffer,secret:string){
 return createHmac("sha256",secret).update("appointment-reschedule:v2:").update(payload).digest().subarray(0,compactTagBytes);
}
/** No identity/contact/clinical data. Expiry is the clinic's change deadline. */
export function issueRescheduleCapability(value:Claims,secret:string){
 const parsed=claims.parse(value);
 // Preserve issuance for valid legacy claims outside the compact uint32 range.
 if(parsed.version>0xffffffff||parsed.expires>0xffffffff){
  const payload=Buffer.from(JSON.stringify(parsed)).toString("base64url");
  return payload+"."+sign(payload,secret);
 }
 const payload=Buffer.alloc(compactPayloadBytes);
 Buffer.from(parsed.id.replaceAll("-",""),"hex").copy(payload,0);
 payload.writeUInt32BE(parsed.version,16);
 payload.writeUInt32BE(parsed.expires,20);
 return Buffer.concat([payload,compactSign(payload,secret)]).toString("base64url");
}
export function readRescheduleCapability(token:unknown,secret:string):Claims{
 if(typeof token!=="string"||token.length>400)fail("RESCHEDULE_LINK_INVALID",403);
 if(!token.includes(".")){
  // Exact length/alphabet plus roundtrip reject padding and noncanonical pad bits.
  if(!/^[A-Za-z0-9_-]{54}$/.test(token))fail("RESCHEDULE_LINK_INVALID",403);
  const bytes=Buffer.from(token,"base64url");
  if(bytes.length!==compactPayloadBytes+compactTagBytes||bytes.toString("base64url")!==token)fail("RESCHEDULE_LINK_INVALID",403);
  const payload=bytes.subarray(0,compactPayloadBytes),signature=bytes.subarray(compactPayloadBytes);
  if(!timingSafeEqual(signature,compactSign(payload,secret)))fail("RESCHEDULE_LINK_INVALID",403);
  const hex=payload.subarray(0,16).toString("hex");
  const id=`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  try{return claims.parse({id,version:payload.readUInt32BE(16),expires:payload.readUInt32BE(20)});}
  catch{return fail("RESCHEDULE_LINK_INVALID",403);}
 }
 // Previously sent JSON + full HMAC links remain readable without reissuing.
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
