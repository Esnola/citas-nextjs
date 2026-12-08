import { beforeAll,afterAll,beforeEach,describe,it,expect } from "vitest";
import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { openTestDatabases,readTestDatabaseConfig } from "./helpers/test-database";
import { migrate } from "../db/runner";
import { seed } from "../db/seeds";
import { claim,authorize,result,sweep,dispatch,dispatchVariables,transact } from "../src/server/services/notification-engine";
import { sign,verify,bodyHash } from "../src/server/integrations/hmac";
import { backoff,classify } from "../src/server/services/notification-policy";
import { cancel } from "../src/server/services/scheduling";
import { enqueue } from "../src/server/services/notifications";
import * as schedulingRepository from "../src/server/repositories/scheduling";
const config={enabled:true,webhookUrl:"http://localhost:5678/webhook/citas-dispatch",webhookSecret:"w".repeat(32),recipientSecret:"r".repeat(32),appUrl:"https://fixture.invalid"};
describe("Signed protocol and honest retry policy",()=>{
 it("binds raw bytes, timestamp, method, path, ID and key; rejects old/future packets",()=>{
  const secret="s".repeat(32),event=randomUUID(),now=Date.now(),raw=Buffer.from('{"x":1}');
  const headers=new Headers(sign(secret,"POST","/test",event,raw,now));
  expect(verify(secret,"POST","/test",headers,raw,now).eventId).toBe(event);
  for(const [method,path,bytes,time] of [["GET","/test",raw,now],["POST","/other",raw,now],["POST","/test",Buffer.from('{"x": 1}'),now],["POST","/test",raw,now+301000],["POST","/test",raw,now-301000]] as const)
   expect(()=>verify(secret,method,path,headers,bytes,time)).toThrow();
  const old=new Headers(sign(secret,"POST","/test",event,raw,now,"previous"));
  expect(verify("new-key","POST","/test",old,raw,now,secret).eventId).toBe(event);
 });
 it("does not infer no effect from 5xx/429/proxy_error/timeout or retryable=true",()=>{
  const base={eventId:randomUUID(),attemptId:randomUUID(),attemptNo:1,lockToken:randomUUID(),provider:"wawp" as const,outcome:"rejected" as const,retryable:true};
  for(const errorCode of ["proxy_error","timeout","http_500","http_429"])expect(classify({...base,errorCode}).state).toBe("unknown");
  expect(classify({...base,errorCode:"rate_limited_before_send",noEffect:true})).toMatchObject({state:"failed",retry:true});
  expect(classify({...base,errorCode:"invalid_access_token",noEffect:true})).toMatchObject({state:"failed",retry:false});
  expect(classify({...base,errorCode:"invalid_chat_id",noEffect:true})).toMatchObject({state:"skipped",retry:false});
  for(const [i,minutes] of [1,5,15,60].entries())expect(+backoff(i+1,new Date(0),0,()=>0)).toBe(minutes*60000);
 });
});
const integration=readTestDatabaseConfig(process.env)?describe:describe.skip;
integration("Phase3 real PostgreSQL: no provider sends",()=>{
 let app:Pool,migrator:Pool,authorizedCleanup=false,contactId:string;
 const fixtureAppointments:string[]=[],fixtureResources:string[]=[],fixtureUsers:number[]=[];
 async function removeFixtures(){
  await migrator.query("DELETE FROM appointment_events WHERE appointment_id=ANY($1::uuid[])",[fixtureAppointments]);
  await migrator.query("DELETE FROM appointments WHERE id=ANY($1::uuid[])",[fixtureAppointments]);
  await migrator.query("DELETE FROM audit_events WHERE actor_id=ANY($1::int[])",[fixtureUsers]);
  await migrator.query("DELETE FROM users WHERE id=ANY($1::int[])",[fixtureUsers]);
  await migrator.query("DELETE FROM resources WHERE id=ANY($1::uuid[])",[fixtureResources]);
  fixtureAppointments.length=0;fixtureResources.length=0;fixtureUsers.length=0;
 }
 beforeAll(async()=>{
  const checked=await openTestDatabases(process.env);app=checked.app;migrator=checked.migrator;authorizedCleanup=true;
  await migrate(migrator,"db/migrations");await seed(migrator);
 });
 async function reset(){
  await migrator.query("TRUNCATE notification_attempt_events,notification_attempts,integration_inbox,recipient_dispatch_state,dispatcher_runs,notifications RESTART IDENTITY CASCADE");
  await removeFixtures();
  await migrator.query("UPDATE app_settings SET email_enabled=true,whatsapp_enabled=false");
  contactId=(await migrator.query("UPDATE clinic_contacts SET active=true,normalized_value='phase3@example.invalid' WHERE channel='email' RETURNING id")).rows[0].id;
 }
 beforeEach(reset);
 afterAll(async()=>{
  try{if(authorizedCleanup){await migrator.query("TRUNCATE notification_attempt_events,notification_attempts,integration_inbox,recipient_dispatch_state,dispatcher_runs,notifications RESTART IDENTITY CASCADE");await removeFixtures();await migrator.query("UPDATE app_settings SET email_enabled=false,whatsapp_enabled=false");await migrator.query("UPDATE clinic_contacts SET active=false,normalized_value=NULL");}}
  finally{await Promise.allSettled([app?.end(),migrator?.end()]);}
 });
 async function add(recipient="phase3@example.invalid"){
  return (await migrator.query(`INSERT INTO notifications(kind,channel,recipient,clinic_contact_id,template,payload,scheduled_for,dedupe_key)
   VALUES('system_alert','email',$1,$2,'system_alert','{}',clock_timestamp(),$3) RETURNING id`,[recipient,contactId,randomUUID()])).rows[0].id as string;
 }
 async function claimed(){
  const id=await add(),n=(await claim(app))[0];
  return {id,n,v:{eventId:randomUUID(),attemptId:n.current_attempt_id!,attemptNo:n.claims_count,lockToken:n.lock_token!}};
 }
 const auth=(id:string,v:unknown)=>authorize(app,id,v,bodyHash(JSON.stringify(v)),config);
 const report=(id:string,v:unknown)=>result(app,id,v,bodyHash(JSON.stringify(v)));
 async function appointmentFixture(){
  const user=(await migrator.query(`INSERT INTO users(name,email,"emailVerified",phone_e164) VALUES('Fixture',$1,clock_timestamp(),'+34612345678') RETURNING id`,[randomUUID()+"@example.invalid"])).rows[0];
  fixtureUsers.push(user.id);
  const resource=(await migrator.query("INSERT INTO resources(name) VALUES('Phase3 isolated fixture') RETURNING id")).rows[0];fixtureResources.push(resource.id);
  const a=(await migrator.query(`INSERT INTO appointments(patient_id,resource_id,starts_at,ends_at,duration_minutes,patient_timezone,booking_channels,patient_name,email_snapshot,phone_snapshot)
   VALUES($1,$2,statement_timestamp()+interval '4 days',statement_timestamp()+interval '4 days 30 minutes',30,'Europe/Madrid','{email}','Fixture','fixture@example.invalid','+34612345678') RETURNING id`,[user.id,resource.id])).rows[0];
  fixtureAppointments.push(a.id);
  return {id:a.id as string,patient:user.id as number};
 }
 it("two dispatchers claim each due row once; claims create durable ledger but not provider budget",async()=>{
  for(let i=0;i<30;i++)await add();
  const batches=await Promise.all([claim(app),claim(app)]);
  expect(batches.flat()).toHaveLength(30);expect(new Set(batches.flat().map(n=>n.id)).size).toBe(30);
  expect((await app.query("SELECT * FROM notification_attempts")).rowCount).toBe(30);
  expect((await app.query("SELECT sum(attempts)::int AS count FROM notifications")).rows[0].count).toBe(0);
 });
 it("one permit under duplicate concurrent n8n executions and event/body conflict",async()=>{
  const {id,v}=await claimed();
  const rs=await Promise.all([auth(id,v),auth(id,v),auth(id,{...v,eventId:randomUUID()})]);
  expect(rs.filter(r=>r.decision==="send")).toHaveLength(1);
  expect((await app.query("SELECT attempts FROM notifications WHERE id=$1",[id])).rows[0].attempts).toBe(1);
  await expect(auth(id,{...v,attemptNo:2})).rejects.toMatchObject({code:"EVENT_ID_CONFLICT"});
 });
 it("double accepted callback keeps one timestamp and one event; resigning later is legitimate",async()=>{
  const {id,v}=await claimed();await auth(id,v);
  const r={...v,eventId:randomUUID(),provider:"smtp",outcome:"accepted",externalMessageId:"fixture-message"};
  await Promise.all([report(id,r),report(id,r)]);
  const first=(await app.query("SELECT accepted_at FROM notifications WHERE id=$1",[id])).rows[0].accepted_at;
  await report(id,r);
  expect((await app.query("SELECT accepted_at,status,delivery_status FROM notifications WHERE id=$1",[id])).rows[0]).toEqual({accepted_at:first,status:"accepted",delivery_status:"untracked"});
  expect((await app.query("SELECT * FROM notification_attempt_events WHERE callback_event_id=$1",[r.eventId])).rowCount).toBe(1);
  await report(id,{...r,eventId:randomUUID(),outcome:"rejected",errorCode:"timeout"});
  expect((await app.query("SELECT status FROM notifications WHERE id=$1",[id])).rows[0].status).toBe("accepted");
 });
 it("late A acceptance while B is authorized preserves both ledgers and releases B on its callback",async()=>{
  const a=await claimed();await auth(a.id,a.v);
  await report(a.id,{...a.v,eventId:randomUUID(),provider:"smtp",outcome:"rejected",errorCode:"rate_limited_before_send",noEffect:true});
  await migrator.query("UPDATE notifications SET next_attempt_at=clock_timestamp() WHERE id=$1",[a.id]);
  await migrator.query("UPDATE recipient_dispatch_state SET next_allowed_at=clock_timestamp()");
  const b=(await claim(app))[0],bv={eventId:randomUUID(),attemptId:b.current_attempt_id!,attemptNo:b.claims_count,lockToken:b.lock_token!};
  expect(await auth(a.id,bv)).toMatchObject({decision:"send"});
  await report(a.id,{...a.v,eventId:randomUUID(),provider:"smtp",outcome:"accepted",externalMessageId:"late-A"});
  await report(a.id,{...bv,eventId:randomUUID(),provider:"smtp",outcome:"accepted",externalMessageId:"B"});
  expect((await app.query("SELECT outcome,finished_at FROM notification_attempts WHERE id=$1",[bv.attemptId])).rows[0]).toMatchObject({outcome:"accepted",finished_at:expect.any(Date)});
  expect((await app.query("SELECT active_attempt_id FROM recipient_dispatch_state")).rows[0].active_attempt_id).toBeNull();
  expect((await app.query("SELECT status,external_message_id FROM notifications WHERE id=$1",[a.id])).rows[0]).toEqual({status:"accepted",external_message_id:"late-A"});
 });
 it("late A acceptance with B callback lost sweeps orphan recipient lease without changing accepted notification",async()=>{
  const a=await claimed();await auth(a.id,a.v);
  await report(a.id,{...a.v,eventId:randomUUID(),provider:"smtp",outcome:"rejected",errorCode:"rate_limited_before_send",noEffect:true});
  await migrator.query("UPDATE notifications SET next_attempt_at=clock_timestamp() WHERE id=$1",[a.id]);
  await migrator.query("UPDATE recipient_dispatch_state SET next_allowed_at=clock_timestamp()");
  const b=(await claim(app))[0],bv={eventId:randomUUID(),attemptId:b.current_attempt_id!,attemptNo:b.claims_count,lockToken:b.lock_token!};
  await auth(a.id,bv);
  await report(a.id,{...a.v,eventId:randomUUID(),provider:"smtp",outcome:"accepted"});
  await migrator.query("UPDATE recipient_dispatch_state SET lease_expires_at=clock_timestamp()-interval '1 second'");
  await sweep(app);
  expect((await app.query("SELECT active_attempt_id FROM recipient_dispatch_state")).rows[0].active_attempt_id).toBeNull();
  expect((await app.query("SELECT outcome FROM notification_attempts WHERE id=$1",[bv.attemptId])).rows[0].outcome).toBe("unknown");
  expect((await app.query("SELECT status FROM notifications WHERE id=$1",[a.id])).rows[0].status).toBe("accepted");
  expect(await claim(app)).toHaveLength(0);
 });
 it("sweep distinguishes crash before permission from crash after permission, never retries unknown",async()=>{
  const a=await claimed();
  await migrator.query("UPDATE notifications SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[a.id]);
  expect(await sweep(app)).toEqual({unknown:0,requeued:1});
  const b=await claimed();await auth(b.id,b.v);
  await migrator.query("UPDATE notifications SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[b.id]);
  expect(await sweep(app)).toEqual({unknown:1,requeued:0});
  expect((await claim(app)).some(n=>n.id===b.id)).toBe(false);
  await report(b.id,{...b.v,eventId:randomUUID(),provider:"smtp",outcome:"accepted"});
  expect((await app.query("SELECT status FROM notifications WHERE id=$1",[b.id])).rows[0].status).toBe("accepted");
 });
 it("recipient serialization blocks simultaneous permits and preserves one-second spacing",async()=>{
  const first=await claimed();await auth(first.id,first.v);
  const second=await claimed();
  expect(await auth(second.id,second.v)).toMatchObject({decision:"wait"});
  expect((await app.query("SELECT attempts FROM notifications WHERE id=$1",[second.id])).rows[0].attempts).toBe(0);
  await report(first.id,{...first.v,eventId:randomUUID(),provider:"smtp",outcome:"accepted"});
  expect((await app.query("SELECT active_attempt_id,next_allowed_at>clock_timestamp() AS later FROM recipient_dispatch_state")).rows[0]).toMatchObject({active_attempt_id:null,later:true});
 });
 it("terminal skips, explicit transient rejection backoff and ambiguous 5xx are distinct",async()=>{
  const a=await claimed();await auth(a.id,a.v);
  await report(a.id,{...a.v,eventId:randomUUID(),provider:"smtp",outcome:"rejected",errorCode:"rate_limited_before_send",noEffect:true,retryable:true,retryAfterSeconds:300});
  expect((await app.query("SELECT status,terminal_at,next_attempt_at>=clock_timestamp()+interval '290 seconds' AS wait FROM notifications WHERE id=$1",[a.id])).rows[0]).toMatchObject({status:"failed",terminal_at:null,wait:true});
  await migrator.query("UPDATE recipient_dispatch_state SET next_allowed_at=clock_timestamp()");
  const b=await claimed();await auth(b.id,b.v);
  await report(b.id,{...b.v,eventId:randomUUID(),provider:"smtp",outcome:"rejected",errorCode:"http_500",retryable:true});
  expect((await app.query("SELECT status,next_attempt_at FROM notifications WHERE id=$1",[b.id])).rows[0]).toMatchObject({status:"unknown",next_attempt_at:null});
 });
 it("unknown -> real cancel service marks invalidation and late acceptance is audited; no clinical reasons escape",async()=>{
  const a=await appointmentFixture(),n=await claimed();
  await migrator.query("UPDATE notifications SET appointment_id=$2 WHERE id=$1",[n.id,a.id]);
  await auth(n.id,n.v);
  await report(n.id,{...n.v,eventId:randomUUID(),provider:"smtp",outcome:"unknown",errorCode:"timeout"});
  await cancel(app,{id:a.patient,role:"patient"},a.id,{reason:"PRIVATE_CANCELLATION_FIXTURE"});
  expect((await app.query("SELECT cancel_requested_at,status FROM notifications WHERE id=$1",[n.id])).rows[0]).toMatchObject({cancel_requested_at:expect.any(Date),status:"unknown"});
  await report(n.id,{...n.v,eventId:randomUUID(),provider:"smtp",outcome:"accepted"});
  expect((await app.query("SELECT terminal_reason FROM notifications WHERE id=$1",[n.id])).rows[0].terminal_reason).toBe("accepted_after_cancellation");
  expect(JSON.stringify((await app.query("SELECT payload FROM notifications WHERE appointment_id=$1",[a.id])).rows)).not.toContain("PRIVATE_CANCELLATION_FIXTURE");
 });
 it("appointment-linked cancellations expire after 24h; a late acceptance contradicting a definitive reject raises conflict",async()=>{
  const a=await appointmentFixture(),n=await claimed();
  await migrator.query("UPDATE notifications SET appointment_id=$2,kind='cancellation',scheduled_for=clock_timestamp()-interval '2 days' WHERE id=$1",[n.id,a.id]);
  expect(await auth(n.id,n.v)).toMatchObject({decision:"skip",reason:"expired"});
  const b=await claimed();await auth(b.id,b.v);
  await report(b.id,{...b.v,eventId:randomUUID(),provider:"smtp",outcome:"rejected",errorCode:"invalid_recipient",noEffect:true});
  await report(b.id,{...b.v,eventId:randomUUID(),provider:"smtp",outcome:"accepted"});
  expect((await app.query("SELECT * FROM audit_events WHERE entity_id=$1 AND changes->>'code'='conflicting_result'",[b.id])).rowCount).toBe(1);
  expect((await app.query("SELECT status FROM notifications WHERE id=$1",[b.id])).rows[0].status).toBe("accepted");
 });
 it("cancellation revokes unconsumed permission; post-permit acceptance remains visible",async()=>{
  const a=await claimed();await migrator.query("UPDATE notifications SET cancel_requested_at=clock_timestamp() WHERE id=$1",[a.id]);
  expect(await auth(a.id,a.v)).toMatchObject({decision:"skip",reason:"appointment_changed"});
  const b=await claimed();await auth(b.id,b.v);await migrator.query("UPDATE notifications SET cancel_requested_at=clock_timestamp() WHERE id=$1",[b.id]);
  await report(b.id,{...b.v,eventId:randomUUID(),provider:"smtp",outcome:"accepted"});
  expect((await app.query("SELECT status,terminal_reason FROM notifications WHERE id=$1",[b.id])).rows[0]).toEqual({status:"accepted",terminal_reason:"accepted_after_cancellation"});
 });
 it("changed contact is revalidated at authorization; stale token cannot mutate",async()=>{
  const {id,v}=await claimed();
  await expect(auth(id,{...v,lockToken:randomUUID()})).rejects.toMatchObject({code:"STALE_ATTEMPT"});
  await migrator.query("UPDATE clinic_contacts SET active=false WHERE id=$1",[contactId]);
  expect(await auth(id,v)).toMatchObject({decision:"skip",reason:"contact_disabled"});
 });
 it("clinic new/cancelled/rescheduled notices resolve their actual durable source event without free reasons",async()=>{
  const a=await appointmentFixture();
  for(const [eventType,kind] of [["created","confirmation"],["cancelled","cancellation"],["rescheduled","reschedule"]] as const){
   const eventId=await transact(app,async c=>{
    const appointment=(await schedulingRepository.appointment(c,a.id))!,settings=await schedulingRepository.settings(c);
    const eventId=await schedulingRepository.event(c,a.id,eventType,a.patient);
    await enqueue(c,appointment,settings,eventId,new Date(),kind);
    return eventId;
   });
   const row=(await claim(app)).find(n=>n.event_id===eventId&&n.kind==="clinic_notice");
   expect(row).toBeTruthy();
   const variables=await transact(app,c=>dispatchVariables(c,row!,config.appUrl));
   expect(variables).toMatchObject({eventKind:"clinic_notice",eventAction:eventType,appointmentId:a.id,timezone:"Europe/Madrid"});
   expect(JSON.stringify(variables)).not.toMatch(/notes|insurance|reason|cancel_reason|PRIVATE_/i);
  }
 });
 it("a reminder already at appointment start is skipped without provider permission",async()=>{
  const a=await appointmentFixture(),n=await claimed();
  await migrator.query("UPDATE appointments SET starts_at=statement_timestamp()-interval '1 hour',ends_at=statement_timestamp()-interval '30 minutes' WHERE id=$1",[a.id]);
  await migrator.query("UPDATE notifications SET appointment_id=$2,kind='reminder' WHERE id=$1",[n.id,a.id]);
  expect(await auth(n.id,n.v)).toMatchObject({decision:"skip",reason:"expired"});
  expect((await app.query("SELECT attempts FROM notifications WHERE id=$1",[n.id])).rows[0].attempts).toBe(0);
 });
 it("disabled dispatcher does no network or claim; webhook transport only signs safe allowlisted variables",async()=>{
  const id=await add();let calls=0;
  const fetcher=(async(_input:unknown,init?:RequestInit)=>{
   calls++;const payload=JSON.parse(init!.body as string);
   expect(payload).toMatchObject({notificationId:id,kind:"system_alert",channel:"email"});
   expect(Object.keys(payload.variables).sort()).toEqual(["clinicAddress","clinicName","eventKind","manageUrl","timezone"]);
   verify(config.webhookSecret,"POST","/webhook/citas-dispatch",new Headers(init!.headers),Buffer.from(init!.body as string));
   throw new Error("Simulated transport timeout before response");
  }) as typeof fetch;
  await expect(dispatch(app,{...config,enabled:false},fetcher)).rejects.toMatchObject({code:"TRANSPORT_DISABLED"});
  expect(calls).toBe(0);expect((await app.query("SELECT attempts,claims_count FROM notifications WHERE id=$1",[id])).rows[0]).toEqual({attempts:0,claims_count:0});
  expect(await dispatch(app,config,fetcher)).toEqual({claimed:1});expect(calls).toBe(1);
  expect((await app.query("SELECT status FROM notifications WHERE id=$1",[id])).rows[0].status).toBe("sending");
 });
});
