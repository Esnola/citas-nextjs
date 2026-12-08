import { describe,it,expect,vi } from "vitest";
import { readTestDatabaseConfig,assertTestDatabaseNames,testServerDatabaseEnvironment } from "./helpers/test-database";
const app="postgresql://citas_app:fixture-only@127.0.0.1:5432/clinic_test";
const migrator="postgresql://citas_migrator:fixture-only@127.0.0.1:5432/clinic_test";
const pair={TEST_DATABASE_URL:app,TEST_MIGRATION_DATABASE_URL:migrator};
describe("destructive test harness fails closed before opening pools",()=>{
 it("allows no-fixture unit mode only when both variables are absent",()=>{
  expect(readTestDatabaseConfig({})).toBeNull();
  expect(()=>readTestDatabaseConfig({TEST_DATABASE_URL:app})).toThrow();
  expect(()=>readTestDatabaseConfig({TEST_MIGRATION_DATABASE_URL:migrator})).toThrow();
  expect(()=>readTestDatabaseConfig({...pair,TEST_DATABASE_URL:""})).toThrow();
 });
 it("accepts a matching explicit test pair and normalizes default PostgreSQL port",()=>{
  const config=readTestDatabaseConfig({...pair,TEST_DATABASE_URL:app.replace(":5432","")});
  expect(config?.database).toBe("clinic_test");expect(config?.port).toBe("5432");
  expect(()=>assertTestDatabaseNames(config!,"clinic_test","clinic_test")).not.toThrow();
 });
 it.each([
  ["application production database",app.replace("clinic_test","clinic"),migrator],
  ["migration production database",app,migrator.replace("clinic_test","clinic")],
  ["different test databases",app.replace("clinic_test","other_test"),migrator],
  ["different hosts",app.replace("127.0.0.1","db.example.invalid"),migrator],
  ["different ports",app.replace("5432","5433"),migrator],
  ["query overrides",app+"?host=production.example.invalid",migrator],
  ["encoded path escape",app.replace("clinic_test","clinic%2Fother_test"),migrator],
  ["missing explicit role",app.replace("citas_app:fixture-only@",""),migrator],
 ])("rejects %s before any connection",(_label,application,migration)=>{
  expect(()=>readTestDatabaseConfig({TEST_DATABASE_URL:application,TEST_MIGRATION_DATABASE_URL:migration})).toThrow();
 });
 it.each([
  ["clinic","clinic_test"],["clinic_test","clinic"],["other_test","clinic_test"],["clinic_test","other_test"],[undefined,"clinic_test"],
 ])("rejects unexpected actual database names from either connection", (application,migration)=>{
  expect(()=>assertTestDatabaseNames(readTestDatabaseConfig(pair)!,application,migration)).toThrow();
 });
 it("forces a fixture DATABASE_URL for browser child servers, ignoring inherited production config",()=>{
  expect(testServerDatabaseEnvironment({...pair,DATABASE_URL:app.replace("clinic_test","production")})).toEqual({DATABASE_URL:app,MIGRATION_DATABASE_URL:""});
 });
 it("refuses to start a browser child without explicit fixtures even when DATABASE_URL exists",()=>{
  expect(()=>testServerDatabaseEnvironment({DATABASE_URL:app.replace("clinic_test","production")})).toThrow();
 });
 it("keeps database URLs and authentication secrets out of serializable Playwright config",async()=>{
  vi.stubEnv("TEST_DATABASE_URL",app);vi.stubEnv("TEST_MIGRATION_DATABASE_URL",migrator);
  vi.stubEnv("AUTH_SECRET","unit-only-secret-marker");
  try{
   const config=(await import("../playwright.config")).default;
   const serialized=JSON.stringify(config);
   for(const value of ["fixture-only","unit-only-secret-marker","DATABASE_URL","MIGRATION_DATABASE_URL","AUTH_SECRET"]) expect(serialized).not.toContain(value);
  }finally{vi.unstubAllEnvs();}
 });
});
