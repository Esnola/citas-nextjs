import path from "node:path";
import { migrate } from "./runner";
import { migrationPool } from "./connection";
async function main(){
  const pool=migrationPool();
  try{await migrate(pool,path.resolve("db/migrations"));console.log("Migrations applied and checksums verified.");}
  finally{await pool.end();}
}
main().catch(()=>{console.error("Migration failed. Verify migration identity, runtime privileges (no database TEMP/CREATE or schema CREATE), DBA-provisioned btree_gist and pgcrypto (never elevate citas_app), immutable checksums and connectivity. No credentials logged.");process.exitCode=1;});
