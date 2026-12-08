import { beforeAll,afterAll,it,expect,describe } from "vitest";
import { spawn,type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createHash,randomUUID } from "node:crypto";
import type { Pool } from "pg";
import path from "node:path";
import { migrate } from "../db/runner";
import { seed } from "../db/seeds";
import { readTestDatabaseConfig,openTestDatabases } from "./helpers/test-database";
import { testNotificationEnvironment } from "./helpers/test-notifications";
const configuration=readTestDatabaseConfig(process.env);
const integration=configuration ? describe : describe.skip;
integration("HTTP security with Auth.js and isolated PostgreSQL (no SMTP sends)",()=>{
 let server:ChildProcess;let sessionCookie="";let adminId:number;
 const base="http://localhost:3107";const secret=randomUUID()+randomUUID();
 const adminEmail=`admin-${randomUUID()}@example.invalid`;
 let migrator:Pool;let application:Pool;
 async function start(enabled:boolean,databaseUrl=configuration!.appUrl){
  server=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3107"],{
   env:{...process.env,...testNotificationEnvironment(),NODE_ENV:"development",DATABASE_URL:databaseUrl,AUTH_URL:base,AUTH_SECRET:secret,AUTH_EMAIL_ENABLED:String(enabled),
    SMTP_HOST:"127.0.0.1",SMTP_PORT:"1",SMTP_USER:"fixture",SMTP_PASSWORD:randomUUID(),SMTP_FROM:"fixture@example.invalid",ADMIN_EMAILS:adminEmail,NEXT_TELEMETRY_DISABLED:"1",NEXT_TEST_DIST_DIR:".next-http"},
   stdio:["ignore","pipe","pipe"],
  });
  await new Promise<void>((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(new Error("Next server did not become ready")),25000);
   server.stdout!.on("data",chunk=>{if(String(chunk).includes("Ready")){clearTimeout(timeout);resolve();}});
   server.once("exit",()=>{clearTimeout(timeout);reject(new Error("Next server exited early"));});
  });
 }
 async function stop(){if(server && server.exitCode===null){server.kill("SIGTERM");await once(server,"exit");}}
 async function token(email:string,expires:Date){
  const raw=randomUUID();const hash=createHash("sha256").update(raw+secret).digest("hex");
  await migrator.query("INSERT INTO verification_token(identifier,token,expires) VALUES($1,$2,$3)",[email,hash,expires]);
  return `${base}/api/auth/callback/nodemailer?`+new URLSearchParams({email,token:raw,callbackUrl:base+"/cuenta"});
 }
 beforeAll(async()=>{
  const databases=await openTestDatabases(process.env);
  migrator=databases.migrator;application=databases.app;
  await migrate(migrator,path.resolve("db/migrations"));await seed(migrator);
  await start(false);
 });
 afterAll(async()=>{await stop();await Promise.all([migrator?.end(),application?.end()]);});
 it("exposes minimal health; redirects protected pages and guards APIs",async()=>{
  const health=await fetch(base+"/api/health");expect(health.status).toBe(200);expect(await health.json()).toEqual({status:"ok"});
  for(const route of ["/api/v1/me","/api/v1/admin/status"]) expect((await fetch(base+route)).status).toBe(401);
  for(const route of ["/cuenta","/admin"]){const r=await fetch(base+route,{redirect:"manual"});expect(r.status).toBe(307);expect(r.headers.get("location")).toContain("/acceso");}
  const off=await fetch(base+"/api/auth/signin/nodemailer",{method:"POST",headers:{origin:base,"content-type":"application/x-www-form-urlencoded"},body:"email=fixture%40example.invalid"});
  expect(off.status).toBe(503);
 });
 it("rejects expired magic links and consumes a valid token once, promoting only verified allowlisted accounts",async()=>{
  const expired=await fetch(await token(adminEmail,new Date(Date.now()-1000)),{redirect:"manual"});
  expect(expired.headers.get("location")).toContain("error=Verification");
  expect((await migrator.query("SELECT id FROM users WHERE email=$1",[adminEmail])).rowCount).toBe(0);
  const url=await token(adminEmail,new Date(Date.now()+86400000));
  const valid=await fetch(url,{redirect:"manual"});
  expect(valid.status).toBe(302);expect(valid.headers.get("location")).toBe(base+"/cuenta");
  const cookie=valid.headers.getSetCookie().find(c=>c.startsWith("authjs.session-token="));
  expect(cookie).toContain("HttpOnly");expect(cookie).toContain("SameSite=Lax");
  sessionCookie=cookie!.split(";")[0];
  const row=(await migrator.query('SELECT id,role,"emailVerified" FROM users WHERE email=$1',[adminEmail])).rows[0];
  expect(row.role).toBe("admin");expect(row.emailVerified).toBeInstanceOf(Date);adminId=row.id;
  expect((await migrator.query("SELECT * FROM audit_events WHERE entity_id=$1 AND action='role.promoted'",[String(adminId)])).rowCount).toBe(1);
  const reused=await fetch(url,{redirect:"manual"});expect(reused.headers.get("location")).toContain("error=Verification");
 });
 it("uses current server role on page and API, string IDs and no public role escalation",async()=>{
  const headers={cookie:sessionCookie};
  const sessionResponse=await fetch(base+"/api/auth/session",{headers});
  const publicSession=await sessionResponse.json();
  expect(Object.keys(publicSession).sort()).toEqual(["expires","user"]);
  expect(Object.keys(publicSession.user).sort()).toEqual(["email","id","image","isEmailVerified","name","role"]);
  expect(publicSession.user.id).toBe(String(adminId));
  expect(JSON.stringify(publicSession)).not.toContain(sessionCookie.split("=")[1]);
  expect(sessionResponse.headers.get("cache-control")).toContain("no-store");
  expect((await fetch(base+"/admin",{headers,redirect:"manual"})).status).toBe(200);
  expect((await fetch(base+"/api/v1/admin/status",{headers})).status).toBe(200);
  const me=await (await fetch(base+"/api/v1/me",{headers})).json();expect(me).toEqual({id:String(adminId),role:"admin"});
  const other=(await migrator.query("INSERT INTO users(email) VALUES($1) RETURNING id",[`other-${randomUUID()}@example.invalid`])).rows[0];
  const self=await (await fetch(base+`/api/v1/me?userId=${other.id}`,{headers})).json();
  expect(self.id).toBe(String(adminId));
  await migrator.query("UPDATE users SET role='patient' WHERE id=$1",[adminId]);
  expect((await fetch(base+"/api/v1/admin/status",{headers})).status).toBe(403);
  const page=await fetch(base+"/admin",{headers,redirect:"manual"});expect(page.headers.get("location")).toContain("/sin-permiso");
  expect((await fetch(base+"/api/v1/me",{method:"PATCH",headers:{...headers,origin:base,"content-type":"application/json"},body:JSON.stringify({role:"admin"})})).status).toBe(405);
  await migrator.query('DELETE FROM sessions WHERE "userId"=$1',[adminId]);
  expect((await fetch(base+"/api/v1/me",{headers})).status).toBe(401);
 });
 it("enforces foreign Origin, body size, native CSRF and shared HTTP quota without sending mail",async()=>{
  await stop();await start(true);
  const endpoint=base+"/api/auth/signin/nodemailer";
  const post=(body:string,origin=base,headers:Record<string,string>={})=>fetch(endpoint,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",origin,...headers},body,redirect:"manual"});
  expect((await post("email=fixture%40example.invalid","https://evil.invalid")).status).toBe(403);
  expect((await post("x".repeat(5000))).status).toBe(413);
  expect((await post("email=fixture%40example.invalid&role=admin")).status).toBe(422);
  const csrf=await fetch(base+"/api/auth/csrf");const {csrfToken}=await csrf.json();
  const cookies=csrf.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
  const email=`quota-${randomUUID()}@example.invalid`;
  // Missing/incorrect CSRF never creates a token. Quota attempts are counted before CSRF.
  const missing=await post(new URLSearchParams({email}).toString(),base,{cookie:cookies});
  expect(missing.headers.get("location")).toContain("MissingCSRF");
  expect((await migrator.query("SELECT * FROM verification_token WHERE identifier=$1",[email])).rowCount).toBe(0);
  // SMTP port 1 on loopback is intentionally closed. No email is sent or claimed sent.
  for(let i=0;i<2;i++) await post(new URLSearchParams({email,csrfToken}).toString(),base,{cookie:cookies});
  const limited=await post(new URLSearchParams({email,csrfToken}).toString(),base,{cookie:cookies});
  expect(limited.status).toBe(429);expect(limited.headers.get("retry-after")).toBe("900");
 });
 it("returns only status=unavailable and 503 when PostgreSQL cannot be reached",async()=>{
  await stop();
  const unavailable=new URL(configuration!.appUrl);unavailable.port="1";
  await start(false,unavailable.toString());
  const response=await fetch(base+"/api/health");
  expect(response.status).toBe(503);expect(await response.json()).toEqual({status:"unavailable"});
 });
});
