import { openTestDatabases,type TestDatabaseEnvironment } from "./test-database";
type Databases=Awaited<ReturnType<typeof openTestDatabases>>;
export function fixtureLifecycle(environment:TestDatabaseEnvironment){
 let authorized:Databases|undefined;
 return {
  async open(){
   if(authorized)throw new Error("Fixture lifecycle already open");
   // No pool escapes this helper unless BOTH actual databases matched the safe URL pair.
   const databases=await openTestDatabases(environment);
   authorized=databases;
   return databases;
  },
  require(){
   if(!authorized)throw new Error("Fixture lifecycle has no authorized database");
   return authorized;
  },
  async close(cleanup?:(databases:Databases)=>Promise<void>){
   const databases=authorized;authorized=undefined;
   if(!databases)return;
   try{if(cleanup)await cleanup(databases);}
   finally{await Promise.allSettled([databases.app.end(),databases.migrator.end()]);}
  },
 };
}
export async function withTestFixtures<T>(
 environment:TestDatabaseEnvironment,
 work:(databases:Databases)=>Promise<T>,
 cleanup?:(databases:Databases)=>Promise<void>,
){
 const lifecycle=fixtureLifecycle(environment);
 try{return await work(await lifecycle.open());}
 finally{await lifecycle.close(cleanup);}
}
