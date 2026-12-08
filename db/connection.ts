import { Pool } from "pg";
import { z } from "zod";
import { loadEnvConfig } from "@next/env";
loadEnvConfig(process.cwd());
export function migrationPool() {
  const url = z.url().parse(process.env.MIGRATION_DATABASE_URL);
  const parsed=new URL(url);
  if (!/^postgres(ql)?:$/.test(parsed.protocol) || parsed.username !== "citas_migrator") throw new Error("Use the dedicated citas_migrator identity");
  if ([...parsed.searchParams.keys()].some(k=>k.startsWith("ssl"))) throw new Error("Configure TLS via DATABASE_TLS_MODE/CA");
  const local=["localhost","127.0.0.1","[::1]"].includes(parsed.hostname);
  const secure=process.env.DATABASE_TLS_MODE === "verify-full";
  if (!local && (!secure || !process.env.DATABASE_CA)) throw new Error("Remote database requires verified TLS and CA");
  return new Pool({connectionString:url,max:1,statement_timeout:10_000,connectionTimeoutMillis:5_000,
    ssl:secure ? {rejectUnauthorized:true,ca:process.env.DATABASE_CA?.replace(/\\n/g,"\n")} : false});
}
