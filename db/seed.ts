import { migrationPool } from "./connection";
import { seed } from "./seeds";
async function main(){const pool=migrationPool();try{await seed(pool);console.log("Initial data ensured. Existing configuration preserved; no messages sent.");}finally{await pool.end();}}
main().catch(()=>{console.error("Seed failed. Verify migration identity and apply migrations first.");process.exitCode=1;});
