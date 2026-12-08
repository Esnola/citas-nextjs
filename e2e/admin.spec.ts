import { test,expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { withTestFixtures } from "../tests/helpers/fixture-lifecycle";
test("reception: keyboard resource -> hours -> activate -> patient -> manual booking -> live agenda",async({page,context})=>{
 test.setTimeout(90000);
 await withTestFixtures(process.env,async({migrator:pool})=>{
  const id=(await pool.query(`INSERT INTO users(name,email,"emailVerified",role) VALUES('Recepción aceptación',$1,now(),'admin') RETURNING id`,[randomUUID()+"@example.invalid"])).rows[0].id;
  const token=randomUUID();await pool.query('INSERT INTO sessions("userId","sessionToken",expires) VALUES($1,$2,now()+interval \'1 hour\')',[id,token]);
  await context.addCookies([{name:"authjs.session-token",value:token,domain:"localhost",path:"/",httpOnly:true,sameSite:"Lax",secure:false}]);
  await pool.query("TRUNCATE api_rate_limits");
  await page.goto("/admin");
  await expect(page.getByRole("heading",{name:"Agenda diaria"})).toBeVisible();
  await page.getByRole("button",{name:"Recursos y horarios",exact:true}).click();
  await page.getByLabel("Nombre del nuevo recurso").fill("Sillón aceptación");
  await page.getByRole("button",{name:"Añadir recurso inactivo"}).focus();await page.keyboard.press("Enter");
  await expect(page.getByRole("button",{name:"Editar horarios de Sillón aceptación"})).toBeVisible();
  await page.getByRole("button",{name:"Editar horarios de Sillón aceptación"}).click();
  await page.getByRole("button",{name:"Añadir tramo"}).click();
  const future=new Date(Date.now()+5*86400000),date=future.toISOString().slice(0,10),weekday=future.getUTCDay();
  await page.getByLabel("Día",{exact:true}).selectOption(String(weekday));
  await page.getByRole("button",{name:"Guardar horarios",exact:true}).click();
  await expect(page.getByRole("status").first()).toContainText("Horarios guardados");
  const resourceForm=page.locator("form").filter({has:page.getByRole("button",{name:"Editar horarios de Sillón aceptación"})});
  await resourceForm.getByLabel("Activo",{exact:true}).check();await resourceForm.getByRole("button",{name:"Guardar recurso",exact:true}).click();
  await expect(page.getByRole("status").first()).toContainText("Guardado");
  await page.getByRole("button",{name:"Cita manual",exact:true}).click();
  await page.getByLabel("Nombre del nuevo paciente").fill("Paciente de aceptación");
  await page.getByLabel("Correo del nuevo paciente").fill(randomUUID()+"@example.invalid");
  await page.getByLabel("Teléfono internacional del nuevo paciente").fill("+34612345678");
  await page.getByLabel("Fecha y hora", {exact:false}).fill(date+"T09:00");
  const resource=(await pool.query("SELECT id FROM resources WHERE name='Sillón aceptación'")).rows[0].id;
  await page.getByLabel("Asignación",{exact:true}).selectOption(resource);
  await page.getByLabel("Excepción si no hay canal autorizado", {exact:false}).fill("Registro telefónico sin autorización para avisos");
  await page.getByRole("button",{name:"Crear cita manual",exact:true}).click();
  await expect(page.getByRole("status").first()).toContainText("Cita registrada");
  await page.getByRole("button",{name:"Agenda",exact:true}).click();
  await page.getByLabel("Fecha",{exact:true}).fill(date);
  await expect(page.getByText("Paciente de aceptación",{exact:false}).first()).toBeVisible();
  await page.getByLabel("Vista",{exact:true}).selectOption("week");
  await expect(page.getByRole("heading",{name:"Agenda semanal"})).toBeVisible();
  for(const width of [375,1440]){
   await page.setViewportSize({width,height:1000});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:`evidence/admin-agenda-${width}.png`,fullPage:true});
  }
  await page.getByRole("button",{name:"Gestionar cita de Paciente de aceptación"}).click();
  await page.getByLabel("Confirmo cancelar esta cita").check();
  await page.getByRole("button",{name:"Cancelar cita",exact:true}).click();
  await expect(page.getByRole("status").first()).toContainText("Guardado");
  await page.goto("/admin/notificaciones");await expect(page.getByRole("heading",{name:"Historial de notificaciones"})).toBeVisible();
 },async({migrator:pool})=>{
  await page.goto("/").catch(()=>{});await context.clearCookies().catch(()=>{});
  // No physical deletion of operational history. Only isolated test fixture cleanup.
  await pool.query("TRUNCATE agenda_stream_leases,notifications,notification_attempts,notification_attempt_events,recipient_dispatch_state,integration_inbox,dispatcher_runs,api_idempotency_keys,appointment_events,appointments,time_off,availability_rules,resources,api_rate_limits CASCADE");
  const {seed}=await import("../db/seeds");await seed(pool);
 });
});
