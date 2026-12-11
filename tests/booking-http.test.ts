import { beforeAll,afterAll,beforeEach,it,expect,describe } from "vitest";
import type { Pool } from "pg";
import { fixtureLifecycle } from "./helpers/fixture-lifecycle";
import { testNotificationEnvironment } from "./helpers/test-notifications";
import { randomUUID } from "node:crypto";
import { spawn,type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { appendFileSync,mkdirSync } from "node:fs";
import { migrate } from "../db/runner";
import { seed } from "../db/seeds";
import { book } from "../src/server/services/scheduling";
import { rescheduleUrl } from "../src/server/services/notifications";
import { assertTestDatabases } from "./test-database";
const urls=assertTestDatabases();
const integration=urls?describe:describe.skip;
integration("Phase2 real HTTP + PostgreSQL transactions, no external transport",()=>{
 const lifecycle=fixtureLifecycle(process.env);
 let migrator:Pool,app:Pool;
 mkdirSync("evidence",{recursive:true});
 const base="http://localhost:3108";let server:ChildProcess,patient:number;
 let cookie:string,otherCookie:string,adminCookie:string,resources:string[]=[];
 let date:string,start:string;
 async function call(route:string,method="GET",data?:unknown,session=cookie,key?:string){
  return fetch(base+"/api/v1"+route,{method,headers:{origin:base,cookie:session,"content-type":"application/json",...(key?{"Idempotency-Key":key}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});
 }
 const input=(startsAt=start)=>({startsAt,tz:"Europe/Madrid",channels:["email"],notes:"PRIVATE_HEALTH_FIXTURE",isFirstVisit:true,insuranceProvider:"PRIVATE_INSURANCE_FIXTURE"});
 async function fixture(role="patient"){
  lifecycle.require();
  const id=(await migrator.query(`INSERT INTO users(name,email,"emailVerified",phone_e164,role) VALUES('Fixture',$1,now(),'+34612345678',$2) RETURNING id`,[`${randomUUID()}@example.invalid`,role])).rows[0].id;
  const token=randomUUID();await migrator.query('INSERT INTO sessions("userId","sessionToken",expires) VALUES($1,$2,now()+interval \'1 day\')',[id,token]);
  await migrator.query("INSERT INTO consent_records(user_id,purpose,channel,policy_version,action,source) VALUES($1,'appointment_notifications','email','booking-v1','grant','test_fixture')",[id]);
  await migrator.query("INSERT INTO patient_contact_preferences(user_id,channel,enabled,consent_record_id) SELECT $1,'email',true,id FROM consent_records WHERE user_id=$1",[id]);
  return {id,cookie:"authjs.session-token="+token};
 }
 async function setup(count=1){
  lifecycle.require();
  await migrator.query(`TRUNCATE notifications,notification_attempts,notification_attempt_events,api_idempotency_keys,appointment_events,appointments,time_off,availability_rules,resources,api_rate_limits RESTART IDENTITY CASCADE`);
  await migrator.query("UPDATE app_settings SET booking_enabled=true,email_enabled=true,whatsapp_enabled=false,appointment_duration_minutes=30,timezone='Europe/Madrid',reminder_offsets_minutes='{120,1440,10080}',version=1,min_notice_minutes=120,max_horizon_days=60,cancellation_window_hours=24");
  await migrator.query("UPDATE clinic_contacts SET active=true,normalized_value='clinic-fixture@example.invalid' WHERE channel='email'");
  resources=[];
  for(let i=0;i<count;i++){
   const r=(await migrator.query("INSERT INTO resources(name,active) VALUES($1,true) RETURNING id",[`TEST ONLY ${i}`])).rows[0].id;resources.push(r);
   for(let weekday=0;weekday<7;weekday++)await migrator.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) VALUES($1,$2,'09:00','19:00')",[r,weekday]);
  }
  const from=new Date(Date.now()+4*86400000);date=from.toISOString().slice(0,10);
  const r=await call("/availability?"+new URLSearchParams({from:date,to:new Date(+from+86400000).toISOString().slice(0,10),tz:"Europe/Madrid"}));
  expect(r.status).toBe(200);const slots=(await r.json()).slots;start=slots[0].startUtc;
 }
 async function startServer(){
  lifecycle.require();
  server=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3108"],{env:{...process.env,...testNotificationEnvironment(),NODE_ENV:"development",DATABASE_URL:urls!.app,AUTH_URL:base,AUTH_EMAIL_ENABLED:"false",NEXT_TEST_DIST_DIR:".next-booking",NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","pipe","pipe"],detached:true});
  server.stdout!.on("data",x=>appendFileSync("evidence/booking-server.log",x));server.stderr!.on("data",x=>appendFileSync("evidence/booking-server.log",x));
  await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Server ready timeout")),30000);server.stdout!.on("data",x=>{if(String(x).includes("Ready")){clearTimeout(timer);resolve();}});server.once("exit",()=>{clearTimeout(timer);reject(new Error("Server exited"));});});
 }
 beforeAll(async()=>{
  const databases=await lifecycle.open();migrator=databases.migrator;app=databases.app;
  await migrate(migrator,"db/migrations");await seed(migrator);
  const a=await fixture(),b=await fixture(),c=await fixture("admin");patient=a.id;cookie=a.cookie;otherCookie=b.cookie;adminCookie=c.cookie;
  await startServer();
  // Compile before timed/concurrent checks; this is not a mock endpoint.
  await call("/me/profile");
 },60000);
 beforeEach(async()=>setup());
 afterAll(async()=>{
  if(server&&server.exitCode===null){server.kill();await once(server,"exit");}
  await lifecycle.close(async({migrator})=>{
  await migrator.query("TRUNCATE notifications,notification_attempts,notification_attempt_events,api_idempotency_keys,appointment_events,appointments,time_off,availability_rules,resources,api_rate_limits RESTART IDENTITY CASCADE");
  await migrator.query("UPDATE app_settings SET booking_enabled=false,email_enabled=false,whatsapp_enabled=false,appointment_duration_minutes=30,min_notice_minutes=120,max_horizon_days=60,cancellation_window_hours=24,timezone='Europe/Madrid',reminder_offsets_minutes='{120,1440,10080}',version=1");
  await migrator.query("UPDATE clinic_contacts SET active=false,normalized_value=NULL");
  await seed(migrator);
  });
 });

 it("canonical /reservar and confirmation routes exist and preserve owner-only access",async()=>{
  const reserve=await fetch(base+"/reservar");expect(reserve.status).toBe(200);
  expect(await reserve.text()).toContain("Elige cuándo");
  const a=(await (await call("/appointments","POST",input())).json()).appointment;
  const route=`/reservar/confirmacion/${a.id}`;
  const own=await fetch(base+route,{headers:{cookie}});expect(own.status).toBe(200);
  const text=await own.text();expect(text).toContain("Cita confirmada");expect(text).not.toMatch(/resourceId|resource_id|adminNotes|capacity/);
  const unauth=await fetch(base+route,{redirect:"manual"});expect(unauth.status).toBe(307);
  const foreign=await fetch(base+route,{headers:{cookie:otherCookie}});expect(foreign.status).toBe(404);
  const missing=await fetch(base+`/reservar/confirmacion/${randomUUID()}`,{headers:{cookie}});expect(missing.status).toBe(404);
 });

 async function enableBothChannels(){
  await migrator.query("UPDATE app_settings SET email_enabled=true,whatsapp_enabled=true");
  for(const channel of ["email","whatsapp"]){
   const consent=(await migrator.query("INSERT INTO consent_records(user_id,purpose,channel,policy_version,action,source) VALUES($1,'appointment_notifications',$2,'booking-v1','grant','test_fixture') RETURNING id",[patient,channel])).rows[0].id;
   await migrator.query("INSERT INTO patient_contact_preferences(user_id,channel,enabled,consent_record_id) VALUES($1,$2,true,$3) ON CONFLICT(user_id,channel) DO UPDATE SET enabled=true,opted_out_at=NULL,consent_record_id=EXCLUDED.consent_record_id",[patient,channel,consent]);
  }
 }
 for(const change of ["preference","provider-optout","global-pause"])it(`reprogramming retains email after WhatsApp ${change}`,async()=>{
  await enableBothChannels();
  const a=(await (await call("/appointments","POST",{...input(),channels:["email","whatsapp"]})).json()).appointment;
  if(change==="global-pause")await migrator.query("UPDATE app_settings SET whatsapp_enabled=false");
  else await migrator.query(`UPDATE patient_contact_preferences SET enabled=false,opted_out_at=CASE WHEN $2 THEN clock_timestamp() ELSE NULL END WHERE user_id=$1 AND channel='whatsapp'`,[patient,change==="provider-optout"]);
  const target=new Date(+new Date(start)+3600000).toISOString();
  const r=await call(`/appointments/${a.id}/reschedule`,"POST",{startsAt:target,tz:"Europe/Madrid"});
  expect(r.status).toBe(201);
  const id=(await r.json()).appointment.id;
  expect((await migrator.query("SELECT booking_channels FROM appointments WHERE id=$1",[id])).rows[0].booking_channels).toEqual(["email"]);
  const pending=(await migrator.query("SELECT channel FROM notifications WHERE appointment_id=ANY($1::uuid[]) AND status='pending'",[[a.id,id]])).rows;
  expect(pending.every(n=>n.channel==="email")).toBe(true);
  const pref=(await migrator.query("SELECT enabled,opted_out_at FROM patient_contact_preferences WHERE user_id=$1 AND channel='whatsapp'",[patient])).rows[0];
  if(change!=="global-pause")expect(pref.enabled).toBe(false);
  if(change==="provider-optout")expect(pref.opted_out_at).toBeInstanceOf(Date);
 });
 it("reprogramming with no remaining authorized channel keeps original and outbox untouched",async()=>{
  await enableBothChannels();
  const a=(await (await call("/appointments","POST",{...input(),channels:["email","whatsapp"]})).json()).appointment;
  const before=(await migrator.query("SELECT id,status FROM notifications WHERE appointment_id=$1 ORDER BY id",[a.id])).rows;
  await migrator.query("UPDATE patient_contact_preferences SET enabled=false WHERE user_id=$1",[patient]);
  try{
   const r=await call(`/appointments/${a.id}/reschedule`,"POST",{startsAt:new Date(+new Date(start)+3600000).toISOString(),tz:"UTC"});
   expect(r.status).toBe(422);expect((await r.json()).error.code).toBe("NO_USABLE_CHANNEL");
   expect((await migrator.query("SELECT status FROM appointments WHERE id=$1",[a.id])).rows[0].status).toBe("confirmed");
   expect((await migrator.query("SELECT id,status FROM notifications WHERE appointment_id=$1 ORDER BY id",[a.id])).rows).toEqual(before);
   expect((await migrator.query("SELECT * FROM appointments WHERE rescheduled_from=$1",[a.id])).rowCount).toBe(0);
  }finally{await migrator.query("UPDATE patient_contact_preferences SET enabled=true,opted_out_at=NULL WHERE user_id=$1",[patient]);}
 });
 for(const count of [1,2,4])it(`${count} resources: ten simultaneous HTTP requests yield exactly ${count} creations`,async()=>{
  if(count!==1)await setup(count);
  // Compile POST before the barrier without committing anything.
  expect((await call("/appointments","POST",{...input(),resourceId:resources[0]})).status).toBe(422);
  await migrator.query("TRUNCATE api_rate_limits");
  const responses=await Promise.all(Array.from({length:10},()=>call("/appointments","POST",input(),cookie,randomUUID())));
  expect(responses.map(r=>r.status).sort()).toEqual([...Array(count).fill(201),...Array(10-count).fill(409)].sort());
  expect((await migrator.query("SELECT * FROM appointments WHERE status='confirmed'")).rowCount).toBe(count);
  const data=await Promise.all(responses.filter(r=>r.status===201).map(r=>r.json()));
  expect(JSON.stringify(data)).not.toMatch(/resourceId|resource_id|adminNotes|capacity/);
 },30000);
 it("same idempotency key at HTTP barrier creates one event/outbox; changed body conflicts",async()=>{
  const key=randomUUID();
  const rs=await Promise.all(Array.from({length:10},()=>call("/appointments","POST",input(),cookie,key)));
  expect(rs.every(r=>r.status===201)).toBe(true);
  const bodies=await Promise.all(rs.map(r=>r.json()));expect(new Set(bodies.map(b=>b.appointment.id)).size).toBe(1);
  expect((await migrator.query("SELECT * FROM appointment_events")).rowCount).toBe(1);
  expect((await migrator.query("SELECT * FROM notifications")).rowCount).toBe(4); // confirmation + 1d/2h + clinic
  await migrator.query("TRUNCATE api_rate_limits");
  const changed=await call("/appointments","POST",{...input(),notes:"different"},cookie,key);expect(changed.status).toBe(409);expect((await changed.json()).error.code).toBe("IDEMPOTENCY_KEY_REUSED");
 });
 it("adjacency allowed, SQL exclusion defeats direct overlap; no application history deletes",async()=>{
  const first=await call("/appointments","POST",input());expect(first.status).toBe(201);
  const next=new Date(+new Date(start)+1800000).toISOString();expect((await call("/appointments","POST",input(next))).status).toBe(201);
  await expect(migrator.query(`INSERT INTO appointments(patient_id,resource_id,starts_at,ends_at,duration_minutes,patient_timezone,booking_channels,patient_name,email_snapshot,phone_snapshot) VALUES($1,$2,$3::timestamptz+interval '15 minutes',$3::timestamptz+interval '45 minutes',30,'UTC','{email}','Fixture','fixture@example.invalid','+34612345678')`,[patient,resources[0],start])).rejects.toMatchObject({code:"23P01"});
  for(const q of ["DELETE FROM appointments","DELETE FROM appointment_events","UPDATE appointment_events SET type='cancelled'","DELETE FROM notifications","UPDATE consent_records SET action='grant'"])await expect(app.query(q)).rejects.toMatchObject({code:"42501"});
 });
 it("A cannot read/change/cancel/ICS B, unauthorized code and strict whitelist/Origin enforced",async()=>{
  const own=await (await call("/appointments","POST",input(),otherCookie)).json();const id=own.appointment.id;
  for(const route of [`/appointments/${id}`,`/appointments/${id}/calendar.ics`])expect((await call(route)).status).toBe(404);
  for(const op of ["cancel","reschedule"])expect((await call(`/appointments/${id}/${op}`,"POST",op==="cancel"?{}:{startsAt:start,tz:"UTC"})).status).toBe(404);
  expect((await call("/admin/time-off","POST",{resourceIds:resources,startsAt:start,endsAt:new Date(+new Date(start)+1800000).toISOString()})).status).toBe(403);
  const unauth=await call("/me/appointments","GET",undefined,"");expect(unauth.status).toBe(401);expect((await unauth.json()).error.code).toBe("UNAUTHENTICATED");
  for(const field of ["resourceId","endsAt","duration","role","patientId","adminNotes"])expect((await call("/appointments","POST",{...input(),[field]:"forbidden"})).status).toBe(422);
  const bad=await fetch(base+"/api/v1/appointments",{method:"POST",headers:{cookie,origin:"https://evil.invalid","content-type":"application/json"},body:JSON.stringify(input())});expect(bad.status).toBe(403);
  const ics=await call(`/appointments/${id}/calendar.ics`,"GET",undefined,otherCookie);const text=await ics.text();expect(ics.status).toBe(200);expect(text).toContain("BEGIN:VCALENDAR");expect(text).not.toMatch(/PRIVATE_|NOTES|INSURANCE|resource|Fixture|example\.invalid/);
  const html=await fetch(base+`/mis-citas/${id}`,{headers:{cookie:otherCookie}});expect(await html.text()).not.toMatch(/resourceId|adminNotes|resource_id|capacity/);
 });
 it("failed reschedule rolls back original, outbox, events; success has one successor",async()=>{
  const a=(await (await call("/appointments","POST",input())).json()).appointment;
  const target=new Date(+new Date(start)+3600000).toISOString();
  await call("/appointments","POST",input(target),otherCookie);
  const before=(await migrator.query("SELECT id,status FROM notifications WHERE appointment_id=$1 ORDER BY id",[a.id])).rows;
  const failed=await call(`/appointments/${a.id}/reschedule`,"POST",{startsAt:target,tz:"UTC"});expect(failed.status).toBe(409);
  expect((await migrator.query("SELECT status FROM appointments WHERE id=$1",[a.id])).rows[0].status).toBe("confirmed");
  expect((await migrator.query("SELECT id,status FROM notifications WHERE appointment_id=$1 ORDER BY id",[a.id])).rows).toEqual(before);
  expect((await migrator.query("SELECT * FROM appointment_events WHERE appointment_id=$1",[a.id])).rowCount).toBe(1);
  const next=new Date(+new Date(start)+7200000).toISOString();
  const rs=await Promise.all([call(`/appointments/${a.id}/reschedule`,"POST",{startsAt:next,tz:"UTC"}),call(`/appointments/${a.id}/reschedule`,"POST",{startsAt:new Date(+new Date(start)+10800000).toISOString(),tz:"UTC"})]);
  expect(rs.map(r=>r.status).sort()).toEqual([201,409]);
  expect((await migrator.query("SELECT * FROM appointments WHERE rescheduled_from=$1",[a.id])).rowCount).toBe(1);
 });
 it("same-time reschedule is no-op; cancel idempotence invalidates only nonfinal reminders",async()=>{
  const a=(await (await call("/appointments","POST",input())).json()).appointment;
  const same=await call(`/appointments/${a.id}/reschedule`,"POST",{startsAt:start,tz:"UTC"});expect(same.status).toBe(201);
  expect((await same.json()).appointment.id).toBe(a.id);expect((await migrator.query("SELECT * FROM appointment_events")).rowCount).toBe(1);
  const r=await call(`/appointments/${a.id}/cancel`,"POST",{reason:"PRIVATE_CANCELLATION"});expect(r.status).toBe(200);
  const rows=(await migrator.query("SELECT * FROM notifications WHERE appointment_id=$1",[a.id])).rows;
  expect(rows.filter(n=>n.status==="cancelled")).toHaveLength(4);
  expect(JSON.stringify(rows.map(n=>n.payload))).not.toMatch(/PRIVATE_|insurance|notes|resource/i);
  await call(`/appointments/${a.id}/cancel`,"POST",{});
  expect((await migrator.query("SELECT * FROM appointment_events")).rowCount).toBe(2);
 });
 it("appointment link previews only its appointment without login and is consumed atomically",async()=>{
  const a=(await (await call("/appointments","POST",input())).json()).appointment;
  const target=new Date(+new Date(start)+3600000).toISOString();
  const other=(await (await call("/appointments","POST",input(target),otherCookie)).json()).appointment;
  // HTTPS fixture origin for the message URL; requests still go only to the local server.
  const url=new URL(rescheduleUrl({id:a.id,version:a.version,starts_at:new Date(a.startsAt)},24,"https://fixture.invalid"));
  expect(url.pathname).toBe("/cambiar-cita");expect(url.search).toBe("");
  const token=url.hash.slice(1);
  const change=(startsAt:string)=>({token,change:{startsAt,tz:"Europe/Madrid"}});
  const preview=await call("/appointment-change","POST",{token},"");
  expect(preview.status).toBe(200);expect(preview.headers.get("Cache-Control")).toContain("no-store");
  expect(Object.keys(await preview.json()).sort()).toEqual(["clinic","endsAt","startsAt"]);
  const expired=new URL(rescheduleUrl({id:a.id,version:a.version,starts_at:new Date(a.startsAt)},240,"https://fixture.invalid")).hash.slice(1);
  expect((await call("/appointment-change","POST",{token:expired},"")).status).toBe(403);
  // A stricter current deadline and a deactivated patient revoke an otherwise valid link.
  await migrator.query("UPDATE app_settings SET cancellation_window_hours=120");
  const deadline=await call("/appointment-change","POST",{token},"");
  expect(deadline.status).toBe(409);
  expect((await deadline.json()).error.code).toBe("CANCELLATION_WINDOW_PASSED");
  await migrator.query("UPDATE app_settings SET cancellation_window_hours=24");
  await migrator.query("UPDATE users SET active=false WHERE id=$1",[patient]);
  expect((await call("/appointment-change","POST",{token},"")).status).toBe(403);
  await migrator.query("UPDATE users SET active=true WHERE id=$1",[patient]);
  // The token neither signs in nor authorizes another patient/appointment API.
  expect((await call("/me/appointments","GET",undefined,"")).status).toBe(401);
  expect((await call(`/appointments/${other.id}`,"GET",undefined,"")).status).toBe(401);
  expect((await call("/appointment-change","POST",{...change(target),id:other.id},"")).status).toBe(422);
  expect((await call("/appointment-change","POST",change(start),"")).status).toBe(422);
  const failed=await call("/appointment-change","POST",change(target),"");expect(failed.status).toBe(409);
  expect((await call("/appointment-change","POST",{token},"")).status).toBe(200);
  const results=await Promise.all([2,3].map(hours=>call("/appointment-change","POST",change(new Date(+new Date(start)+hours*3600000).toISOString()),"")));
  expect(results.map(r=>r.status).sort()).toEqual([200,403]);
  expect((await call("/appointment-change","POST",{token},"")).status).toBe(403);
  const cancelled=(await migrator.query("SELECT id,version,starts_at FROM appointments WHERE id=$1",[a.id])).rows[0];
  // Even a correctly signed, unexpired token with the CURRENT version cannot reopen cancellation.
  const cancelledToken=new URL(rescheduleUrl(cancelled,24,"https://fixture.invalid")).hash.slice(1);
  expect((await call("/appointment-change","POST",{token:cancelledToken},"")).status).toBe(403);
  expect((await migrator.query("SELECT id FROM appointments WHERE rescheduled_from=$1",[a.id])).rowCount).toBe(1);
  const successor=(await migrator.query("SELECT patient_id,patient_notes,is_first_visit,insurance_provider FROM appointments WHERE rescheduled_from=$1",[a.id])).rows[0];
  expect(successor).toMatchObject({patient_id:patient,patient_notes:"PRIVATE_HEALTH_FIXTURE",is_first_visit:true,insurance_provider:"PRIVATE_INSURANCE_FIXTURE"});
  expect((await migrator.query("SELECT status FROM appointments WHERE id=$1",[other.id])).rows[0].status).toBe("confirmed");
 });
 it("HTTP booking vs time_off shares clinical lock: exactly one winner, all-or-none blocks",async()=>{
  const end=new Date(+new Date(start)+1800000).toISOString();
  const rs=await Promise.all([call("/appointments","POST",input()),call("/admin/time-off","POST",{resourceIds:resources,startsAt:start,endsAt:end,reason:"INTERNAL_BLOCK_FIXTURE"},adminCookie)]);
  expect(rs.map(r=>r.status).sort()).toEqual([201,409]);
  const a=(await migrator.query("SELECT * FROM appointments WHERE status='confirmed'")).rowCount!,t=(await migrator.query("SELECT * FROM time_off")).rowCount!;
  expect(a+t).toBe(1);
  const v=await (await call("/availability?"+new URLSearchParams({from:date,to:new Date(+new Date(date)+86400000).toISOString().slice(0,10),includeTaken:"true"}))).json();
  expect(v.slots.find((s:{startUtc:string})=>s.startUtc===start).available).toBe(false);expect(JSON.stringify(v)).not.toMatch(/INTERNAL_|resource|capacity|PRIVATE_/);
  await setup(2);await call("/appointments","POST",input());
  const blocked=await call("/admin/time-off","POST",{resourceIds:resources,startsAt:start,endsAt:new Date(+new Date(start)+1800000).toISOString()},adminCookie);
  expect(blocked.status).toBe(409);expect((await migrator.query("SELECT * FROM time_off")).rowCount).toBe(0);
 });
 it("real lock wait revalidates resource configuration and duration snapshots",async()=>{
  const control=await migrator.connect();await control.query("BEGIN");await control.query("SELECT pg_advisory_xact_lock(731042,1)");
  const booking=call("/appointments","POST",input());
  await control.query("UPDATE resources SET active=false WHERE id=$1",[resources[0]]);
  await control.query("COMMIT");control.release();
  const rejected=await booking;expect(rejected.status).toBe(409);
  await setup();const a=(await (await call("/appointments","POST",input())).json()).appointment;
  const settings=await call("/admin/schedule","PATCH",{durationMinutes:45},adminCookie);expect(settings.status).toBe(428);
  const changed=await fetch(base+"/api/v1/admin/schedule",{method:"PATCH",headers:{cookie:adminCookie,origin:base,"content-type":"application/json","if-match":'"1"'},body:JSON.stringify({durationMinutes:45})});expect(changed.status).toBe(200);
  const kept=(await (await call(`/appointments/${a.id}`)).json()).appointment;expect(kept.endsAt).toBe(a.endsAt);expect(+new Date(kept.endsAt)-+new Date(kept.startsAt)).toBe(1800000);
 });
 it("outbox insert failure atomically rolls back everything; durable commit survives server response loss",async()=>{
  await migrator.query("CREATE FUNCTION test_reject_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture failure'; END $$; CREATE TRIGGER test_outbox_fail BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION test_reject_outbox()");
  try{expect((await call("/appointments","POST",input())).status).toBe(503);expect((await migrator.query("SELECT * FROM appointments")).rowCount).toBe(0);expect((await migrator.query("SELECT * FROM appointment_events")).rowCount).toBe(0);}
  finally{await migrator.query("DROP TRIGGER test_outbox_fail ON notifications; DROP FUNCTION test_reject_outbox()");}
  // Commit through the same module, discard response (simulated process response loss), HTTP retry.
  const key=randomUUID();await book(app,{id:patient,role:"patient"},input(),key);
  process.kill(-server.pid!,"SIGKILL");await once(server,"exit");await startServer();
  const recovered=await call("/appointments","POST",input(),cookie,key);expect(recovered.status).toBe(201);
  expect((await migrator.query("SELECT * FROM appointments")).rowCount).toBe(1);
  expect((await migrator.query("SELECT * FROM notifications WHERE status='pending'")).rowCount).toBe(4);
 });
 it("profile validation/consent and disabled configuration fail closed; list cursor scoped to owner",async()=>{
  expect((await call("/me/profile","PATCH",{phoneE164:"+34123"})).status).toBe(422);
  expect((await call("/me/profile","PATCH",{role:"admin"})).status).toBe(422);
  expect((await call("/me/profile","PATCH",{notificationPreferences:[{channel:"email",enabled:true}]})).status).toBe(422);
  expect((await call("/me/profile","PATCH",{name:"Patient Fixture",phoneE164:"+34 612 345 678",notificationPreferences:[{channel:"email",enabled:true}],privacyAcknowledgement:"booking-v1"})).status).toBe(200);
  await call("/appointments","POST",input());await call("/appointments","POST",input(new Date(+new Date(start)+3600000).toISOString()));
  const first=await (await call("/me/appointments?limit=1")).json();expect(first.items).toHaveLength(1);expect(first.nextCursor).toBeTruthy();
  expect((await call("/me/appointments?limit=1&cursor="+encodeURIComponent(first.nextCursor),"GET",undefined,otherCookie)).status).toBe(422);
  expect((await (await call("/me/appointments?limit=1&cursor="+encodeURIComponent(first.nextCursor))).json()).items).toHaveLength(1);
  await migrator.query("UPDATE app_settings SET booking_enabled=false");
  expect((await call("/appointments","POST",input(new Date(+new Date(start)+7200000).toISOString()))).status).toBe(503);
  expect((await migrator.query("SELECT count(*)::int AS n FROM appointments")).rows[0].n).toBe(2);
 });

 it("admin force bypasses only notice, records impossible 2h reminder and never skips grid/EXCLUDE",async()=>{
  // Move only the DB evaluation clock's reference by choosing a real near-future grid.
  const {dateInZone,nextDate}=await import("../src/server/services/time");
  const now=new Date(),today=dateInZone(now,"Europe/Madrid");
  await migrator.query("TRUNCATE availability_rules");
  for(const resource of resources)for(let weekday=0;weekday<7;weekday++)await migrator.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) VALUES($1,$2,'00:00','23:59')",[resource,weekday]);
  await migrator.query("UPDATE app_settings SET min_notice_minutes=0");
  const v=await (await call("/availability?"+new URLSearchParams({from:today,to:nextDate(today)}))).json();
  let slot=v.slots.find((s:{startUtc:string})=>+new Date(s.startUtc)>+now+60000&&+new Date(s.startUtc)<+now+110*60000);
  // Daily last half-hour still leaves enough room for next day's first slot.
  if(!slot){const tomorrow=nextDate(today);const w=await (await call("/availability?"+new URLSearchParams({from:tomorrow,to:nextDate(tomorrow)}))).json();slot=w.slots[0];}
  await migrator.query("UPDATE app_settings SET min_notice_minutes=120");
  const data={...input(slot.startUtc),patientId:patient,force:true};
  const forced=await call("/admin/appointments","POST",data,adminCookie);
  expect(forced.status).toBe(201);
  const id=(await forced.json()).appointment.id;
  expect((await migrator.query("SELECT u.role FROM appointment_events e JOIN users u ON u.id=e.actor_id WHERE e.appointment_id=$1",[id])).rows[0].role).toBe("admin");
  expect((await migrator.query("SELECT notification_exception_reason FROM appointments WHERE id=$1",[id])).rows[0].notification_exception_reason).toBe("two_hour_reminder_unavailable");
  expect((await migrator.query("SELECT * FROM notifications WHERE appointment_id=$1 AND kind='reminder'",[id])).rowCount).toBe(0);
  const taken=await call("/admin/appointments","POST",data,adminCookie);expect(taken.status).toBe(409);
  const offgrid=await call("/admin/appointments","POST",{...data,startsAt:new Date(+new Date(slot.startUtc)+60000).toISOString()},adminCookie);expect(offgrid.status).toBe(409);
  const denied=await call("/appointments","POST",{...input(slot.startUtc),force:true});expect(denied.status).toBe(422);
 });

 it("23P01 retries use fresh transactions up to three, never continue aborted transactions",async()=>{
  await migrator.query(`CREATE SEQUENCE test_exclusion_attempts; GRANT USAGE ON SEQUENCE test_exclusion_attempts TO citas_app; CREATE FUNCTION test_exclusion_retry() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN IF nextval('test_exclusion_attempts')<3 THEN RAISE EXCEPTION 'fixture exclusion' USING ERRCODE='23P01'; END IF; RETURN NEW; END $$;
   CREATE TRIGGER test_exclusion BEFORE INSERT ON appointments FOR EACH ROW EXECUTE FUNCTION test_exclusion_retry()`);
  try{
   const response=await call("/appointments","POST",input());expect(response.status).toBe(201);
   expect((await migrator.query("SELECT last_value::int AS n FROM test_exclusion_attempts")).rows[0].n).toBe(3);
   expect((await migrator.query("SELECT * FROM appointments")).rowCount).toBe(1);
   expect((await migrator.query("SELECT * FROM appointment_events")).rowCount).toBe(1);
   await migrator.query("CREATE OR REPLACE FUNCTION test_exclusion_retry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('test_exclusion_attempts'); RAISE EXCEPTION 'fixture exclusion' USING ERRCODE='23P01'; END $$");
   const exhausted=await call("/appointments","POST",input(new Date(+new Date(start)+3600000).toISOString()));
   expect(exhausted.status).toBe(409);expect((await exhausted.json()).error.code).toBe("SLOT_TAKEN");
   expect((await migrator.query("SELECT last_value::int AS n FROM test_exclusion_attempts")).rows[0].n).toBe(6);
  }finally{await migrator.query("DROP TRIGGER test_exclusion ON appointments; DROP FUNCTION test_exclusion_retry(); DROP SEQUENCE test_exclusion_attempts");}
 });
 it("time_off versus reschedule race keeps original on loss, successor on win",async()=>{
  const a=(await (await call("/appointments","POST",input())).json()).appointment;
  const target=new Date(+new Date(start)+3600000).toISOString(),end=new Date(+new Date(start)+5400000).toISOString();
  const [change,block]=await Promise.all([call(`/appointments/${a.id}/reschedule`,"POST",{startsAt:target,tz:"UTC"}),call("/admin/time-off","POST",{resourceIds:resources,startsAt:target,endsAt:end},adminCookie)]);
  expect([change.status,block.status].sort()).toEqual([201,409]);
  const original=(await migrator.query("SELECT status FROM appointments WHERE id=$1",[a.id])).rows[0];
  expect(original.status).toBe(change.status===201?"cancelled":"confirmed");
  expect((await migrator.query("SELECT * FROM appointments WHERE rescheduled_from=$1",[a.id])).rowCount).toBe(change.status===201?1:0);
 });

 it("month availability measured with ten resources and 24 months of history",async()=>{
  await setup(10);
  await migrator.query(`INSERT INTO appointments(patient_id,resource_id,starts_at,ends_at,duration_minutes,patient_timezone,booking_channels,patient_name,email_snapshot,phone_snapshot,status)
   SELECT $1,r.id,d,d+interval '30 minutes',30,'UTC','{email}','History fixture','history@example.invalid','+34612345678','completed'
   FROM resources r CROSS JOIN generate_series((clock_timestamp()-interval '25 months')::date::timestamptz,(clock_timestamp()-interval '1 month')::date::timestamptz,interval '1 day') d`,[patient]);
  const to=new Date(+new Date(date)+30*86400000).toISOString().slice(0,10);
  const times:number[]=[];
  for(let i=0;i<6;i++){
   const begin=performance.now();const r=await call("/availability?"+new URLSearchParams({from:date,to,tz:"Europe/Madrid"}));expect(r.status).toBe(200);
   const data=await r.json();expect(data.slots.length).toBeGreaterThan(500);times.push(performance.now()-begin);
  }
  const rows=(await migrator.query("SELECT count(*)::int AS n FROM appointments")).rows[0].n;
  appendFileSync("evidence/performance.json",JSON.stringify({scope:"HTTP dev server, month, 10 resources, 24 months of completed history",historyRows:rows,coldMs:times[0],warmMs:times.slice(1),hardware:"private medium:4vCPU/8GB;PostgreSQL15 native",thresholdMs:300})+"\n");
  // Observational evidence, not a flaky performance pass gate on a shared host.
 },30000);
 it("120-minute notice and 24-hour cancellation windows enforced; offsets past skipped",async()=>{
  const tooSoon=new Date(Date.now()+30*60000).toISOString();
  const r=await call("/appointments","POST",input(tooSoon));expect(r.status).toBe(422);expect((await r.json()).error.code).toBe("TOO_SOON");
  const far=new Date(Date.now()+61*86400000).toISOString();const f=await call("/appointments","POST",input(far));expect((await f.json()).error.code).toBe("HORIZON_EXCEEDED");
  const past=await call("/appointments","POST",input("2020-01-01T00:00:00Z"));expect((await past.json()).error.code).toBe("TIME_IN_PAST");
  const a=(await (await call("/appointments","POST",input())).json()).appointment;
  await migrator.query("UPDATE app_settings SET cancellation_window_hours=720");
  expect((await call(`/appointments/${a.id}/cancel`,"POST",{})).status).toBe(409);
  expect((await call(`/appointments/${a.id}/cancel`,"POST",{},adminCookie)).status).toBe(200);
 });
 it("administration acceptance: resources/hours/manual exceptions/agenda/SSE/versions/patients/settings/permissions",async()=>{
  const admin=async(path:string,method="GET",data?:unknown,version?:number)=>fetch(base+"/api/v1/admin/"+path,{method,headers:{origin:base,cookie:adminCookie,"content-type":"application/json",...(version?{"If-Match":`"${version}"`}:{}),"Idempotency-Key":randomUUID()},...(data!==undefined?{body:JSON.stringify(data)}:{})});
  const created=await admin("resources","POST",{name:"Sillón 2"});expect(created.status).toBe(201);
  const r=await created.json();expect(r.active).toBe(false);
  expect((await admin("resources/"+r.id,"PUT",{name:"Sillón 2",active:true})).status).toBe(428);
  expect((await admin("resources/"+r.id,"PUT",{name:"Sillón 2",active:true},r.version)).status).toBe(422);
  const rules=Array.from({length:7},(_,weekday)=>({weekday,startTime:"09:00",endTime:"19:00",active:true}));
  expect((await admin("availability","PUT",{resourceId:r.id,rules:[...rules,rules[0]]},r.version)).status).toBe(422);
  const h=await admin("availability","PUT",{resourceId:r.id,rules},r.version);expect(h.status).toBe(200);
  const next=await h.json();expect((await admin("resources/"+r.id,"PUT",{name:"Sillón 2",active:true},r.version)).status).toBe(412);
  const activated=await admin("resources/"+r.id,"PUT",{name:"Sillón 2",active:true},next.version);expect(activated.status).toBe(200);
  const manual={patient:{name:"Manual no verificado",email:randomUUID()+"@example.invalid",phoneE164:"+34612345678",timezone:"Europe/Madrid"},startsAt:start,tz:"Europe/Madrid",channels:[],resourceId:r.id,notificationExceptionReason:"Recepción registra excepción sin autorización de mensajes",adminNotes:"PRIVATE_ADMIN_FIXTURE"};
  const noReason={...manual,notificationExceptionReason:undefined};expect((await admin("appointments","POST",noReason)).status).toBe(422);
  const a=await admin("appointments","POST",manual);expect(a.status).toBe(201);const id=(await a.json()).appointment.id;
  const row=(await migrator.query('SELECT a.patient_id,u."emailVerified",a.booking_channels FROM appointments a JOIN users u ON u.id=a.patient_id WHERE a.id=$1',[id])).rows[0];expect(row.emailVerified).toBeNull();expect(row.booking_channels).toEqual([]);
  const key=randomUUID(),input={...manual,startsAt:new Date(+new Date(start)+3600000).toISOString()};
  const same=await Promise.all([call("/admin/appointments","POST",input,adminCookie,key),call("/admin/appointments","POST",input,adminCookie,key)]);expect(same.every(x=>x.status===201)).toBe(true);expect(new Set(await Promise.all(same.map(async x=>(await x.json()).appointment.id))).size).toBe(1);
  expect((await migrator.query("SELECT count(*) FROM users WHERE email=$1",[manual.patient.email])).rows[0].count).toBe("1");
  expect((await admin("appointments/"+id,"PATCH",{status:"completed"},1)).status).toBe(409);
  const from=date+"T00:00:00.000Z",to=new Date(+new Date(from)+86400000).toISOString();
  const agenda=await admin("agenda?"+new URLSearchParams({from,to}));expect(agenda.status).toBe(200);const value=await agenda.json();expect(value.appointments.some((x:{id:string})=>x.id===id)).toBe(true);expect(value.hours.length).toBeGreaterThan(0);
  const patientResponse=await admin("patients/"+row.patient_id);expect(patientResponse.status).toBe(200);const detail=await patientResponse.json();expect(detail.items.length).toBe(2);
  expect((await admin("patients/"+row.patient_id,"PUT",{...manual.patient,email:randomUUID()+"@example.invalid",active:true},detail.profile.version)).status).toBe(422);
  expect((await call("/admin/agenda?"+new URLSearchParams({from,to}))).status).toBe(403);
  const s=await (await admin("settings")).json(),{version,...settings}=s;
  const save=await admin("settings","PUT",{...settings,reminderOffsetsMinutes:[1440,1440]},version);expect(save.status).toBe(200);expect((await save.json()).reminderOffsetsMinutes).toEqual([120,1440]);
  expect((await admin("settings","PUT",settings,version)).status).toBe(412);
  const stream=await admin("agenda/stream");expect(stream.status).toBe(200);expect(stream.headers.get("content-type")).toBe("text/event-stream");
  const reader=stream.body!.getReader();const first=await reader.read();expect(new TextDecoder().decode(first.value)).toContain("agenda-invalidated");
  const before=performance.now();await migrator.query("SELECT pg_notify('agenda_changed','{}')");
  const timer=AbortSignal.timeout(1900);
  const event=await Promise.race([reader.read(),new Promise<never>((_,reject)=>timer.addEventListener("abort",()=>reject(new Error("SSE missed 2s acceptance")),{once:true}))]);expect(new TextDecoder().decode(event.value)).not.toMatch(/PRIVATE_|@|patient/);expect(performance.now()-before).toBeLessThan(2000);await reader.cancel();
  expect((await call("/admin/agenda/stream")).status).toBe(403);
  expect((await admin("time-off","POST",{resourceIds:[r.id,resources[0]],startsAt:start,endsAt:new Date(+new Date(start)+1800000).toISOString()})).status).toBe(409);
  expect((await migrator.query("SELECT count(*) FROM time_off")).rows[0].count).toBe("0");
  const deleted=await admin("resources/"+r.id,"DELETE",undefined,(await activated.json()).version);expect(deleted.status).toBe(204);
  expect((await migrator.query("SELECT status FROM appointments WHERE id=$1",[id])).rows[0].status).toBe("confirmed");
 },30000);

});
