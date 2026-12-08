import { test,expect } from "@playwright/test";
import { withTestFixtures } from "../tests/helpers/fixture-lifecycle";
import { randomUUID } from "node:crypto";
import { assertTestDatabases } from "../tests/test-database";
import { seed } from "../db/seeds";
const urls=assertTestDatabases();if(!urls)throw new Error("Test URLs required");
test("375px keyboard: reserve, confirmation, reschedule, cancel through product controls",async({page,context})=>{
 test.setTimeout(90000);
 await withTestFixtures(process.env,async({migrator:pool})=>{
  await pool.query(`TRUNCATE notifications,notification_attempts,notification_attempt_events,api_idempotency_keys,appointment_events,appointments,time_off,availability_rules,resources,api_rate_limits RESTART IDENTITY CASCADE`);
  await pool.query("UPDATE app_settings SET booking_enabled=true,email_enabled=true,whatsapp_enabled=false,appointment_duration_minutes=30,min_notice_minutes=120,timezone='Europe/Madrid'");
  await pool.query("UPDATE clinic_contacts SET active=true,normalized_value='browser-clinic@example.invalid' WHERE channel='email'");
  const resource=(await pool.query("INSERT INTO resources(name,active) VALUES('TEST ONLY',true) RETURNING id")).rows[0].id;
  for(let weekday=0;weekday<7;weekday++)await pool.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) VALUES($1,$2,'09:00','19:00')",[resource,weekday]);
  const email=`browser-${randomUUID()}@example.invalid`;
  const user=(await pool.query('INSERT INTO users(email,"emailVerified") VALUES($1,now()) RETURNING id',[email])).rows[0].id;
  const token=randomUUID();await pool.query('INSERT INTO sessions("userId","sessionToken",expires) VALUES($1,$2,now()+interval \'1 hour\')',[user,token]);
  await context.addCookies([{name:"authjs.session-token",value:token,domain:"localhost",path:"/",httpOnly:true,sameSite:"Lax",secure:false}]);
  await page.setViewportSize({width:375,height:812});
  await page.goto("/reservar");
  await page.getByLabel("Fecha en la clínica").fill(new Date(Date.now()+5*86400000).toISOString().slice(0,10));
  const lookup=page.getByRole("button",{name:"Consultar horarios"});await lookup.focus();await page.keyboard.press("Enter");
  const radio=page.getByRole("radio").first();await expect(radio).toBeVisible();await radio.focus();await page.keyboard.press("Space");await expect(radio).toBeChecked();
  await page.getByRole("button",{name:"Continuar"}).focus();await page.keyboard.press("Enter");
  await expect(page.getByRole("heading",{name:"2. Revisa y confirma"})).toBeFocused();
  await page.getByLabel("Nombre y apellidos").fill("Paciente de prueba");
  await page.getByLabel("Teléfono internacional").fill("+34 612 345 678");
  await page.getByLabel("Es mi primera visita").check();
  await page.getByLabel("Información para la clínica").fill("PRIVATE_BROWSER_FIXTURE");
  await page.getByLabel("He leído el aviso").check();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:"evidence/booking-step2-375.png",fullPage:true});
  await page.getByRole("button",{name:"Confirmar cita",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Cita confirmada",exact:true})).toBeVisible();
  await expect(page.getByText(/no se han enviado mensajes/)).toBeVisible();
  await expect(page).toHaveURL(/\/reservar\/confirmacion\/[a-f0-9-]+$/);
  await expect(page.getByRole("link",{name:"Guardar en calendario"})).toBeVisible();
  const firstId=page.url().match(/reservar\/confirmacion\/([^?]+)/)![1];
  await page.screenshot({path:"evidence/booking-confirmation-375.png",fullPage:true});
  expect(await page.content()).not.toMatch(/resourceId|adminNotes|resource_id|capacity/);
  await page.getByRole("link",{name:"Cambiar horario"}).click();
  await page.getByLabel("Fecha en la clínica").fill(new Date(Date.now()+6*86400000).toISOString().slice(0,10));
  await page.getByRole("button",{name:"Consultar horarios"}).click();
  await page.getByRole("radio").first().check();
  await page.getByRole("button",{name:"Continuar"}).click();
  await page.getByRole("button",{name:"Confirmar cambio"}).click();
  await expect(page.getByRole("heading",{name:"Cita confirmada",exact:true})).toBeVisible();
  const secondId=page.url().match(/reservar\/confirmacion\/([^?]+)/)![1];
  expect(secondId).not.toBe(firstId);
  expect((await pool.query("SELECT status FROM appointments WHERE id=$1",[firstId])).rows[0].status).toBe("cancelled");
  await page.getByRole("button",{name:"Cancelar cita",exact:true}).click();
  await page.getByRole("button",{name:"Sí, cancelar cita",exact:true}).click();
  await expect(page.getByText("Estado:",{exact:false})).toContainText("Cancelada");
  expect((await pool.query("SELECT status FROM appointments WHERE id=$1",[secondId])).rows[0].status).toBe("cancelled");
  await page.screenshot({path:"evidence/booking-cancelled-375.png",fullPage:true});
 },async({migrator:pool})=>{
  await pool.query("TRUNCATE notifications,notification_attempts,notification_attempt_events,api_idempotency_keys,appointment_events,appointments,time_off,availability_rules,resources,api_rate_limits RESTART IDENTITY CASCADE");
  await pool.query("UPDATE app_settings SET booking_enabled=false,email_enabled=false,whatsapp_enabled=false,appointment_duration_minutes=30,min_notice_minutes=120,timezone='Europe/Madrid'");
  await pool.query("UPDATE clinic_contacts SET active=false,normalized_value=NULL");
  await seed(pool);
 });
});
test("login preserves selected slot without reserving; disabled mail is honest",async({page})=>{
 await page.setViewportSize({width:375,height:812});await page.goto("/reservar");
 await page.getByLabel("Fecha en la clínica").fill(new Date(Date.now()+6*86400000).toISOString().slice(0,10));
 await page.getByRole("button",{name:"Consultar horarios"}).click();
 await page.getByRole("radio").first().check();
 await expect(page.getByRole("button",{name:"Continuar"})).toBeDisabled();
 await page.goto("/login?returnTo=https://evil.invalid");
 await expect(page.getByRole("button",{name:"Solicitar enlace"})).toBeDisabled();
 await expect(page.getByRole("status")).toContainText("No se enviará ningún correo");
});

