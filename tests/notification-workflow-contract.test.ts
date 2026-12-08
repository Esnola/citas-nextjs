import { readFileSync } from "node:fs";
import * as crypto from "node:crypto";
import { expect,it } from "vitest";
import { resultInput,variablesSchema } from "../src/server/services/notification-policy";
import { sign,verify } from "../src/server/integrations/hmac";
type RequestBody={path:string;raw:string;headers:Record<string,string>};
type WorkflowProtocol={
 dispatch:(body:unknown,now?:number)=>Record<string,unknown>;
 result:(dispatch:unknown,provider:string,response:unknown,secret:string,now?:number)=>RequestBody;
 authorize:(dispatch:unknown,secret:string,now?:number)=>RequestBody;
 verify:(raw:Buffer,headers:Record<string,string>,path:string,secret:string,now?:number)=>unknown;
};
const source=readFileSync("automation/n8n/protocol.js.txt","utf8");
const protocol=new Function("crypto",source+"\nreturn protocol(crypto);")(crypto) as WorkflowProtocol;
it("actual exported n8n signing and DTOs are accepted by the actual Next.js schemas",()=>{
 const now=Date.now(),secret="s".repeat(32),id=crypto.randomUUID(),attemptId=crypto.randomUUID();
 const variables=variablesSchema.parse({clinicName:"Clínica fixture",clinicAddress:"Dirección de prueba",timezone:"Europe/Madrid",manageUrl:"https://fixture.invalid/mis-citas/"+id,eventKind:"clinic_notice",eventAction:"cancelled",dateLabel:"lunes 15 de diciembre",timeLabel:"10:30",appointmentId:id,patientName:"Fixture"});
 const d=protocol.dispatch({eventId:crypto.randomUUID(),notificationId:id,attemptId,attemptNo:1,lockToken:crypto.randomUUID(),expiresAt:new Date(now+60000).toISOString(),dedupeKey:"fixture-key",channel:"email",recipient:"test@example.invalid",kind:"clinic_notice",template:"clinic_notice",variables},now);
 expect(d.message).toContain("cancelada");
 const auth=protocol.authorize(d,secret,now);
 expect(verify(secret,"POST",auth.path,new Headers(auth.headers),Buffer.from(auth.raw),now).eventId).toBe(attemptId+":authorize");
 for(const provider of ["wawp","smtp"]){
  for(const response of [{error:"timeout"},{statusCode:500},{accepted:["test@example.invalid"],rejected:[],messageId:"fixture-id"}]){
   const r=protocol.result(d,provider,response,secret,now);
   expect(()=>resultInput.parse(JSON.parse(r.raw))).not.toThrow();
   verify(secret,"POST",r.path,new Headers(r.headers),Buffer.from(r.raw),now);
  }
 }
 const eventId=crypto.randomUUID(),raw=JSON.stringify({eventId}),path="/webhook/citas-dispatch";
 expect(protocol.verify(Buffer.from(raw),sign(secret,"POST",path,eventId,raw,now),path,secret,now)).toEqual({eventId});
});
