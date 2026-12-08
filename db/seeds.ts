import type { Pool } from "pg";
export const INITIAL_RESOURCE_ID="00000000-0000-4000-8000-000000000001";
export async function seed(pool:Pool){
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  await c.query("SELECT pg_advisory_xact_lock(731042,1)");
  await c.query("INSERT INTO app_settings(id) VALUES(1) ON CONFLICT DO NOTHING");
  // Only seed the initial resource's rules on its first creation. Never reset a live configuration.
  const r=await c.query("INSERT INTO resources(id,name,active) VALUES($1,'Sillón 1',true) ON CONFLICT DO NOTHING RETURNING id",[INITIAL_RESOURCE_ID]);
  if(r.rowCount){
   for(const day of [1,2,3,4,5]) for(const [start,end] of [["09:00","13:00"],["15:00","19:00"]])
    await c.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) VALUES($1,$2,$3,$4)",[INITIAL_RESOURCE_ID,day,start,end]);
   await c.query("INSERT INTO availability_rules(resource_id,weekday,start_time,end_time) VALUES($1,6,'09:00','13:00')",[INITIAL_RESOURCE_ID]);
  }
  await c.query(`INSERT INTO clinic_contacts(id,name,channel,normalized_value,active) VALUES
    ('00000000-0000-4000-8000-000000000002','Recepción · configurar WhatsApp','whatsapp',NULL,false),
    ('00000000-0000-4000-8000-000000000003','Recepción · configurar correo','email',NULL,false)
    ON CONFLICT(id) DO NOTHING`);
  await c.query("COMMIT");
 }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
