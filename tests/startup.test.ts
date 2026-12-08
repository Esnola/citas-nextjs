import { it,expect } from "vitest";
import { spawn } from "node:child_process";
it("Supported startup launcher rejects invalid env before Ready, without dumping secrets",async()=>{
 const child=spawn(process.execPath,["--experimental-strip-types","scripts/start-server.mjs","dev","--hostname","127.0.0.1","--port","3119"],{env:{...process.env,AUTH_SECRET:"",NEXT_TEST_DIST_DIR:".next-startup-test",NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","pipe","pipe"]});
 let output="";child.stdout!.on("data",x=>output+=x);child.stderr!.on("data",x=>output+=x);
 await new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>{child.kill();reject(new Error("Invalid startup did not terminate"));},20000);child.once("exit",()=>{clearTimeout(timeout);resolve();});});
 expect(output).toContain("Invalid server configuration: AUTH_SECRET");
 expect(output).not.toMatch(/\bReady\b/);
 for(const value of [process.env.AUTH_SECRET,new URL(process.env.TEST_DATABASE_URL??"postgresql://citas_app:fixture-only@localhost/clinic_test").password].filter(Boolean))expect(output).not.toContain(value);
},25000);
