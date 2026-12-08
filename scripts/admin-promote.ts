import { normalizeEmail } from "../src/server/identity/policy";
import { migrationPool } from "../db/connection";
// Local operator only. No password/token input, no public promotion endpoint.
async function main(){
 const [email,confirmation,...extra]=process.argv.slice(2);
 if(!email || confirmation!=="--confirm-verified-admin" || extra.length) throw new Error("Usage");
 const normalized=normalizeEmail(email);
 const pool=migrationPool();const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const r=await c.query('SELECT id,role,"emailVerified" FROM users WHERE email=$1 FOR UPDATE',[normalized]);
  if(!r.rows[0]?.emailVerified) throw new Error("Verified account required");
  if(r.rows[0].role!=="admin"){
   await c.query("UPDATE users SET role='admin',updated_at=now() WHERE id=$1",[r.rows[0].id]);
   await c.query("INSERT INTO audit_events(action,entity,entity_id,system_actor) VALUES('role.promoted','user',$1,'operator_cli')",[String(r.rows[0].id)]);
  }
  await c.query("COMMIT");console.log("Verified account has administrator role. Audit recorded when changed.");
 }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();await pool.end();}
}
main().catch(()=>{console.error("Promotion refused. Usage: pnpm admin:promote <verified-email> --confirm-verified-admin. Requires a verified existing account and migration credentials.");process.exitCode=1;});
