import type { Pool } from "pg";
import { readTestDatabaseConfig,requireTestDatabaseConfig,assertTestDatabaseNames } from "./helpers/test-database";
// Phase2 adapter uses the exact security-reviewed F1 URL policy, not a second one.
export function assertTestDatabases(){
 const config=readTestDatabaseConfig(process.env);
 return config?{app:config.appUrl,migrator:config.migratorUrl}:null;
}
export async function assertConnectedTestDatabases(...pools:Pool[]){
 const config=requireTestDatabaseConfig(process.env);
 const names=await Promise.all(pools.map(async pool=>(await pool.query<{name:string}>("SELECT current_database() AS name")).rows[0]?.name));
 for(const name of names)assertTestDatabaseNames(config,name,name);
}
