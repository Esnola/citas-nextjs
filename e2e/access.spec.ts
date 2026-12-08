import { test,expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { openTestDatabases } from "../tests/helpers/test-database";
for(const viewport of [{width:375,height:812},{width:768,height:1024},{width:1440,height:1000}]) {
 test(`public foundation and disabled access ${viewport.width}px`,async({page})=>{
  await page.setViewportSize(viewport);
  await page.goto("/");
  await expect(page.getByRole("heading",{level:1})).toContainText("Elige cuándo");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`evidence/home-${viewport.width}.png`,fullPage:true});
  await page.goto("/login");
  await expect(page.getByRole("heading",{name:"Accede con tu correo"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Solicitar enlace"})).toBeDisabled();
  await expect(page.getByLabel("Correo electrónico")).toBeDisabled();
  await expect(page.getByRole("status")).toContainText("No se enviará ningún correo");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`evidence/access-${viewport.width}.png`,fullPage:true});
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/acceso$/);
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link",{name:"Saltar al contenido"})).toBeFocused();
 });
}
test("database session fixture can open account and close session with the real UI (no email)",async({page,context})=>{
 const databases=await openTestDatabases(process.env);
 const pool=databases.app;
 try{
  const user=(await pool.query('INSERT INTO users(email,"emailVerified") VALUES($1,now()) RETURNING id',[`browser-${randomUUID()}@example.invalid`])).rows[0];
  const token=randomUUID();
  await pool.query('INSERT INTO sessions("userId","sessionToken",expires) VALUES($1,$2,now()+interval \'1 hour\')',[user.id,token]);
  await context.addCookies([{name:"authjs.session-token",value:token,domain:"localhost",path:"/",httpOnly:true,sameSite:"Lax",secure:false}]);
  await page.goto("/cuenta");
  await expect(page.getByRole("heading",{name:"Tu cuenta"})).toBeVisible();
  await page.screenshot({path:"evidence/account-session-fixture.png",fullPage:true});
  await page.getByRole("button",{name:"Cerrar sesión"}).click();
  await expect(page).toHaveURL("http://localhost:3110/");
  expect((await pool.query('SELECT id FROM sessions WHERE "sessionToken"=$1',[token])).rowCount).toBe(0);
  await page.goto("/cuenta");
  await expect(page).toHaveURL(/\/acceso$/);
 }finally{await Promise.all([pool.end(),databases.migrator.end()]);}
});
