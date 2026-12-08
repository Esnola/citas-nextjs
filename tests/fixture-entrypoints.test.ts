import { beforeEach,afterEach,it,expect,vi } from "vitest";
import { EventEmitter } from "node:events";
const mocks=vi.hoisted(()=>({
 role:"citas_app",failure:false,queries:[] as string[],browser:[] as {name:string;run:(args:unknown)=>Promise<void>}[],
 before:[] as (()=>Promise<void>)[],after:[] as (()=>Promise<void>)[],each:[] as (()=>Promise<void>)[],
 end:vi.fn(),migrate:vi.fn(),seed:vi.fn(),spawn:vi.fn(),
}));
vi.mock("pg",()=>({Pool:class{
 role:string;
 constructor(config:{connectionString:string}){this.role=new URL(config.connectionString).username;}
 async query(sql:string){
  mocks.queries.push(sql);
  if(sql!=="SELECT current_database() AS name")throw new Error("Regression trapped an unauthorized write; no real database exists");
  if(this.role===mocks.role&&mocks.failure)throw new Error("fixture connection rejected");
  return {rows:[{name:this.role===mocks.role?"other_test":"clinic_test"}]};
 }
 async end(){mocks.end();}
}}));
vi.mock("@playwright/test",()=>({test:Object.assign((name:string,run:(args:unknown)=>Promise<void>)=>mocks.browser.push({name,run}),{setTimeout(){}}),expect:vi.fn()}));
vi.mock("../db/runner",()=>({migrate:async()=>{mocks.migrate();throw new Error("Regression trapped migrate");}}));
vi.mock("../db/seeds",()=>({seed:async()=>{mocks.seed();}}));
vi.mock("node:child_process",()=>({spawn:(...args:unknown[])=>{mocks.spawn(...args);return new EventEmitter();}}));
beforeEach(()=>{
 vi.resetModules();vi.clearAllMocks();mocks.queries=[];mocks.browser=[];mocks.before=[];mocks.after=[];mocks.each=[];
 vi.stubEnv("TEST_DATABASE_URL","postgresql://citas_app:fixture-only@127.0.0.1:5432/clinic_test");
 vi.stubEnv("TEST_MIGRATION_DATABASE_URL","postgresql://citas_migrator:fixture-only@127.0.0.1:5432/clinic_test");
});
afterEach(()=>{vi.doUnmock("vitest");vi.unstubAllEnvs();});
function noWrites(){
 expect(mocks.queries.every(sql=>sql==="SELECT current_database() AS name")).toBe(true);
 expect(mocks.migrate.mock.calls.length).toBe(0);expect(mocks.seed.mock.calls.length).toBe(0);expect(mocks.spawn.mock.calls.length).toBe(0);
}
for(const role of ["citas_app","citas_migrator"])for(const failure of [false,true]){
 const label=`${role} ${failure?"connection failure":"actual database mismatch"}`;
 it(`browser fixture bodies AND finally cleanup refuse writes: ${label}`,async()=>{
  mocks.role=role;mocks.failure=failure;
  await import("../e2e/booking.spec");
  const writers=mocks.browser.filter(x=>/375px keyboard|slot lost/.test(x.name));expect(writers).toHaveLength(2);
  for(const writer of writers)await expect(writer.run({page:{},context:{}})).rejects.toThrow();
  noWrites();expect(mocks.end).toHaveBeenCalledTimes(4);
 });
 it(`HTTP beforeAll/beforeEach/afterAll authorize no mutation: ${label}`,async()=>{
  mocks.role=role;mocks.failure=failure;
  const describe=Object.assign((_name:string,run:()=>void)=>run(),{skip:()=>{}});
  vi.doMock("vitest",()=>({describe,it:()=>{},expect,beforeAll:(fn:()=>Promise<void>)=>mocks.before.push(fn),beforeEach:(fn:()=>Promise<void>)=>mocks.each.push(fn),afterAll:(fn:()=>Promise<void>)=>mocks.after.push(fn)}));
  await import("./booking-http.test");
  for(const before of mocks.before)await expect(before()).rejects.toThrow();
  for(const each of mocks.each)await expect(each()).rejects.toThrow();
  for(const after of mocks.after)await after().catch(()=>undefined);
  noWrites();expect(mocks.end).toHaveBeenCalledTimes(2);
 });

 it(`globalSetup refuses migrate and seed: ${label}`,async()=>{
  mocks.role=role;mocks.failure=failure;
  const {default:setup}=await import("../e2e/preflight");await expect(setup()).rejects.toThrow();
  noWrites();expect(mocks.end).toHaveBeenCalledTimes(2);
 });
 it(`account browser fixture checks both roles before identity creation: ${label}`,async()=>{
  mocks.role=role;mocks.failure=failure;
  await import("../e2e/access.spec");
  const writer=mocks.browser.find(x=>x.name.startsWith("database session fixture"))!;
  await expect(writer.run({page:{},context:{}})).rejects.toThrow();noWrites();expect(mocks.end).toHaveBeenCalledTimes(2);
 });
 it(`child launcher checks both actual names before spawn: ${label}`,async()=>{
  mocks.role=role;mocks.failure=failure;
  const launcher:Record<string,unknown>=await import("../scripts/test-next");
  if(typeof launcher.launchTestNext==="function")await expect((launcher.launchTestNext as (env:NodeJS.ProcessEnv)=>Promise<unknown>)(process.env)).rejects.toThrow();
  noWrites();expect(mocks.end).toHaveBeenCalledTimes(2);
 });
}

it("authorized lifecycle permits work/cleanup once, closes both and rejects use after close",async()=>{
 mocks.role="";mocks.failure=false;
 const {fixtureLifecycle}=await import("./helpers/fixture-lifecycle");
 const lifecycle=fixtureLifecycle(process.env);
 expect(()=>lifecycle.require()).toThrow();
 const databases=await lifecycle.open();
 expect(lifecycle.require()).toBe(databases);
 await expect(lifecycle.open()).rejects.toThrow("already open");
 const cleanup=vi.fn(async(db:unknown)=>{expect(db).toBe(databases);});
 await lifecycle.close(cleanup);await lifecycle.close(cleanup);
 expect(cleanup).toHaveBeenCalledTimes(1);expect(mocks.end).toHaveBeenCalledTimes(2);
 expect(()=>lifecycle.require()).toThrow();
});
it("authorized cleanup failure still closes both pools and revokes authorization",async()=>{
 mocks.role="";mocks.failure=false;
 const {fixtureLifecycle}=await import("./helpers/fixture-lifecycle");
 const lifecycle=fixtureLifecycle(process.env);await lifecycle.open();
 await expect(lifecycle.close(async()=>{throw new Error("cleanup failed");})).rejects.toThrow("cleanup failed");
 expect(mocks.end).toHaveBeenCalledTimes(2);expect(()=>lifecycle.require()).toThrow();
});
it("authorized work failure still performs cleanup and closes both pools",async()=>{
 mocks.role="";mocks.failure=false;
 const {withTestFixtures}=await import("./helpers/fixture-lifecycle");const cleanup=vi.fn(async()=>{});
 await expect(withTestFixtures(process.env,async()=>{throw new Error("work failed");},cleanup)).rejects.toThrow("work failed");
 expect(cleanup).toHaveBeenCalledTimes(1);expect(mocks.end).toHaveBeenCalledTimes(2);
});
