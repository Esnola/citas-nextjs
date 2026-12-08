import "server-only";
import { createHmac } from "node:crypto";
import type { Pool } from "pg";
// Global lock is deliberately simple: a clinic has low authentication volume.
// Each IP AND each email gets a separate quota; rotating either cannot bypass both.
export async function consumeMagicLinkQuota(pool: Pool, ip: string, email: string, secret: string): Promise<boolean> {
  const keys = [`ip:${ip}`,`email:${email}`].map(v => createHmac("sha256",secret).update(v).digest("hex")).sort();
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(731042, 2)");
    const now = (await c.query<{now:Date}>("SELECT clock_timestamp() AS now")).rows[0].now;
    for (const key of keys) {
      const r = await c.query<{count:number}>("SELECT count FROM auth_rate_limits WHERE key=$1 AND window_start > $2::timestamptz - interval '15 minutes'",[key,now]);
      if (r.rows[0]?.count >= 3) { await c.query("ROLLBACK"); return false; }
    }
    for (const key of keys) await c.query(`INSERT INTO auth_rate_limits(key,window_start,count) VALUES($1,$2,1)
      ON CONFLICT(key) DO UPDATE SET count=CASE WHEN auth_rate_limits.window_start > $2::timestamptz - interval '15 minutes' THEN auth_rate_limits.count+1 ELSE 1 END,
      window_start=CASE WHEN auth_rate_limits.window_start > $2::timestamptz - interval '15 minutes' THEN auth_rate_limits.window_start ELSE $2 END`,[key,now]);
    await c.query("DELETE FROM auth_rate_limits WHERE window_start < $1::timestamptz - interval '1 day'",[now]);
    await c.query("COMMIT"); return true;
  } catch (error) { await c.query("ROLLBACK"); throw error; } finally { c.release(); }
}
