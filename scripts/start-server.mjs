import { spawn } from "node:child_process";
import nextEnv from "@next/env";
import { envSchema } from "../src/server/env-schema.ts";
const args=process.argv.slice(2);
if(!["dev","start"].includes(args[0])){console.error("Use dev or start.");process.exit(1);}
nextEnv.loadEnvConfig(process.cwd(),args[0]==="dev");
const validated=envSchema.safeParse(process.env);
if(!validated.success){
 console.error(`Invalid server configuration: ${validated.error.issues.map(i=>i.path.join(".")).join(", ")}`);
 process.exit(1);
}
const child=spawn(process.execPath,["node_modules/next/dist/bin/next",...args],{stdio:"inherit"});
for(const signal of ["SIGTERM","SIGINT"])process.on(signal,()=>child.kill(signal));
child.once("error",()=>{console.error("Application server failed to start.");process.exitCode=1;});
child.once("exit",code=>{process.exitCode=code??1;});
