import { createHash,createHmac,timingSafeEqual } from "node:crypto";
import { fail } from "../services/errors";
export const bodyHash=(body:Uint8Array|string)=>createHash("sha256").update(body).digest("hex");
export function canonical(method:string,path:string,timestamp:string,eventId:string,raw:Uint8Array|string){
 if(!path.startsWith("/")||path.includes("?")||path.includes("#")||path.includes("\n"))fail("INVALID_SIGNATURE",401);
 return ["v1",timestamp,eventId,method.toUpperCase(),path,bodyHash(raw)].join("\n");
}
export function sign(secret:string,method:string,path:string,eventId:string,raw:Uint8Array|string,now=Date.now(),keyId="primary"){
 const timestamp=String(Math.floor(now/1000));
 return {"x-citas-key-id":keyId,"x-citas-timestamp":timestamp,"x-citas-event-id":eventId,
 "x-citas-signature":"sha256="+createHmac("sha256",secret).update(canonical(method,path,timestamp,eventId,raw)).digest("hex")};
}
export function verify(secret:string,method:string,path:string,headers:Headers,raw:Uint8Array,now=Date.now(),previousSecret=""){
 const timestamp=headers.get("x-citas-timestamp")??"",eventId=headers.get("x-citas-event-id")??"";
 const key=headers.get("x-citas-key-id"),selected=key==="primary"?secret:key==="previous"?previousSecret:"";
 if(!selected||!/^\d{10}$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>300||
 !/^[a-zA-Z0-9:_-]{16,128}$/.test(eventId))fail("INVALID_SIGNATURE",401);
 const expected=sign(selected,method,path,eventId,raw,Number(timestamp)*1000)["x-citas-signature"];
 const actual=headers.get("x-citas-signature")??"";
 if(!/^sha256=[a-f0-9]{64}$/.test(actual)||!timingSafeEqual(Buffer.from(expected),Buffer.from(actual)))fail("INVALID_SIGNATURE",401);
 return {eventId,hash:bodyHash(raw)};
}
