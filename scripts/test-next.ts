import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { withTestFixtures } from "../tests/helpers/fixture-lifecycle";
import { testNotificationEnvironment } from "../tests/helpers/test-notifications";
export async function launchTestNext(environment:NodeJS.ProcessEnv){
 const config=await withTestFixtures(environment,async databases=>databases.config);
 // Real dual-role DB probes above are mandatory even without Playwright globalSetup.
 // Sensitive values go only into the child, never serializable Playwright config.
 const child=spawn(process.execPath,["--experimental-strip-types","scripts/start-server.mjs","dev","--hostname","127.0.0.1","--port","3110"],{env:{...environment,...testNotificationEnvironment(),DATABASE_URL:config.appUrl,MIGRATION_DATABASE_URL:""},stdio:"inherit"});
 for(const signal of ["SIGTERM","SIGINT"] as const)process.on(signal,()=>child.kill(signal));
 child.on("exit",code=>process.exit(code??1));
 return child;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 launchTestNext(process.env).catch(()=>{console.error("Test server preflight refused unsafe or unavailable databases. No server started.");process.exitCode=1;});
}