test("selection survives login and a slot lost to another tab returns honest inline conflict",async({page,context})=>{
 test.setTimeout(60000);
 await withTestFixtures(process.env,async({migrator:pool})=>{
  await pool.query("UPDATE app_settings SET booking_enabled=true,email_enabled=true,whatsapp_enabled=false");
  await pool.query("UPDATE clinic_contacts SET active=true,normalized_value='browser-clinic@example.invalid' WHERE channel='email'");
  await page.setViewportSize({width:375,height:812});await page.goto("/reservar");
  await page.getByLabel("Fecha en la clínica").fill(new Date(Date.now()+6*86400000).toISOString().slice(0,10));
  await page.getByRole("button",{name:"Consultar horarios"}).click();await page.getByRole("radio").first().check();
  await page.getByRole("button",{name:"Continuar"}).click();await expect(page).toHaveURL(/\/login\?returnTo=%2Freservar$/);
  expect((await pool.query("SELECT * FROM appointments")).rowCount).toBe(0);
  const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem("bookingSelection")!));
  const email=`login-fixture-${randomUUID()}@example.invalid`;
  const id=(await pool.query(`INSERT INTO users(name,email,"emailVerified",phone_e164) VALUES('Paciente fixture',$1,now(),'+34612345678') RETURNING id`,[email])).rows[0].id;
  const token=randomUUID();await pool.query('INSERT INTO sessions("userId","sessionToken",expires) VALUES($1,$2,now()+interval \'1 hour\')',[id,token]);
  await pool.query("INSERT INTO consent_records(user_id,purpose,channel,policy_version,action,source) VALUES($1,'appointment_notifications','email','booking-v1','grant','test_fixture')",[id]);
  await pool.query("INSERT INTO patient_contact_preferences(user_id,channel,enabled,consent_record_id) SELECT $1,'email',true,id FROM consent_records WHERE user_id=$1",[id]);
  await context.addCookies([{name:"authjs.session-token",value:token,domain:"localhost",path:"/",httpOnly:true,sameSite:"Lax",secure:false}]);
  await page.goto("/reservar");await expect(page.getByText(/Tu elección:/)).toBeVisible();
  await page.getByRole("button",{name:"Continuar"}).click();
  await expect(page.getByRole("heading",{name:"2. Revisa y confirma"})).toBeVisible();
  // The independent tab consumes the real slot through the real HTTP endpoint.
  const taken=await context.request.post("/api/v1/appointments",{headers:{origin:"http://localhost:3110","Idempotency-Key":randomUUID()},data:{startsAt:saved.slot.startUtc,tz:saved.tz,channels:["email"]}});
  expect(taken.status()).toBe(201);
  await page.getByLabel("He leído el aviso").check();await page.getByRole("button",{name:"Confirmar cita",exact:true}).click();
  await expect(page.getByRole("status")).toContainText("Ese horario acaba de ocuparse");
  expect((await pool.query("SELECT * FROM appointments")).rowCount).toBe(1);
  await page.screenshot({path:"evidence/booking-slot-conflict-375.png",fullPage:true});
 },async({migrator:pool})=>{
  await pool.query("TRUNCATE notifications,notification_attempts,notification_attempt_events,api_idempotency_keys,appointment_events,appointments,time_off RESTART IDENTITY CASCADE");
  await pool.query("UPDATE app_settings SET booking_enabled=false,email_enabled=false,whatsapp_enabled=false");await pool.query("UPDATE clinic_contacts SET active=false,normalized_value=NULL");
 });
});

test("canonical booking route is reachable",async({page})=>{
 const response=await page.goto("/reservar");expect(response?.status()).toBe(200);
 await expect(page.getByRole("heading",{level:1})).toContainText("Elige cuándo");
});
