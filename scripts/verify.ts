import { spawnSync } from "node:child_process";
import { mkdirSync,readFileSync,writeFileSync } from "node:fs";
import { openTestDatabases } from "../tests/helpers/test-database";
async function main(){
 const databases=await openTestDatabases(process.env);
 await Promise.all([databases.app.end(),databases.migrator.end()]);
 mkdirSync("evidence/checks",{recursive:true});
 const commands=[
  ["lint",["pnpm","lint"]],["typecheck",["pnpm","typecheck"]],
  ["test",["pnpm","test","--reporter=default","--reporter=json","--outputFile.json=evidence/unit-results.json"]],
  ["build",["pnpm","build"]],["e2e",["pnpm","test:e2e"]],
  ["audit-all",["pnpm","audit","--json"]],["audit-prod",["pnpm","audit","--prod","--json"]],
 ] as const;
 const results:Record<string,number|null>={};
 for(const [name,command] of commands){
  const result=spawnSync(command[0],command.slice(1),{env:{...process.env,...(name==="build"?{AUTH_URL:"https://fixture.invalid"}:{})},encoding:"utf8"});
  writeFileSync(`evidence/checks/${name}.log`,(result.stdout??"")+(result.stderr??""));
  results[name]=result.status;console.log(`${name}: ${result.status===0?"PASS":"FAIL"}`);
  writeFileSync("evidence/check-results.json",JSON.stringify(results,null,2));
  if(result.status!==0)throw new Error(`Verification failed: ${name}`);
 }
 const unit=JSON.parse(readFileSync("evidence/unit-results.json","utf8"));
 if(unit.numPendingTests!==0||unit.numFailedTests!==0)throw new Error("No skipped/failing unit or integration tests allowed in phase verification");
 const browser=JSON.parse(readFileSync("evidence/e2e-results.json","utf8"));
 if(browser.stats?.skipped!==0||browser.stats?.unexpected!==0)throw new Error("No skipped/failing browser tests allowed");
 console.log(`Verified: ${unit.numPassedTests} unit/integration tests; ${browser.stats.expected} browser tests, zero omissions`);
}
main().catch(()=>{console.error("Verification refused or failed. Inspect evidence/check-results.json; never substitute a production database.");process.exitCode=1;});
