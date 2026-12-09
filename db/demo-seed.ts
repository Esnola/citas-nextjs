// Datos de demostración SOLO para desarrollo local. No ejecutar en producción.
// Teléfonos: +1 202 555 0101–0108. El bloque 555-0100 a 555-0199 está reservado en Norteamérica para ficción: nunca se asigna a nadie.
// Pasan la validación de formato del panel, así que los pacientes de demo se pueden editar.
// Correos: dominio example.com (RFC 2606), no entregable. No se crean notificaciones: no sale ningún mensaje.
import { migrationPool } from "./connection";
import { INITIAL_RESOURCE_ID } from "./seeds";

const patients = [
  ["Lucía Martín Gómez", "lucia.martin"],
  ["Carlos Ruiz Fernández", "carlos.ruiz"],
  ["María López Sánchez", "maria.lopez"],
  ["Javier García Moreno", "javier.garcia"],
  ["Ana Torres Díaz", "ana.torres"],
  ["Pablo Navarro Romero", "pablo.navarro"],
  ["Elena Jiménez Ruiz", "elena.jimenez"],
  ["Sergio Castro Molina", "sergio.castro"],
] as const;

// [paciente, día hábil relativo (negativo = pasado), hora local, estado, primera visita, seguro]
const plan: [number, number, string, string, boolean, string | null][] = [
  [0, -3, "09:30", "completed", true, "Adeslas"],
  [1, -3, "10:00", "completed", false, null],
  [2, -2, "16:00", "no_show", false, "Sanitas"],
  [3, -1, "11:30", "completed", false, null],
  [0, 1, "09:00", "confirmed", false, "Adeslas"],
  [1, 1, "09:30", "confirmed", false, null],
  [4, 1, "15:30", "confirmed", true, "DKV"],
  [5, 2, "10:00", "confirmed", true, null],
  [6, 2, "12:00", "cancelled", false, "Mapfre"],
  [7, 3, "17:00", "confirmed", false, null],
  [2, 4, "09:00", "confirmed", false, "Sanitas"],
  [3, 5, "18:30", "confirmed", false, null],
];

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("demo seed disabled in production");
  const pool = migrationPool();
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const s = (await c.query("SELECT timezone, appointment_duration_minutes AS d FROM app_settings WHERE id=1")).rows[0];
    if (!s) throw new Error("run db:seed first");
    const ids: number[] = [];
    for (const [i, [name, slug]] of patients.entries()) {
      const phone = `+120255501${String(i + 1).padStart(2, "0")}`;
      const r = await c.query(
        `INSERT INTO users(name,email,"emailVerified",role,phone_e164,timezone) VALUES($1,$2,now(),'patient',$3,'Europe/Madrid')
         ON CONFLICT(email) DO UPDATE SET phone_e164=CASE WHEN users.phone_e164 LIKE '+447700900%' THEN EXCLUDED.phone_e164 ELSE users.phone_e164 END RETURNING id`,
        [name, `${slug}@example.com`, phone]);
      ids.push(r.rows[0].id);
    }
    const days = async (dir: 1 | -1) => (await c.query(
      `SELECT to_char(d,'YYYY-MM-DD') AS d FROM generate_series((now() AT TIME ZONE $1)::date+$2::int,(now() AT TIME ZONE $1)::date+$2::int*21,($2::int||' day')::interval) d
       WHERE extract(isodow FROM d) BETWEEN 1 AND 5 ORDER BY d ${dir === 1 ? "ASC" : "DESC"} LIMIT 6`,
      [s.timezone, dir])).rows.map((r) => r.d as string);
    const future = await days(1), past = await days(-1);
    let n = 0;
    for (const [k, [p, day, time, status, first, ins]] of plan.entries()) {
      const date = day > 0 ? future[day - 1] : past[-day - 1];
      const id = `00000000-0000-4000-9000-${String(k + 1).padStart(12, "0")}`;
      const [name, slug] = patients[p];
      const r = await c.query(
        `INSERT INTO appointments(id,patient_id,resource_id,starts_at,ends_at,duration_minutes,status,patient_timezone,is_first_visit,insurance_provider,
           booking_channels,patient_name,email_snapshot,phone_snapshot,cancelled_at,cancelled_by)
         SELECT $1,$2,$3,t,t+$4*interval '1 minute',$4,$5,'Europe/Madrid',$6,$7,ARRAY['email'],$8,$9,$10,
           CASE WHEN $5='cancelled' THEN now() END, CASE WHEN $5='cancelled' THEN $2::int END
         FROM (SELECT ($11::date+$12::time) AT TIME ZONE $13 AS t) x
         ON CONFLICT DO NOTHING RETURNING id`,
        [id, ids[p], INITIAL_RESOURCE_ID, s.d, status, first, ins, name, `${slug}@example.com`, `+120255501${String(p + 1).padStart(2, "0")}`, date, time, s.timezone]);
      if (r.rowCount) {
        n++;
        await c.query("INSERT INTO appointment_events(appointment_id,actor_id,type,metadata) VALUES($1,$2,'created','{\"source\":\"demo_seed\"}')", [id, ids[p]]);
      }
    }
    await c.query("UPDATE appointments a SET phone_snapshot=u.phone_e164 FROM users u WHERE u.id=a.patient_id AND a.id::text LIKE '00000000-0000-4000-9000-%' AND a.phone_snapshot LIKE '+447700900%'");
    await c.query("COMMIT");
    console.log(`Demo data: ${ids.length} pacientes, ${n} citas nuevas. Teléfonos ficticios +1 202 555 01xx; sin notificaciones.`);
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); await pool.end(); }
}
main().catch((e) => { console.error("Demo seed failed:", e.message); process.exitCode = 1; });
