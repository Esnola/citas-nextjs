import { defineConfig } from "@playwright/test";
import { assertTestDatabases } from "./tests/test-database";
const urls=assertTestDatabases();
if(!urls)throw new Error("E2E requires both TEST database URLs, never inherited DATABASE_URL");
export default defineConfig({
 testDir:"./e2e",fullyParallel:false,workers:1,globalSetup:"./e2e/preflight.ts",
 reporter:[["list"],["json",{outputFile:"evidence/e2e-results.json"}]],
 use:{baseURL:"http://localhost:3110",browserName:"chromium",trace:"retain-on-failure"},
 webServer:{
  command:"node --import tsx scripts/test-next.ts",url:"http://localhost:3110",reuseExistingServer:false,
  env:{AUTH_URL:"http://localhost:3110",AUTH_EMAIL_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1",NEXT_TEST_DIST_DIR:".next-e2e"},
 },
});
