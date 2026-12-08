import { describe,it,expect,beforeAll,afterAll } from "vitest";
import type { Pool } from "pg";
import { mkdtemp,cp,readFile,writeFile,rm,readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { migrate } from "../db/runner";
import { seed } from "../db/seeds";
import { identityAdapter } from "../src/server/identity/adapter";
import { consumeMagicLinkQuota } from "../src/server/identity/rate-limit";
import { readTestDatabaseConfig,openTestDatabases } from "./helpers/test-database";
const configuration=readTestDatabaseConfig(process.env);
const integration=configuration ? describe : describe.skip;
integration("PostgreSQL integration (isolated database only)",()=>{
 let migrator:Pool;
 let app:Pool;
 beforeAll(async()=>{
  const databases=await openTestDatabases(process.env);
  migrator=databases.migrator;app=databases.app;
  await migrate(migrator,path.resolve("db/migrations"));await seed(migrator);
 });
 afterAll(async()=>{await Promise.all([migrator?.end(),app?.end()]);});
 it("repeats seeds/migrations without overwriting configured values",async()=>{
  await migrator.query("UPDATE app_settings SET clinic_name='Integration fixture' WHERE id=1");
  await Promise.all([migrate(migrator,path.resolve("db/migrations")),migrate(migrator,path.resolve("db/migrations"))]);
  await seed(migrator);await seed(migrator);
  expect((await app.query("SELECT * FROM resources")).rows).toHaveLength(1);
  const rules=(await app.query("SELECT weekday,start_time,end_time FROM availability_rules ORDER BY weekday,start_time")).rows;
  expect(rules).toEqual([
   ...[1,2,3,4,5].flatMap(weekday=>[
    {weekday,start_time:"09:00:00",end_time:"13:00:00"},
    {weekday,start_time:"15:00:00",end_time:"19:00:00"},
   ]),{weekday:6,start_time:"09:00:00",end_time:"13:00:00"},
  ]);
  const settings=(await app.query("SELECT * FROM app_settings")).rows[0];
  expect(settings.appointment_duration_minutes).toBe(30);
  expect(settings.clinic_name).toBe("Integration fixture");
  expect(settings.reminder_offsets_minutes).toEqual([120,1440,10080]);
  expect((await app.query("SELECT channel,active,normalized_value FROM clinic_contacts ORDER BY channel")).rows).toEqual([
   {channel:"email",active:false,normalized_value:null},{channel:"whatsapp",active:false,normalized_value:null},
  ]);
 });
 it("rejects checksum changes, rolls back a failed migration",async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),"citas-migrations-"));
  try{
   await cp("db/migrations",dir,{recursive:true});
   const file=path.join(dir,"001_identity.sql");
   const original=await readFile(file,"utf8");
   await writeFile(file,original+"\n-- tamper\n");
   await expect(migrate(migrator,dir)).rejects.toThrow("checksum mismatch");
   await writeFile(file,original);
   await writeFile(path.join(dir,"999_failure.sql"),"CREATE TABLE rollback_probe(id integer); SELECT missing_column;");
   await expect(migrate(migrator,dir)).rejects.toThrow();
   expect((await migrator.query("SELECT to_regclass('rollback_probe') AS name")).rows[0].name).toBeNull();
   expect((await migrator.query("SELECT * FROM schema_migrations")).rows).toHaveLength((await readdir("db/migrations")).filter(name=>name.endsWith(".sql")).length);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
 it("app identity has no DDL, no history deletion/update and no migration rights",async()=>{
  for(const sql of ["CREATE TABLE forbidden(id integer)","CREATE TEMP TABLE forbidden_temp(id integer)","DELETE FROM audit_events","UPDATE audit_events SET action='tamper'","DELETE FROM users","SELECT * FROM schema_migrations","DROP TABLE resources"]) await expect(app.query(sql)).rejects.toThrow();
  const r=(await app.query("SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0];
  expect(Object.values(r)).toEqual([false,false,false,false]);
 });
 it("enforces scheduling configuration constraints",async()=>{
  await expect(migrator.query("UPDATE app_settings SET reminder_offsets_minutes='{1440}'")).rejects.toThrow();
  await expect(migrator.query("UPDATE app_settings SET reminder_offsets_minutes='{120,120}'")).rejects.toThrow();
  await expect(migrator.query("UPDATE app_settings SET timezone='not/a-zone'")).rejects.toThrow();
  await expect(migrator.query("UPDATE clinic_contacts SET active=true")).rejects.toThrow();
  await expect(migrator.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) SELECT id,1,'10:00','11:00' FROM resources")).rejects.toThrow();
  await expect(migrator.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) SELECT id,0,'14:00:01','15:00' FROM resources")).rejects.toThrow();
 });
 it("matches real pg-adapter users, token consumption and DB sessions with string IDs",async()=>{
  const adapter=identityAdapter(app);
  const email=`${randomUUID()}@example.invalid`;
  const user=await adapter.createUser!({id:"ignored",email:email.toUpperCase(),name:null,image:null,emailVerified:new Date()});
  expect(typeof user.id).toBe("string");
  expect(user.email).toBe(email);
  expect((await app.query("SELECT role FROM users WHERE id=$1",[user.id])).rows[0].role).toBe("patient");
  const updated=await adapter.updateUser!({id:user.id,name:"Fixture"});
  expect(updated.id).toBe(user.id);
  const timestamps=(await app.query("SELECT created_at,updated_at FROM users WHERE id=$1",[user.id])).rows[0];
  expect(timestamps.updated_at.valueOf()).toBeGreaterThanOrEqual(timestamps.created_at.valueOf());
  const token=randomUUID();const expires=new Date(Date.now()+86400000);
  await adapter.createVerificationToken!({identifier:email,token,expires});
  const consumed=await Promise.all(Array.from({length:10},()=>adapter.useVerificationToken!({identifier:email,token})));
  expect(consumed.filter(Boolean)).toHaveLength(1);
  const sessionToken=randomUUID();
  const session=await adapter.createSession!({userId:user.id,sessionToken,expires});
  expect(session.userId).toBe(user.id);
  expect((await adapter.getSessionAndUser!(sessionToken))?.user.id).toBe(user.id);
  const next=new Date(Date.now()+10000);
  expect((await adapter.updateSession!({sessionToken,expires:next}))?.expires).toEqual(next);
  await adapter.deleteSession!(sessionToken);
  expect(await adapter.getSessionAndUser!(sessionToken)).toBeNull();
 });
 it("operator CLI refuses unverified or missing accounts; promotes idempotently with audit",async()=>{
  const email=`operator-${randomUUID()}@example.invalid`;
  const user=(await migrator.query("INSERT INTO users(email) VALUES($1) RETURNING id",[email])).rows[0];
  const run=promisify(execFile);
  const args=["node_modules/tsx/dist/cli.mjs","scripts/admin-promote.ts",email,"--confirm-verified-admin"];
  const options={env:{...process.env,MIGRATION_DATABASE_URL:configuration!.migratorUrl,DATABASE_TLS_MODE:"disable"}};
  await expect(run(process.execPath,args,options)).rejects.toThrow();
  expect((await app.query("SELECT role FROM users WHERE id=$1",[user.id])).rows[0].role).toBe("patient");
  await migrator.query('UPDATE users SET "emailVerified"=now() WHERE id=$1',[user.id]);
  await run(process.execPath,args,options);await run(process.execPath,args,options);
  expect((await app.query("SELECT role FROM users WHERE id=$1",[user.id])).rows[0].role).toBe("admin");
  expect((await app.query("SELECT * FROM audit_events WHERE action='role.promoted' AND entity_id=$1",[String(user.id)])).rowCount).toBe(1);
 });
 it("shares a 3/15min quota by IP and normalized email under concurrency",async()=>{
  const unique=randomUUID();const secret=randomUUID();
  const results=await Promise.all(Array.from({length:10},()=>consumeMagicLinkQuota(app,unique,`${unique}@example.invalid`,secret)));
  expect(results.filter(Boolean)).toHaveLength(3);
  expect(await consumeMagicLinkQuota(app,unique,"different@example.invalid",secret)).toBe(false);
  expect(await consumeMagicLinkQuota(app,"different-ip",`${unique}@example.invalid`,secret)).toBe(false);
  await migrator.query("UPDATE auth_rate_limits SET window_start=now()-interval '16 minutes'");
  expect(await consumeMagicLinkQuota(app,unique,`${unique}@example.invalid`,secret)).toBe(true);
 });
});
