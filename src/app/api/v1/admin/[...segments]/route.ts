import { db } from "@/server/db";
import { env } from "@/server/env";
import * as api from "@/server/services/api";
import * as admin from "@/server/services/administration";
import { blockTime,cancel,reschedule,adminBook } from "@/server/services/scheduling";
import { wakeDispatcher } from "@/server/services/notification-wakeup";
import { fail } from "@/server/services/errors";

type Context={params:Promise<{segments:string[]}>};
async function route(req:Request,ctx:Context){
 return api.handle(async()=>{
  const actor=await api.identity("admin");if(actor instanceof Response)return actor;
  if(req.method!=="GET")api.origin(req);
  if(!await api.quota(req,"admin:"+req.method,req.method==="GET"?240:60,actor.id))return api.limited();
  const {segments:s}=await ctx.params,method=req.method,q=Object.fromEntries(new URL(req.url).searchParams),pool=db(),secret=env().AUTH_SECRET;
  const path=s.join("/"),input=method==="GET"||method==="DELETE"?undefined:await api.body(req);
  const etag=(v:{version?:number},status=200)=>{const r=api.json(v,status);if(v.version)r.headers.set("ETag",`"${v.version}"`);return r;};
  const ver=()=>admin.version(req.headers.get("If-Match"));
  if(path==="agenda"&&method==="GET")return api.json(await admin.agenda(pool,actor,q));
  if(path==="working-hours"&&(method==="GET"||method==="PUT")){
   const out=method==="GET"?await admin.workingHours(pool,actor):await admin.saveWorkingHours(pool,actor,input,req.headers.get("If-Match"));
   const response=api.json(out);response.headers.set("ETag",`"${out.version}"`);return response;
  }
  if(path==="resources"){
   if(method==="GET")return api.json(await admin.resources(pool,actor));
   if(method==="POST")return etag(await admin.saveResource(pool,actor,input),201);
  }
  if(s[0]==="resources"&&s.length===2){
   if(method==="PUT")return etag(await admin.saveResource(pool,actor,input,s[1],ver()));
   if(method==="DELETE"){await admin.removeResource(pool,actor,s[1],ver());return new Response(null,{status:204});}
  }
  if(path==="availability"){
   if(method==="GET"){const v=await admin.availability(pool,actor,q.resourceId);const r=api.json(v);r.headers.set("ETag",`"${v.resource.version}"`);return r;}
   if(method==="PUT")return etag(await admin.saveRules(pool,actor,input,ver()));
  }
  if(path==="time-off"){
   if(method==="GET")return api.json(await admin.timeOff(pool,actor,q));
   if(method==="POST")return api.json(await blockTime(pool,actor,input,api.key(req)),201);
  }
  if(s[0]==="time-off"&&s.length===2&&method==="DELETE"){await admin.removeTimeOff(pool,actor,s[1]);return new Response(null,{status:204});}
  if(path==="patients"){
   if(method==="GET")return api.json(await admin.patients(pool,actor,q,secret));
   if(method==="POST")return api.json(await admin.savePatient(pool,actor,input),201);
  }
  if(s[0]==="patients"&&s.length===2){
   if(method==="GET"){const out=await admin.patientDetail(pool,actor,Number(s[1]),q,secret);const r=api.json(out);r.headers.set("ETag",`"${out.profile.version}"`);return r;}
   if(method==="PUT")return api.json(await admin.savePatient(pool,actor,input,Number(s[1]),ver()));
   if(method==="DELETE"){await admin.removePatient(pool,actor,Number(s[1]),ver());return new Response(null,{status:204});}
  }
  if(path==="settings"){
   if(method==="GET")return etag(await admin.getSettings(pool,actor));
   if(method==="PUT")return etag(await admin.saveSettings(pool,actor,input,ver()));
  }
  if(path==="appointments"){
   if(method==="GET")return api.json(await admin.appointments(pool,actor,q,secret));
   if(method==="POST"){const out=await adminBook(pool,actor,input,api.key(req));wakeDispatcher();return api.json(out,201);}
  }
  if(s[0]==="appointments"&&s.length===2&&method==="PATCH")return etag(await admin.updateAppointment(pool,actor,s[1],input,ver()));
  if(s[0]==="appointments"&&s.length===3&&method==="POST"){
   if(s[2]==="cancel"){const out=await cancel(pool,actor,s[1],input,api.key(req));wakeDispatcher();return api.json(out);}
   if(s[2]==="reschedule"){const out=await reschedule(pool,actor,s[1],input,api.key(req));wakeDispatcher();return api.json(out,201);}
  }
  return fail("NOT_FOUND",404);
 });
}
export const GET=route,POST=route,PUT=route,PATCH=route,DELETE=route;
