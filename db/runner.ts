import { createHash } from "node:crypto";
import { readdir,readFile } from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
export async function migrate(pool:Pool,directory:string) {
  const c=await pool.connect();
  try {
    await c.query("SELECT pg_advisory_lock(731042,0)");
    const role=(await c.query("SELECT current_user AS name")).rows[0].name;
    if(role!=="citas_migrator") throw new Error("Migrations require citas_migrator");
    const privileges=await c.query(`SELECT
      has_database_privilege('citas_app',current_database(),'CREATE') OR
      has_database_privilege('citas_app',current_database(),'TEMP') OR
      has_schema_privilege('citas_app','public','CREATE') AS unsafe`);
    if(privileges.rows[0].unsafe) throw new Error("DBA must revoke runtime DDL, including database TEMP/CREATE and schema CREATE");
    const extension=await c.query("SELECT extname FROM pg_extension WHERE extname IN ('btree_gist','pgcrypto')");
    if(extension.rowCount!==2) throw new Error("DBA must provision btree_gist and pgcrypto before migrations");
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations(
      version TEXT PRIMARY KEY,checksum CHAR(64) NOT NULL,applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const entries=(await readdir(directory)).filter(f=>f.endsWith(".sql")).sort();
    if(entries.some(f=>!/^\d{3}_[a-z0-9_]+\.sql$/.test(f)) || new Set(entries.map(f=>f.slice(0,3))).size!==entries.length) throw new Error("Invalid or duplicate migration version");
    const applied=await c.query<{version:string;checksum:string}>("SELECT version,checksum FROM schema_migrations ORDER BY version");
    if(applied.rows.some(r=>!entries.includes(r.version))) throw new Error("Applied migration missing from source");
    for(const filename of entries){
      const sql=await readFile(path.join(directory,filename),"utf8");
      const checksum=createHash("sha256").update(sql).digest("hex");
      const old=applied.rows.find(r=>r.version===filename);
      if(old){if(old.checksum!==checksum) throw new Error(`Migration checksum mismatch: ${filename}`);continue;}
      if(applied.rows.some(r=>r.version>filename)) throw new Error("Out-of-order migration refused");
      await c.query("BEGIN");
      try{
        await c.query(sql);
        await c.query("INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)",[filename,checksum]);
        await c.query("COMMIT");
      }catch(error){await c.query("ROLLBACK");throw error;}
    }
  }finally{
    await c.query("SELECT pg_advisory_unlock(731042,0)");
    c.release();
  }
}
