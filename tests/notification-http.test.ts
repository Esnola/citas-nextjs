import { beforeAll,afterAll,beforeEach,describe,it,expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer,type Server } from "node:http";
import { spawn,type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { appendFileSync,mkdirSync } from "node:fs";
import type { Pool } from "pg";
import { openTestDatabases,readTestDatabaseConfig,testServerDatabaseEnvironment } from "./helpers/test-database";
import { migrate } from "../db/runner";
import { seed } from "../db/seeds";
import { sign,verify } from "../src/server/integrations/hmac";
const integration=readTestDatabaseConfig(process.env)?describe:describe.skip;
integration("Phase3 HTTP signed loop against local contract receiver, NOT real n8n/Wawp/SMTP",()=>{
 let app:Pool,migrator:Pool,cleanupAuthorized=false,server:ChildProcess,receiver:Server,receiverUrl:string,contactId:string;
 let providerEffects=0,lastPayload:Record<string,unknown>|null=null;
 const base="http://localhost:3110",webhookSecret=randomUUID(),callbackSecret=randomUUID(),cronSecret=randomUUID();
 async function signed(path:string,value:Record<string,unknown>,change?:{raw?:string;timestamp?:number;signature?:string}){
  const raw=change?.raw??JSON.stringify(value);
  const headers=sign(callbackSecret,"POST",path,String(value.eventId),raw,change?.timestamp??Date.now());
  if(change?.signature)headers["x-citas-signature"]=change.signature;
  return fetch(base+path,{method:"POST",headers:{"content-type":"application/json",...headers},body:raw});
 }
 async function executeDispatch(payload:Record<string,unknown>){
  const id=String(payload.notificationId),correlation={eventId:randomUUID(),attemptId:payload.attemptId,attemptNo:payload.attemptNo,lockToken:payload.lockToken};
  const permission=await signed(`/api/internal/notifications/${id}/authorize`,correlation);
  expect(permission.status).toBe(200);
  const decision=await permission.json();
  if(decision.decision==="send"){
   providerEffects++; // EXPLICIT local effect counter, not an external send.
   const value={...correlation,eventId:randomUUID(),outcome:"accepted",provider:"smtp",externalMessageId:"LOCAL-CONTRACT-FIXTURE"};
   expect((await signed(`/api/internal/notifications/${id}/result`,value)).status).toBe(200);
   // The inbox must not make an old captured packet valid. A later legitimate
   // retry signs the SAME event and bytes with a current timestamp.
   expect((await signed(`/api/internal/notifications/${id}/result`,value,{timestamp:Date.now()-301000})).status).toBe(401);
   expect((await signed(`/api/internal/notifications/${id}/result`,value)).status).toBe(200);
  }
 }
 beforeAll(async()=>{
  const databases=await openTestDatabases(process.env);app=databases.app;migrator=databases.migrator;cleanupAuthorized=true;
  await migrate(migrator,"db/migrations");await seed(migrator);mkdirSync("evidence",{recursive:true});
  receiver=createServer(async(req,res)=>{
   try{
    const parts:Buffer[]=[];for await(const chunk of req)parts.push(Buffer.from(chunk));
    const raw=Buffer.concat(parts),headers=new Headers();
    for(const [key,v] of Object.entries(req.headers))if(typeof v==="string")headers.set(key,v);
    verify(webhookSecret,"POST","/webhook/citas-dispatch",headers,raw);
    const payload=JSON.parse(raw.toString());lastPayload=payload;
    await executeDispatch(payload);await executeDispatch(payload); // duplicate delivery of same invocation
    res.writeHead(200);res.end('{"ok":true}');
   }catch{res.writeHead(500);res.end('{"error":"local_contract_failed"}');}
  });
  receiver.listen(0,"127.0.0.1");await once(receiver,"listening");
  const address=receiver.address();if(!address||typeof address==="string")throw new Error("Local receiver unavailable");
  receiverUrl=`http://127.0.0.1:${address.port}/webhook/citas-dispatch`;
  // Only child env contains ephemeral integration secrets, never a serializable config.
  server=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3110"],{
   env:{...process.env,...testServerDatabaseEnvironment(process.env),NODE_ENV:"development",AUTH_URL:base,
    AUTH_EMAIL_ENABLED:"false",NEXT_TEST_DIST_DIR:".next-notifications",NEXT_TELEMETRY_DISABLED:"1",
    NOTIFICATIONS_ENABLED:"true",N8N_DISPATCH_WEBHOOK_URL:receiverUrl,N8N_WEBHOOK_SECRET:webhookSecret,N8N_CALLBACK_SECRET:callbackSecret,
    RECIPIENT_HASH_SECRET:randomUUID(),CRON_SECRET:cronSecret},stdio:["ignore","pipe","pipe"],detached:true});
  server.stdout!.on("data",x=>appendFileSync("evidence/notification-server.log",x));
  server.stderr!.on("data",x=>appendFileSync("evidence/notification-server.log",x));
  await new Promise<void>((resolve,reject)=>{
   const timer=setTimeout(()=>reject(new Error("HTTP test server readiness timeout")),30000);
   server.stdout!.on("data",x=>{if(String(x).includes("Ready")){clearTimeout(timer);resolve();}});
   server.once("exit",()=>{clearTimeout(timer);reject(new Error("HTTP test server exited"));});
  });
 },60000);
 beforeEach(async()=>{
  providerEffects=0;lastPayload=null;
  await migrator.query("TRUNCATE notification_attempt_events,notification_attempts,integration_inbox,recipient_dispatch_state,dispatcher_runs,notifications,api_rate_limits RESTART IDENTITY CASCADE");
  await migrator.query("UPDATE app_settings SET email_enabled=true,whatsapp_enabled=false");
  contactId=(await migrator.query("UPDATE clinic_contacts SET active=true,normalized_value='local-http@example.invalid' WHERE channel='email' RETURNING id")).rows[0].id;
 });
 afterAll(async()=>{
  try{
   if(server?.exitCode===null){process.kill(-server.pid!,"SIGTERM");await once(server,"exit");}
   if(receiver){receiver.closeAllConnections();await new Promise<void>(resolve=>receiver.close(()=>resolve()));}
   if(cleanupAuthorized){
    await migrator.query("TRUNCATE notification_attempt_events,notification_attempts,integration_inbox,recipient_dispatch_state,dispatcher_runs,notifications,api_rate_limits RESTART IDENTITY CASCADE");
    await migrator.query("UPDATE app_settings SET email_enabled=false,whatsapp_enabled=false");await migrator.query("UPDATE clinic_contacts SET active=false,normalized_value=NULL");
   }
  }finally{await Promise.allSettled([app?.end(),migrator?.end()]);}
 });
 it("dispatch -> signed receiver -> one permit -> duplicate result; metrics distinguish acceptance from delivery",async()=>{
  const id=(await migrator.query(`INSERT INTO notifications(kind,channel,recipient,clinic_contact_id,template,payload,scheduled_for,dedupe_key)
   VALUES('system_alert','email','local-http@example.invalid',$1,'system_alert','{}',clock_timestamp(),$2) RETURNING id`,[contactId,randomUUID()])).rows[0].id;
  const r=await fetch(base+"/api/cron/dispatch",{method:"POST",headers:{authorization:"Bearer "+cronSecret}});
  expect(r.status).toBe(200);expect(await r.json()).toEqual({claimed:1});expect(providerEffects).toBe(1);
  expect((await app.query("SELECT status,attempts,claims_count,delivery_status FROM notifications WHERE id=$1",[id])).rows[0]).toEqual({status:"accepted",attempts:1,claims_count:1,delivery_status:"untracked"});
  expect(lastPayload).not.toBeNull();
  expect(JSON.stringify(lastPayload)).not.toMatch(/notes|insurance|cancelReason|SMTP_PASSWORD|PRIVATE_HEALTH/i);
  const health=await fetch(base+"/api/internal/health",{headers:{authorization:"Bearer "+cronSecret}});
  expect(health.status).toBe(200);expect((await health.json()).dispatcher.status).toBe("completed");
 },60000);
 it("bad/missing signatures, expired replay, wrong route, mismatched header ID and oversized bytes rejected without effects",async()=>{
  const path=`/api/internal/notifications/${randomUUID()}/result`,value={eventId:randomUUID(),attemptId:randomUUID(),attemptNo:1,lockToken:randomUUID(),provider:"smtp",outcome:"accepted"};
  expect((await fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(value)})).status).toBe(401);
  expect((await signed(path,value,{timestamp:Date.now()-301000})).status).toBe(401);
  expect((await signed(path,value,{signature:"sha256="+"0".repeat(64)})).status).toBe(401);
  const raw=JSON.stringify({...value,eventId:randomUUID()});
  const headers=sign(callbackSecret,"POST",path,value.eventId,raw);
  expect((await fetch(base+path,{method:"POST",headers:{"content-type":"application/json",...headers},body:raw})).status).toBe(422);
  expect((await signed(path,value,{raw:JSON.stringify({...value,x:"x".repeat(17000)})})).status).toBe(413);
  expect(providerEffects).toBe(0);expect((await app.query("SELECT * FROM integration_inbox")).rowCount).toBe(0);
  expect((await fetch(base+"/api/cron/dispatch")).status).toBe(405);
  expect((await fetch(base+"/api/cron/dispatch",{method:"POST"})).status).toBe(401);
  expect((await fetch(base+"/api/internal/health")).status).toBe(401);
 },30000);
 it("inbound and ACK stay closed even with legitimate n8n HMAC; digest only queues count not patient list",async()=>{
  for(const endpoint of ["inbound","events"]){
   const r=await signed("/api/internal/whatsapp/"+endpoint,{eventId:randomUUID(),event:"opt_out"});
   expect(r.status).toBe(503);expect((await r.json()).error.code).toBe("WAWP_ORIGIN_NOT_CONFIGURED");
  }
  const {formatInTimeZone}=await import("../src/server/services/notification-time");
  expect(formatInTimeZone(new Date(),"Europe/Madrid","time")).toMatch(/^\d{2}:\d{2}$/);
  const {format}=await import("date-fns"),{TZDate}=await import("@date-fns/tz");
  const day=format(new TZDate(new Date(),"Europe/Madrid"),"yyyy-MM-dd"),eventId=randomUUID();
  const value={eventId,clinicLocalDate:day},path="/api/internal/digest";
  const a=await signed(path,value);expect(a.status).toBe(202);expect(await a.json()).toEqual({queued:1});
  expect((await signed(path,value)).status).toBe(202);
  const rows=(await app.query("SELECT payload FROM notifications WHERE kind='daily_digest'")).rows;
  expect(rows).toHaveLength(1);expect(Object.keys(rows[0].payload)).toEqual(["count"]);
  expect(providerEffects).toBe(0);
 },30000);
});
