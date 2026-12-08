import "server-only";
import { Pool } from "pg";
import { env } from "./env";
const globalDb = globalThis as unknown as { citasPool?: Pool };
export function db(): Pool {
  if (!globalDb.citasPool) {
    const e = env();
    globalDb.citasPool = new Pool({
      connectionString:e.DATABASE_URL, max:e.DATABASE_POOL_MAX,
      statement_timeout:10_000, connectionTimeoutMillis:5_000, idleTimeoutMillis:30_000,
      ssl:e.DATABASE_TLS_MODE === "verify-full" ? {rejectUnauthorized:true,ca:e.DATABASE_CA.replace(/\\n/g,"\n")} : false,
    });
    globalDb.citasPool.on("error", () => { console.error("Database pool unavailable"); });
  }
  return globalDb.citasPool;
}
