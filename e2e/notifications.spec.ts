import { test,expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { withTestFixtures } from "../tests/helpers/fixture-lifecycle";
test("admin: history -> filter -> unknown acknowledgement -> audited retry; mobile and current-role guards",async({page,context})=>{
 test.setTimeout(90000);
 let user:number|undefined;
 await withTestFixtures(process.env,async({migrator:pool})=>{
  await pool.query("TRUNCATE notifications,notification_attempts,notification_attempt_events,recipient_dispatch_state,integration_inbox,dispatcher_runs,api_rate_limits CASCADE");
  user=(await pool.query(`INSERT INTO users(name,email,"emailVerified",role) VALUES('Recepción fixture',$1,now(),'admin') RETURNING id`,[randomUUID()+"@example.invalid"])).rows[0].id;
  const token=randomUUID();await pool.query('INSERT INTO sessions("userId","sessionToken",expires) VALUES($1,$2,now()+interval \'1 hour\')',[user,token]);
  await context.addCookies([{name:"authjs.session-token",value:token,domain:"localhost",path:"/",httpOnly:true,sameSite:"Lax",secure:false}]);
  const id=randomUUID(),attemptId=randomUUID();
  await pool.query(`INSERT INTO notifications(id,kind,channel,recipient,template,payload,scheduled_for,status,attempts,max_attempts,terminal_at,last_error_code,dedupe_key)
   VALUES($1::uuid,'system_alert','email','fixture@example.invalid','system_alert',$2,now(),'unknown',5,5,now(),'ambiguous_provider_result',$1::uuid::text)`,
   [id,{notes:"PRIVATE_HEALTH_FIXTURE",insurance:"PRIVATE_INSURANCE_FIXTURE"}]);
  await pool.query(`INSERT INTO notification_attempts(id,notification_id,attempt_no,provider_attempt_no,lock_token,outcome,authorized_at,finished_at)
   VALUES($1,$2,1,1,$3,'unknown',now(),now())`,[attemptId,id,randomUUID()]);
  await pool.query("UPDATE notifications SET current_attempt_id=$2 WHERE id=$1",[id,attemptId]);
  const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto("/admin");
  await page.getByRole("link",{name:"Historial de notificaciones"}).click();
  await expect(page.getByRole("heading",{name:"Historial de notificaciones"})).toBeVisible();
  await expect(page.getByText("f•••@•••",{exact:true})).toBeVisible();
  await expect(page.getByText("ambiguous_provider_result",{exact:true})).toBeVisible();
  for(const width of [375,768,1440]){
   await page.setViewportSize({width,height:1000});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:`evidence/notifications-list-${width}.png`,fullPage:true});
  }
  await page.getByRole("combobox",{name:/^Estado/}).selectOption("unknown");
  await page.getByRole("button",{name:"Aplicar filtros"}).click();
  await page.getByRole("link",{name:/Ver detalle de/}).first().click();
  await expect(page.getByRole("heading",{name:"Detalle del aviso"})).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(/PRIVATE_HEALTH|PRIVATE_INSURANCE|fixture@example.invalid/);
  for(const width of [375,768,1440]){
   await page.setViewportSize({width,height:1000});
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.screenshot({path:`evidence/notifications-unknown-${width}.png`,fullPage:true});
  }
  await page.setViewportSize({width:375,height:1000});
  await page.getByRole("combobox",{name:/^Razón de la revisión/}).selectOption("provider_recovered");
  await page.getByRole("button",{name:"Confirmar reintento"}).click();
  expect((await pool.query("SELECT status FROM notifications WHERE id=$1",[id])).rows[0].status).toBe("unknown");
  await page.getByRole("checkbox").check();
  await page.getByRole("button",{name:"Confirmar reintento"}).focus();await page.keyboard.press("Enter");
  await expect(page.getByRole("heading",{name:"Pendiente",exact:true})).toBeVisible();
  expect((await pool.query("SELECT status,max_attempts FROM notifications WHERE id=$1",[id])).rows[0]).toEqual({status:"pending",max_attempts:10});
  expect((await pool.query("SELECT * FROM notification_attempt_events WHERE attempt_id=$1 AND type='manual_retry'",[attemptId])).rowCount).toBe(1);
  expect((await pool.query("SELECT * FROM audit_events WHERE actor_id=$1 AND action='notification.manual_retry'",[user])).rowCount).toBe(1);
  const anon=await page.request.get("/api/v1/admin/notifications",{headers:{cookie:""}});expect(anon.status()).toBe(401);
  await pool.query("UPDATE users SET role='patient' WHERE id=$1",[user]);
  const revoked=await context.request.get("/api/v1/admin/notifications");expect(revoked.status()).toBe(403);
  await page.goto("/admin/notificaciones");await expect(page).toHaveURL(/\/sin-permiso$/);
  expect(errors).toEqual([]);
 },async({migrator:pool})=>{
  await pool.query("TRUNCATE notifications,notification_attempts,notification_attempt_events,recipient_dispatch_state,integration_inbox,dispatcher_runs,api_rate_limits CASCADE");
  if(user){await pool.query("DELETE FROM audit_events WHERE actor_id=$1",[user]);await pool.query("DELETE FROM sessions WHERE \"userId\"=$1",[user]);await pool.query("DELETE FROM users WHERE id=$1",[user]);}
 });
});
