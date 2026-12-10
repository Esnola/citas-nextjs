import "server-only";
import type { Pool, PoolClient } from "pg";
import { messageTemplateInput, renderMessage, type MessageTemplate } from "@/lib/message-templates";
import { admin } from "./administration";
import type { Actor } from "./scheduling";
import { fail } from "./errors";
import { transact } from "./notification-engine";

export async function getTemplate(c: Pick<PoolClient, "query">, kind: string, channel: string): Promise<MessageTemplate> {
  const row = (await c.query("SELECT kind,channel,subject,body,buttons,version FROM message_templates WHERE kind=$1 AND channel=$2", [kind, channel])).rows[0];
  if (!row) fail("TEMPLATE_NOT_CONFIGURED", 503);
  return messageTemplateInput.parse(row);
}
export async function listTemplates(pool: Pool, actor: Actor) {
  admin(actor);
  return {templates: (await pool.query("SELECT kind,channel,subject,body,buttons,version FROM message_templates ORDER BY kind,channel")).rows.map(x => messageTemplateInput.parse(x))};
}
export async function saveTemplate(pool: Pool, actor: Actor, input: unknown) {
  admin(actor); const v = messageTemplateInput.parse(input);
  return transact(pool, async c => {
    const row = (await c.query(`UPDATE message_templates SET subject=$3,body=$4,buttons=$5,version=version+1,
      updated_by=$6,updated_at=clock_timestamp() WHERE kind=$1 AND channel=$2 AND version=$7
      RETURNING kind,channel,subject,body,buttons,version`,
    [v.kind, v.channel, v.subject, v.body, JSON.stringify(v.buttons), actor.id, v.version])).rows[0];
    if (!row) fail("PRECONDITION_FAILED", 412);
    // Audit metadata only: never copy message content or personal data into the audit log.
    await c.query("INSERT INTO audit_events(actor_id,action,entity,entity_id,changes) VALUES($1,'message_template.saved','message_template',$2,$3)",
      [actor.id, `${v.kind}:${v.channel}`, {version: row.version}]);
    return {template: messageTemplateInput.parse(row)};
  });
}
export function previewTemplate(actor: Actor, input: unknown) {
  admin(actor);
  return renderMessage(messageTemplateInput.parse(input), {
    patientName: "Paciente de ejemplo", clinicName: "Clínica de ejemplo", clinicAddress: "Dirección de ejemplo",
    dateLabel: "14/12/2026", timeLabel: "16:30", manageUrl: "https://ejemplo.invalid/mis-citas/ejemplo",
  });
}
