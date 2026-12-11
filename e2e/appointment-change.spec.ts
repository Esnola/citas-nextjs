import { test,expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { withTestFixtures } from "../tests/helpers/fixture-lifecycle";
import { issueRescheduleCapability } from "../src/server/services/reschedule-capability";

// UI contract only: mocked API; real SQL/concurrency coverage is in booking-http.test.ts.
test("limited link opens the associated month, confirms a new slot and never logs in",async({page})=>{
 const current=new Date(Date.now()+45*86400000);current.setUTCHours(9,0,0,0);
 const next=new Date(+current+3600000),end=new Date(+next+1800000);
 const clinic={name:"Clínica fixture",address:"Dirección fixture",timezone:"Europe/Madrid"};
 const details={clinic,startsAt:current.toISOString(),endsAt:new Date(+current+1800000).toISOString()};
 let changes=0;
 await page.route("**/api/v1/appointment-change",async route=>{
  const body=route.request().postDataJSON();
  expect(route.request().url()).not.toContain("fixture-token");
  expect(body.token).toBe("fixture-token");
  expect(Object.keys(body).sort()).toEqual(body.change?["change","token"]:["token"]);
  if(body.change){changes++;expect(body.change).toEqual({startsAt:next.toISOString(),tz:clinic.timezone});}
  await route.fulfill({json:body.change?{clinic,startsAt:next.toISOString(),endsAt:end.toISOString()}:details});
 });
 await page.route("**/api/v1/availability?**",async route=>{
  const url=new URL(route.request().url());
  expect(url.searchParams.get("from")!.slice(0,7)).toBe(current.toISOString().slice(0,7));
  await route.fulfill({json:{clinicTimezone:clinic.timezone,slots:[{startUtc:next.toISOString(),endUtc:end.toISOString(),labelLocal:"Horario fixture",available:true}]}});
 });
 await page.setViewportSize({width:375,height:812});
 await page.goto("/cambiar-cita#fixture-token");
 await expect(page.getByRole("heading",{name:clinic.name,exact:true})).toBeVisible();
 await expect(page).toHaveURL(/\/cambiar-cita$/);
 await expect(page.getByText("Cita actual:",{exact:false})).toBeVisible();
 const confirm=page.getByRole("button",{name:"Confirmar cambio",exact:true});
 await expect(confirm).toBeDisabled();
 const time=new Intl.DateTimeFormat("es-ES",{timeZone:clinic.timezone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(next);
 await page.getByRole("button",{name:time,exact:true}).click();
 await expect(confirm).toBeEnabled();await confirm.click();
 await expect(page.getByRole("heading",{name:"Cita cambiada",exact:true})).toBeVisible();
 expect(changes).toBe(1);await expect(confirm).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test("expired/used link offers no appointment form",async({page})=>{
 await page.route("**/api/v1/appointment-change",route=>route.fulfill({status:403,json:{error:{code:"RESCHEDULE_LINK_INVALID",message:"Este enlace no es válido, ha caducado o la cita ya ha cambiado. Contacta con la clínica."}}}));
 await page.goto("/cambiar-cita#used-fixture");
 await expect(page.getByText(/Este enlace no es válido/)).toBeVisible();
 await expect(page.getByRole("button",{name:"Confirmar cambio",exact:true})).toHaveCount(0);
});

test("real limited link changes only its appointment; expired and forged links stay closed",async({page})=>{
 let previous:{clinic_name:string;clinic_address:string}|undefined;
 await withTestFixtures(process.env,async({migrator})=>{
  previous=(await migrator.query("SELECT clinic_name,clinic_address FROM app_settings WHERE id=1")).rows[0];
  await migrator.query("TRUNCATE notifications,notification_attempts,notification_attempt_events,api_idempotency_keys,appointment_events,appointments,time_off,availability_rules,resources,api_rate_limits RESTART IDENTITY CASCADE");
  await migrator.query("UPDATE app_settings SET clinic_name='Clínica fixture',clinic_address='Dirección fixture',booking_enabled=true,email_enabled=true,whatsapp_enabled=false,appointment_duration_minutes=30,min_notice_minutes=120,max_horizon_days=60,cancellation_window_hours=24,timezone='Europe/Madrid'");
  const resource=(await migrator.query("INSERT INTO resources(name,active) VALUES('TEST ONLY limited link',true) RETURNING id")).rows[0].id;
  for(let weekday=0;weekday<7;weekday++)await migrator.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) VALUES($1,$2,'09:00','19:00')",[resource,weekday]);
  const user=(await migrator.query(`INSERT INTO users(name,email,"emailVerified",phone_e164) VALUES('Paciente fixture',$1,now(),'+34612345678') RETURNING id`,[randomUUID()+"@example.invalid"])).rows[0].id;
  const consent=(await migrator.query("INSERT INTO consent_records(user_id,purpose,channel,policy_version,action,source) VALUES($1,'appointment_notifications','email','booking-v1','grant','test_fixture') RETURNING id",[user])).rows[0].id;
  await migrator.query("INSERT INTO patient_contact_preferences(user_id,channel,enabled,consent_record_id) VALUES($1,'email',true,$2)",[user,consent]);
  const current=new Date(Date.now()+5*86400000);current.setUTCHours(9,0,0,0);
  const otherTime=new Date(+current+3600000),next=new Date(+current+7200000);
  async function appointment(start:Date){
   return (await migrator.query(`INSERT INTO appointments(patient_id,resource_id,starts_at,ends_at,duration_minutes,patient_timezone,booking_channels,patient_name,email_snapshot,phone_snapshot,patient_notes)
    VALUES($1,$2,$3,$4,30,'Europe/Madrid','{email}','Paciente fixture','fixture@example.invalid','+34612345678','PRIVATE_LINK_FIXTURE') RETURNING id,version`,
   [user,resource,start,new Date(+start+1800000)])).rows[0];
  }
  const a=await appointment(current),other=await appointment(otherTime);
  const expires=Math.floor((+current-86400000)/1000);
  const token=issueRescheduleCapability({...a,expires},process.env.AUTH_SECRET!);
  async function open(value:string){await page.goto("about:blank");await page.goto("/cambiar-cita#"+value);}
  await page.setViewportSize({width:375,height:812});
  await open(issueRescheduleCapability({...a,expires:Math.floor(Date.now()/1000)-60},process.env.AUTH_SECRET!));
  await expect(page.getByText(/Este enlace no es válido/)).toBeVisible();
  await expect(page.getByRole("button",{name:"Confirmar cambio",exact:true})).toHaveCount(0);
  await page.screenshot({path:"evidence/appointment-change-expired-375.png",fullPage:true});
  // Retarget a genuine bearer link without its signing key: no other appointment may be read.
  const [payload,signature]=token.split(".");
  const forged=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(payload,"base64url").toString()),id:other.id})).toString("base64url")+"."+signature;
  await open(forged);
  await expect(page.getByText(/Este enlace no es válido/)).toBeVisible();
  await expect(page.getByText("Cita actual:",{exact:false})).toHaveCount(0);
  await page.screenshot({path:"evidence/appointment-change-other-375.png",fullPage:true});
  await open(token);
  await expect(page.getByRole("heading",{name:"Clínica fixture",exact:true})).toBeVisible();
  await expect(page).toHaveURL(/\/cambiar-cita$/);
  const time=new Intl.DateTimeFormat("es-ES",{timeZone:"Europe/Madrid",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(next);
  await page.getByRole("button",{name:time,exact:true}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:"evidence/appointment-change-valid-375.png",fullPage:true});
  await page.getByRole("button",{name:"Confirmar cambio",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Cita cambiada",exact:true})).toBeVisible();
  await page.screenshot({path:"evidence/appointment-change-success-375.png",fullPage:true});
  expect((await migrator.query("SELECT status FROM appointments WHERE id=$1",[a.id])).rows[0].status).toBe("cancelled");
  const successor=(await migrator.query("SELECT patient_id,patient_notes,starts_at FROM appointments WHERE rescheduled_from=$1",[a.id])).rows[0];
  expect(successor).toMatchObject({patient_id:user,patient_notes:"PRIVATE_LINK_FIXTURE",starts_at:next});
  expect((await migrator.query("SELECT status,starts_at FROM appointments WHERE id=$1",[other.id])).rows[0]).toMatchObject({status:"confirmed",starts_at:otherTime});
  await open(token);
  await expect(page.getByText(/Este enlace no es válido/)).toBeVisible();
 },async({migrator})=>{
  await migrator.query("TRUNCATE notifications,notification_attempts,notification_attempt_events,api_idempotency_keys,appointment_events,appointments,time_off,availability_rules,resources,api_rate_limits RESTART IDENTITY CASCADE");
  await migrator.query("UPDATE app_settings SET clinic_name=$1,clinic_address=$2,booking_enabled=false,email_enabled=false,whatsapp_enabled=false",[previous!.clinic_name,previous!.clinic_address]);
 });
});
