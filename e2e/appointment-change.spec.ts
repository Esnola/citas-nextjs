import { test,expect } from "@playwright/test";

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
