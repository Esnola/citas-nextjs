import { Pool } from "pg";
export type TestDatabaseEnvironment=Record<string,string|undefined>;
export type TestDatabaseConfig={appUrl:string;migratorUrl:string;database:string;host:string;port:string};
const testName=/^[a-z][a-z0-9_]*_test$/;
function unsafeConfiguration():never{
 throw new Error("Unsafe test database configuration: explicit matching *_test databases and dedicated roles are required");
}
function parseUrl(value:string|undefined,role:string){
 if(!value?.trim()) return unsafeConfiguration();
 const url=new URL(value);
 const database=decodeURIComponent(url.pathname.slice(1));
 const port=url.port || "5432";
 if(!["postgres:","postgresql:"].includes(url.protocol) || !url.hostname || url.search || url.hash ||
   decodeURIComponent(url.username)!==role || !testName.test(database) ||
   !/^\d+$/.test(port) || Number(port)<1 || Number(port)>65535) return unsafeConfiguration();
 return {database,host:url.hostname.toLowerCase(),port:String(Number(port))};
}
export function readTestDatabaseConfig(environment:TestDatabaseEnvironment):TestDatabaseConfig|null{
 const {TEST_DATABASE_URL:appUrl,TEST_MIGRATION_DATABASE_URL:migratorUrl}=environment;
 if(appUrl===undefined && migratorUrl===undefined) return null;
 try{
  const app=parseUrl(appUrl,"citas_app");
  const migrator=parseUrl(migratorUrl,"citas_migrator");
  if(app.database!==migrator.database || app.host!==migrator.host || app.port!==migrator.port) return unsafeConfiguration();
  return {appUrl:appUrl!,migratorUrl:migratorUrl!,...app};
 }catch{
  // Never propagate URL parser or connection errors containing input/credentials.
  return unsafeConfiguration();
 }
}
export function requireTestDatabaseConfig(environment:TestDatabaseEnvironment):TestDatabaseConfig{
 return readTestDatabaseConfig(environment) ?? unsafeConfiguration();
}
export function assertTestDatabaseNames(config:TestDatabaseConfig,appName:unknown,migratorName:unknown){
 if(appName!==config.database || migratorName!==config.database ||
   typeof appName!=="string" || !testName.test(appName) ||
   typeof migratorName!=="string" || !testName.test(migratorName)) {
  throw new Error("Test database preflight refused mismatched or non-test database names");
 }
}
export function testServerDatabaseEnvironment(environment:TestDatabaseEnvironment){
 const config=requireTestDatabaseConfig(environment);
 // Force the child's runtime DB; never fall back to an inherited DATABASE_URL.
 return {DATABASE_URL:config.appUrl,MIGRATION_DATABASE_URL:""};
}
export async function openTestDatabases(environment:TestDatabaseEnvironment){
 // Validate BOTH explicit URLs before constructing either pool.
 const config=requireTestDatabaseConfig(environment);
 const app=new Pool({connectionString:config.appUrl,max:10,statement_timeout:10000,connectionTimeoutMillis:5000});
 const migrator=new Pool({connectionString:config.migratorUrl,max:4,statement_timeout:10000,connectionTimeoutMillis:5000});
 try{
  // Only read-only probes may precede this check. No migrate/seed/fixture yet.
  const [application,migration]=await Promise.all([
   app.query<{name:string}>("SELECT current_database() AS name"),
   migrator.query<{name:string}>("SELECT current_database() AS name"),
  ]);
  assertTestDatabaseNames(config,application.rows[0]?.name,migration.rows[0]?.name);
  return {config,app,migrator};
 }catch{
  await Promise.allSettled([app.end(),migrator.end()]);
  throw new Error("Test database preflight failed; no migration, seed or fixture was authorized");
 }
}
