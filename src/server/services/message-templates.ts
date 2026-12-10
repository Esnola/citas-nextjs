import "server-only";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { messageTemplateInput, renderMessage, templateKinds, type MessageTemplate } from "@/lib/message-templates";
import { admin } from "./administration";
import type { Actor } from "./scheduling";
import { fail } from "./errors";
import { transact } from "./notification-engine";

const columns = "id,name,kind,channel,subject,body,buttons,interactive,list,version";
export async function getTemplate(c: Pick<PoolClient, "query">, kind: string, channel: string): Promise<MessageTemplate> {
  const row = (await c.query(`SELECT ${columns.split(",").map(x=>`t.${x}`).join(",")}
    FROM message_template_assignments a JOIN message_templates t ON t.id=a.template_id AND t.channel=a.channel
    WHERE a.kind=$1 AND a.channel=$2`, [kind, channel])).rows[0];
  if (!row) fail("TEMPLATE_NOT_CONFIGURED", 503);
  return messageTemplateInput.parse({...row,kind});
}
export async function listTemplates(pool: Pool, actor: Actor) {
  admin(actor);
  return {
    templates: (await pool.query(`SELECT ${columns} FROM message_templates ORDER BY name,id`)).rows.map(x => messageTemplateInput.parse(x)),
    assignments: (await pool.query("SELECT kind,channel,template_id,version FROM message_template_assignments ORDER BY kind,channel")).rows,
  };
}
async function audit(c: PoolClient, actor: Actor, action: string, id: string, version?: number) {
  await c.query("INSERT INTO audit_events(actor_id,action,entity,entity_id,changes) VALUES($1,$2,'message_template',$3,$4)",
    [actor.id,action,id,version ? {version} : {}]);
}
export async function saveTemplate(pool: Pool, actor: Actor, input: unknown, create = false) {
  admin(actor); const v = messageTemplateInput.parse(input);
  if (create ? !!v.id : !v.id) fail("INVALID_TEMPLATE_ID",422);
  return transact(pool, async c => {
    const values = [v.name,v.kind,v.channel,v.subject,v.body,JSON.stringify(v.buttons),v.interactive,JSON.stringify(v.list),actor.id];
    const row = create
      ? (await c.query(`INSERT INTO message_templates(name,kind,channel,subject,body,buttons,interactive,list,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${columns}`,values)).rows[0]
      : (await c.query(`UPDATE message_templates SET name=$1,kind=$2,subject=$4,body=$5,buttons=$6,
        interactive=$7,list=$8,updated_by=$9,version=version+1,updated_at=clock_timestamp()
        WHERE id=$10 AND version=$11 AND channel=$3 RETURNING ${columns}`,[...values,v.id,v.version])).rows[0];
    if (!row) fail("PRECONDITION_FAILED",412);
    await audit(c,actor,create ? "message_template.created" : "message_template.saved",row.id,row.version);
    return {template:messageTemplateInput.parse(row)};
  });
}
export async function deleteTemplate(pool: Pool, actor: Actor, input: unknown) {
  admin(actor); const v=z.strictObject({id:z.uuid(),version:z.number().int().positive()}).parse(input);
  return transact(pool,async c=>{
    const row=(await c.query("SELECT id FROM message_templates WHERE id=$1 AND version=$2 FOR UPDATE",[v.id,v.version])).rows[0];
    if(!row)fail("PRECONDITION_FAILED",412);
    if((await c.query("SELECT 1 FROM message_template_assignments WHERE template_id=$1",[v.id])).rowCount)fail("TEMPLATE_ASSIGNED",409);
    await c.query("DELETE FROM message_templates WHERE id=$1",[v.id]);
    await audit(c,actor,"message_template.deleted",v.id);
    return {deleted:true};
  });
}
export async function assignTemplate(pool:Pool,actor:Actor,input:unknown){
  admin(actor);
  const v=z.strictObject({kind:z.enum(templateKinds),channel:z.enum(["email","whatsapp"]),templateId:z.uuid(),version:z.number().int().positive()}).parse(input);
  return transact(pool,async c=>{
    const t=(await c.query("SELECT id FROM message_templates WHERE id=$1 AND channel=$2 FOR KEY SHARE",[v.templateId,v.channel])).rows[0];
    if(!t)fail("TEMPLATE_NOT_CONFIGURED",422);
    const row=(await c.query(`UPDATE message_template_assignments SET template_id=$3,version=version+1
      WHERE kind=$1 AND channel=$2 AND version=$4 RETURNING kind,channel,template_id,version`,
    [v.kind,v.channel,v.templateId,v.version])).rows[0];
    if(!row)fail("PRECONDITION_FAILED",412);
    await audit(c,actor,"message_template.assigned",`${v.kind}:${v.channel}`,row.version);
    return {assignment:row};
  });
}
export function previewTemplate(actor: Actor, input: unknown) {
  admin(actor);
  return renderMessage(messageTemplateInput.parse(input), {
    patientName: "Paciente de ejemplo", clinicName: "Clínica de ejemplo", clinicAddress: "Dirección de ejemplo",
    dateLabel: "14/12/2026", timeLabel: "16:30", manageUrl: "https://ejemplo.invalid/mis-citas/ejemplo",
    appointmentId:"00000000-0000-4000-8000-000000000001",
  },"00000000-0000-4000-8000-000000000002");
}
