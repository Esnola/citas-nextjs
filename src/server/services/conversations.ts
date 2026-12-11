import "server-only";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { plainReply, renderedContentSchema } from "@/lib/message-templates";
import { env } from "../env";
import { sign } from "../integrations/hmac";
import { transact } from "./notification-engine";
import { fail, BusinessError } from "./errors";
import type { Actor } from "./scheduling";
import { cancelInTransaction,requestChangeInTransaction } from "./scheduling";
import { rescheduleUrl } from "./notifications";
import * as schedulingRepository from "../repositories/scheduling";

const uuid = z.uuid();
const providerId = z.string().min(1).max(256).regex(/^[\x21-\x7e]+$/);
const chatId = z.string().regex(/^[1-9]\d{7,14}@c\.us$/);
export function conversationGates() {
  const e = env();
  return {inbound: e.WHATSAPP_INBOUND_ENABLED, sync: false, replies: e.CONVERSATION_REPLIES_ENABLED && (e.NOTIFICATIONS_ENABLED || e.TEST_PHONE_ALLOWLIST.length>0)};
}
function admin(a: Actor) { if (a.role !== "admin") fail("FORBIDDEN", 403); }
async function audit(c: PoolClient, actor: number, action: string, id: string) {
  await c.query("INSERT INTO audit_events(actor_id,action,entity,entity_id) VALUES($1,$2,'conversation',$3)", [actor, action, id]);
}
export async function ensureConversation(c: PoolClient, phone: string) {
  z.string().regex(/^\+[1-9]\d{7,14}$/).parse(phone);
  // Shared numbers never imply identity. No appointment is inferred.
  const users = (await c.query('SELECT id FROM users WHERE phone_e164=$1 AND active AND "emailVerified" IS NOT NULL ORDER BY id LIMIT 2', [phone])).rows;
  return z.object({id: uuid, patient_id: z.number().nullable()}).parse((await c.query(`INSERT INTO conversations(provider_chat_id,phone,patient_id)
    VALUES($1,$2,$3) ON CONFLICT(provider_chat_id) DO UPDATE SET patient_id=EXCLUDED.patient_id RETURNING id,patient_id`,
  [phone.slice(1) + "@c.us", phone, users.length === 1 ? users[0].id : null])).rows[0]);
}
export async function trackOutgoing(c: PoolClient, notificationId: string, phone: string, rendered: unknown, at: Date) {
  const content = renderedContentSchema.parse(rendered);
  const conv = await ensureConversation(c, phone);
  await c.query("UPDATE notifications SET conversation_id=$2 WHERE id=$1", [notificationId, conv.id]);
  await c.query(`INSERT INTO conversation_messages(conversation_id,notification_id,direction,body,source,sent_at,status,reply_buttons)
    VALUES($1,$2,'outbound',$3,'app',$4,'queued',$5) ON CONFLICT(notification_id) DO NOTHING`,
  [conv.id, notificationId, content.message, at, JSON.stringify(content.buttons)]);
  await c.query("UPDATE conversations SET last_message_at=greatest(last_message_at,$2),updated_at=clock_timestamp() WHERE id=$1", [conv.id, at]);
}
const cursorInput = z.strictObject({at:z.iso.datetime({offset:true}),id:uuid});
function readCursor(value?:string){return value ? cursorInput.parse(JSON.parse(Buffer.from(value,"base64url").toString("utf8"))) : null;}
function nextCursor(row:{cursor_at:string;id:string}|undefined){return row ? Buffer.from(JSON.stringify({at:row.cursor_at,id:row.id})).toString("base64url") : null;}
export async function listConversations(pool: Pool, actor: Actor, input: unknown) {
  admin(actor);
  const q=z.strictObject({cursor:z.string().max(512).optional(),limit:z.coerce.number().int().min(1).max(100).default(50)}).parse(input), cur=readCursor(q.cursor);
  const rows=(await pool.query(`SELECT id,phone,display_name,last_message_at,updated_at,
    to_char(COALESCE(last_message_at,created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
    FROM conversations WHERE ($1::timestamptz IS NULL OR (COALESCE(last_message_at,created_at),id)<($1,$2::uuid))
    ORDER BY COALESCE(last_message_at,created_at) DESC,id DESC LIMIT $3`,[cur?.at??null,cur?.id??null,q.limit+1])).rows;
  const items=rows.slice(0,q.limit);
  return {conversations:items,nextCursor:rows.length>q.limit?nextCursor(items.at(-1)):null,gates:conversationGates()};
}
export async function conversationThread(pool:Pool,actor:Actor,id:string,cursor?:string){
  admin(actor);uuid.parse(id);const cur=readCursor(cursor);
  const conversation=(await pool.query("SELECT id,phone,display_name,last_inbound_at FROM conversations WHERE id=$1",[id])).rows[0];
  if(!conversation)fail("NOT_FOUND",404);
  const rows=(await pool.query(`SELECT m.id,m.direction,m.body,m.sent_at,
    CASE WHEN n.delivery_status IN ('delivered','read','failed') THEN n.delivery_status ELSE COALESCE(n.status,m.status) END AS status,m.message_type,
    to_char(m.sent_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
    FROM conversation_messages m LEFT JOIN notifications n ON n.id=m.notification_id WHERE m.conversation_id=$1
    AND ($2::timestamptz IS NULL OR (m.sent_at,m.id)<($2,$3::uuid)) ORDER BY m.sent_at DESC,m.id DESC LIMIT 101`,[id,cur?.at??null,cur?.id??null])).rows;
  const messages=rows.slice(0,100),more=rows.length>100?nextCursor(messages.at(-1)):null;
  await pool.query("INSERT INTO audit_events(actor_id,action,entity,entity_id) VALUES($1,'conversation.viewed','conversation',$2)",[actor.id,id]);
  return {conversation,messages:messages.reverse(),nextCursor:more,gates:conversationGates()};
}
async function replyEligibility(c: PoolClient, conversationId: string) {
  const row = z.object({patient_id: z.number().nullable(), phone: z.string(), last_inbound_at: z.date().nullable()})
    .optional().parse((await c.query("SELECT patient_id,phone,last_inbound_at FROM conversations WHERE id=$1 FOR UPDATE", [conversationId])).rows[0]);
  if (!row) fail("NOT_FOUND", 404);
  const now = z.date().parse((await c.query("SELECT clock_timestamp() AS now")).rows[0].now);
  if (!row.last_inbound_at || +now - +row.last_inbound_at > 86400000 || row.last_inbound_at > now) fail("WHATSAPP_24H_WINDOW_CLOSED", 409);
  if (!row.patient_id) fail("CONVERSATION_PATIENT_NOT_LINKED", 409);
  const p = await c.query(`SELECT 1 FROM users u JOIN patient_contact_preferences p ON p.user_id=u.id AND p.channel='whatsapp'
    CROSS JOIN app_settings s WHERE u.id=$1 AND u.active AND u."emailVerified" IS NOT NULL AND u.phone_e164=$2
    AND p.enabled AND p.opted_out_at IS NULL AND s.id=1 AND s.whatsapp_enabled
    AND (SELECT count(*) FROM users WHERE phone_e164=$2 AND active AND "emailVerified" IS NOT NULL)=1`, [row.patient_id, row.phone]);
  if (!p.rowCount) fail("WHATSAPP_CONSENT_REQUIRED", 409);
  return {...row, now};
}
export async function conversationSendEligible(c: PoolClient, id: string) {
  if (!env().CONVERSATION_REPLIES_ENABLED) return false;
  try { await replyEligibility(c, id); return true; } catch (e) {
    if (e instanceof BusinessError) return false;
    throw e;
  }
}
async function queueReply(c: PoolClient, conversationId: string, text: string, key: string, replyTo?: string) {
  if (!conversationGates().replies) fail("CONVERSATION_REPLIES_GATE_CLOSED",503);
  const r = await replyEligibility(c, conversationId);
  const rendered = renderedContentSchema.parse({subject: "Respuesta de la clínica", message: plainReply.parse(text), buttons: [], templateVersion: "conversation-v1"});
  const id = randomUUID();
  const row = (await c.query(`INSERT INTO notifications(id,kind,channel,recipient,patient_id,template,payload,scheduled_for,dedupe_key,
    conversation_id,rendered_content,template_version) VALUES($1,'conversation_reply','whatsapp',$2,$3,'conversation_reply','{}',$4,$5,$6,$7,'conversation-v1')
    ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`, [id, r.phone, r.patient_id, r.now, key, conversationId, rendered])).rows[0];
  if (row) {
    await c.query(`INSERT INTO conversation_messages(conversation_id,notification_id,direction,body,source,sent_at,status,reply_to_message_id)
      VALUES($1,$2,'outbound',$3,'app',$4,'queued',$5)`, [conversationId, id, rendered.message, r.now, replyTo ?? null]);
    await c.query("UPDATE conversations SET last_message_at=greatest(last_message_at,$2),updated_at=clock_timestamp() WHERE id=$1", [conversationId, r.now]);
  }
  return {queued: true};
}
export async function replyConversation(pool: Pool, actor: Actor, id: string, input: unknown) {
  admin(actor); uuid.parse(id);
  const v = z.strictObject({body: plainReply, key: uuid}).parse(input);
  if (!conversationGates().replies) fail("CONVERSATION_REPLIES_GATE_CLOSED", 503);
  return transact(pool, async c => {
    await c.query("SELECT pg_advisory_xact_lock(731042,1)");
    const dedupe = `conversation:${id}:${actor.id}:${v.key}`;
    const old = (await c.query("SELECT rendered_content FROM notifications WHERE dedupe_key=$1", [dedupe])).rows[0];
    if (old) { if (old.rendered_content.message !== v.body) fail("IDEMPOTENCY_CONFLICT", 409); return {queued: true}; }
    const result = await queueReply(c, id, v.body, dedupe);
    await audit(c, actor.id, "conversation.reply_queued", id);
    return result;
  });
}
const incomingMessage = z.strictObject({
  externalMessageId: providerId, chatId, fromMe: z.boolean(),
  body: z.string().max(10000), type: z.enum(["chat", "unsupported"]),
  selectedRowId: z.string().min(1).max(160).regex(/^[\x21-\x7e]+$/).optional(),
  sentAt: z.iso.datetime({offset: true}),
});
export const conversationImport = z.strictObject({
  eventId: z.string().regex(/^[A-Za-z0-9:_-]{16,128}$/),
  source: z.enum(["sync", "webhook"]), requestId: uuid.optional(),
  messages: z.array(incomingMessage).max(20), complete: z.boolean().default(false),
});
async function automaticReply(c: PoolClient, convId: string, inboundId: string, text: string, receivedAt: Date, now: Date, selectedRowId?: string) {
  if ((!selectedRowId && !/^[1-3]$/.test(text.trim())) || +now-+receivedAt>300000) return;
  // An explicit rowId must match the saved snapshot. Never infer actions from titles.
  if (selectedRowId && !/^(reply|confirm|cambiar|anular):[a-f0-9-]{36}\.[1-3]:[a-f0-9-]{36}$/.test(selectedRowId)) return;
  const prompts = (await c.query(`SELECT m.id,m.reply_buttons,n.appointment_id,n.patient_id,n.id AS notification_id
    FROM conversation_messages m JOIN notifications n ON n.id=m.notification_id
    WHERE m.conversation_id=$1 AND m.direction='outbound' AND n.accepted_at IS NOT NULL AND n.cancel_requested_at IS NULL
    AND n.accepted_at>clock_timestamp()-interval '24 hours' AND n.accepted_at<=$2 AND jsonb_array_length(m.reply_buttons)>0
    AND ($3::text IS NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements(m.reply_buttons) b WHERE b->>'rowId'=$3))
    AND NOT EXISTS(SELECT 1 FROM appointment_message_responses r WHERE r.prompt_id=m.id)
    AND NOT EXISTS(SELECT 1 FROM conversation_messages r WHERE r.reply_to_message_id=m.id AND r.source='app')
    ORDER BY n.accepted_at DESC,m.id DESC LIMIT 2`, [convId,receivedAt,selectedRowId??null])).rows;
  if (prompts.length !== 1) return;
  const prompt=prompts[0];
  // Only the numeric fallback needs the unique latest accepted prompt heuristic.
  if(!selectedRowId){
    const latest=(await c.query(`SELECT m.id FROM conversation_messages m JOIN notifications n ON n.id=m.notification_id
      WHERE m.conversation_id=$1 AND m.direction='outbound' AND n.accepted_at IS NOT NULL AND n.accepted_at<=$2
      ORDER BY n.accepted_at DESC,m.id DESC LIMIT 1`,[convId,receivedAt])).rows[0];
    if(latest?.id!==prompt.id)return;
  }
  const buttons=renderedContentSchema.shape.buttons.parse(prompt.reply_buttons);
  const chosen=selectedRowId ? buttons.find(b=>b.rowId===selectedRowId) : buttons[Number(text.trim())-1];
  if (!chosen) return;
  // Phone alone is not identity: the current unambiguous verified patient,
  // consent, snapshot recipient and appointment owner must all still agree.
  const patient=(await c.query(`SELECT v.patient_id FROM conversations v JOIN users u ON u.id=v.patient_id
    JOIN patient_contact_preferences p ON p.user_id=u.id AND p.channel='whatsapp' CROSS JOIN app_settings s
    WHERE v.id=$1 AND u.id=$2 AND u.active AND u."emailVerified" IS NOT NULL AND u.phone_e164=v.phone
    AND p.enabled AND p.opted_out_at IS NULL AND s.id=1 AND s.whatsapp_enabled
    AND (SELECT count(*) FROM users x WHERE x.phone_e164=v.phone AND x.active AND x."emailVerified" IS NOT NULL)=1`,
  [convId,prompt.patient_id])).rows[0];
  if(!patient)return;
  if(chosen.action!=="reply"){
    if(!prompt.appointment_id || !chosen.rowId ||
       chosen.rowId!==`${chosen.action}:${prompt.notification_id}.${buttons.indexOf(chosen)+1}:${prompt.appointment_id}`)return;
    const appointment=(await c.query(`SELECT id FROM appointments WHERE id=$1 AND patient_id=$2 AND status='confirmed'
      AND starts_at>clock_timestamp() FOR UPDATE`,[prompt.appointment_id,patient.patient_id])).rows[0];
    if(!appointment)return;
  }
  const recorded=prompt.appointment_id ? (await c.query(`INSERT INTO appointment_message_responses(prompt_id,inbound_id,appointment_id,action)
    VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING prompt_id`,[prompt.id,inboundId,prompt.appointment_id,chosen.action])).rowCount : 0;
  if(!recorded)return;
  let reply=chosen.reply;
  if(chosen.action==="cambiar"||chosen.action==="anular"){
    // Keep the consumed prompt, but roll back all action effects on a business
    // refusal. Re-delivery must not turn a refusal into another action later.
    await c.query("SAVEPOINT whatsapp_appointment_action");
    try{
      const actor={id:patient.patient_id,role:"patient" as const};
      if(chosen.action==="anular"){
        await cancelInTransaction(c,actor,prompt.appointment_id);
        reply="Tu cita ha sido anulada. Hemos registrado la cancelación.";
      }else{
        await requestChangeInTransaction(c,actor,prompt.appointment_id,"whatsapp");
        // Recording the request increments the version. Sign the fresh row, not
        // the prompt's previous snapshot, so this reply opens the limited calendar.
        const current=await schedulingRepository.appointment(c,prompt.appointment_id);
        if(!current)fail("NOT_FOUND",404);
        const settings=await schedulingRepository.settings(c);
        reply=`Puedes elegir el nuevo día y hora aquí: ${rescheduleUrl(current,settings.cancellation_window_hours)}`;
      }
      await c.query("RELEASE SAVEPOINT whatsapp_appointment_action");
    }catch(e){
      if(!(e instanceof BusinessError))throw e;
      await c.query("ROLLBACK TO SAVEPOINT whatsapp_appointment_action");
      await c.query("RELEASE SAVEPOINT whatsapp_appointment_action");
      reply=e.code==="CANCELLATION_WINDOW_PASSED"
        ?"El plazo de cambio o anulación ha terminado. Tu cita no se ha modificado. Contacta con la clínica."
        :"No se ha podido modificar tu cita. Contacta con la clínica.";
    }
  }
  if(chosen.action==="confirm"){
    await c.query(`UPDATE appointments SET patient_confirmed_at=clock_timestamp(),reschedule_requested_at=NULL,
      version=version+1,updated_at=clock_timestamp() WHERE id=$1`,[prompt.appointment_id]);
    await c.query(`INSERT INTO appointment_events(appointment_id,actor_id,type,metadata)
      VALUES($1,$2,'patient_confirmed',$3)`,[prompt.appointment_id,patient.patient_id,{source:"whatsapp",promptId:prompt.id}]);
    await c.query(`INSERT INTO audit_events(actor_id,action,entity,entity_id,changes)
      VALUES($1,$2,'appointment',$3,$4)`,[patient.patient_id,"appointment.patient_confirmed",prompt.appointment_id,{source:"whatsapp",promptId:prompt.id}]);
  }
  if(conversationGates().replies){
    try {
      await replyEligibility(c,convId);
      await queueReply(c,convId,reply,`auto-reply:${prompt.id}`,prompt.id);
    } catch(e){if(!(e instanceof BusinessError))throw e;}
  }
  await c.query("UPDATE conversation_messages SET reply_to_message_id=$2 WHERE id=$1", [inboundId, prompt.id]);
}
export async function importConversations(pool: Pool, input: unknown, hash: string) {
  const v = conversationImport.parse(input), gates = conversationGates();
  if (v.source === "webhook" && !gates.inbound) fail("WHATSAPP_INBOUND_GATE_CLOSED", 503);
  if (v.source === "sync" && !gates.sync) fail("WHATSAPP_SYNC_GATE_CLOSED", 503);
  if (v.source === "sync" && !v.requestId) fail("SYNC_REQUEST_REQUIRED", 422);
  return transact(pool, async c => {
    await c.query("SELECT pg_advisory_xact_lock(731042,1)");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["conversation-import:" + v.eventId]);
    const old = (await c.query("SELECT body_hash,result FROM integration_inbox WHERE source='wawp-conversations' AND event_id=$1", [v.eventId])).rows[0];
    if (old) { if (old.body_hash !== hash) fail("EVENT_ID_CONFLICT", 409); return old.result; }
    if (v.source === "sync") {
      const request = (await c.query("SELECT status FROM conversation_sync_requests WHERE id=$1 FOR UPDATE", [v.requestId])).rows[0];
      if (!request || request.status !== "dispatching") fail("SYNC_REQUEST_NOT_ACTIVE", 409);
    }
    const now = z.date().parse((await c.query("SELECT clock_timestamp() AS now")).rows[0].now);
    let imported = 0;
    for (const m of v.messages) {
      const at = new Date(m.sentAt);
      if (at > now) fail("FUTURE_MESSAGE_TIMESTAMP", 422);
      const conv = await ensureConversation(c, "+" + m.chatId.split("@")[0]);
      const text = m.type === "chat" ? (m.body.trim() || (m.selectedRowId ? "[Selección de lista]" : "")) : "[Mensaje no textual: consultar en WhatsApp]";
      if (!text) continue;
      const prior = (await c.query("SELECT id,conversation_id,direction,body,selected_row_id FROM conversation_messages WHERE external_message_id=$1", [m.externalMessageId])).rows[0];
      if (prior) {
        if (prior.conversation_id !== conv.id || prior.direction !== (m.fromMe ? "outbound" : "inbound") || prior.body !== text || (prior.selected_row_id??null)!==(m.selectedRowId??null)) fail("PROVIDER_MESSAGE_CONFLICT", 409);
        continue;
      }
      const sent = m.fromMe ? (await c.query("SELECT id FROM notifications WHERE channel='whatsapp' AND external_message_id=$1 AND recipient=$2", [m.externalMessageId, "+" + m.chatId.split("@")[0]])).rows : [];
      if (sent.length > 1) fail("AMBIGUOUS_PROVIDER_MESSAGE", 409);
      const linked = sent[0] ? (await c.query(`UPDATE conversation_messages SET external_message_id=$2,status='accepted'
        WHERE notification_id=$1 AND external_message_id IS NULL RETURNING id`, [sent[0].id, m.externalMessageId])).rows[0] : null;
      const messageId = linked?.id ?? randomUUID();
      if (!linked) await c.query(`INSERT INTO conversation_messages(id,conversation_id,external_message_id,direction,body,message_type,source,sent_at,status,selected_row_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [messageId, conv.id, m.externalMessageId, m.fromMe ? "outbound" : "inbound", text, m.type, v.source === "sync" ? "wawp_sync" : "wawp_webhook", at, m.fromMe ? "imported" : "received",m.selectedRowId??null]);
      await c.query(`UPDATE conversations SET last_message_at=greatest(last_message_at,$2),
        last_inbound_at=CASE WHEN $3 THEN last_inbound_at ELSE greatest(last_inbound_at,$2) END,updated_at=clock_timestamp() WHERE id=$1`, [conv.id, at, m.fromMe]);
      // Historical sync never triggers automatic replies or consent changes.
      if (v.source === "webhook" && !m.fromMe && m.type === "chat") await automaticReply(c, conv.id, messageId, text, at, now,m.selectedRowId);
      imported++;
    }
    if (v.complete && v.source === "sync") await c.query("UPDATE conversation_sync_requests SET status='completed',completed_at=clock_timestamp() WHERE id=$1", [v.requestId]);
    const result = {imported};
    await c.query("INSERT INTO integration_inbox(source,event_id,body_hash,type,result,http_status) VALUES('wawp-conversations',$1,$2,'messages',$3,200)", [v.eventId, hash, result]);
    return result;
  });
}
export async function requestConversationSync(pool: Pool, actor: Actor, input: unknown) {
  admin(actor);
  const v = z.strictObject({key: uuid,chatOffset:z.number().int().min(0).max(100000).default(0),messageOffset:z.number().int().min(0).max(100000).default(0)}).parse(input);
  if (!conversationGates().sync) fail("WHATSAPP_SYNC_GATE_CLOSED", 503);
  return transact(pool, async c => {
    const old = (await c.query("SELECT id,requested_by,chat_offset,message_offset FROM conversation_sync_requests WHERE request_key=$1", [v.key])).rows[0];
    if (old) { if (old.requested_by !== actor.id || old.chat_offset!==v.chatOffset || old.message_offset!==v.messageOffset) fail("IDEMPOTENCY_CONFLICT", 409); return {queued: true}; }
    const row = (await c.query("INSERT INTO conversation_sync_requests(request_key,requested_by,chat_offset,message_offset) VALUES($1,$2,$3,$4) RETURNING id", [v.key, actor.id,v.chatOffset,v.messageOffset])).rows[0];
    await audit(c, actor.id, "conversation.sync_requested", row.id);
    return {queued: true};
  });
}
export async function dispatchConversationSync(pool: Pool, fetcher: typeof fetch = fetch) {
  // Retired: n8n is email-only. A future direct sync requires its own contract.
  if(!conversationGates().sync)fail("WHATSAPP_SYNC_GATE_CLOSED",503);
  const e = env(); if (!e.WHATSAPP_SYNC_ENABLED) fail("WHATSAPP_SYNC_GATE_CLOSED", 503);
  if (!e.N8N_CONVERSATIONS_SYNC_WEBHOOK_URL) fail("SYNC_NOT_CONFIGURED", 503);
  const target = new URL(e.N8N_CONVERSATIONS_SYNC_WEBHOOK_URL);
  const requests = await transact(pool, async c => {
    await c.query("UPDATE conversation_sync_requests SET status='unknown',last_error_code='sync_completion_timeout' WHERE status='dispatching' AND dispatched_at<clock_timestamp()-interval '15 minutes'");
    const rows = (await c.query("SELECT id,chat_offset,message_offset FROM conversation_sync_requests WHERE status='pending' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED")).rows;
    for (const r of rows) await c.query("UPDATE conversation_sync_requests SET status='dispatching',dispatched_at=clock_timestamp() WHERE id=$1", [r.id]);
    return rows;
  });
  for (const r of requests) {
    const eventId = `conversation-sync:${r.id}`, raw = JSON.stringify({eventId, requestId: r.id,chatOffset:r.chat_offset,messageOffset:r.message_offset});
    try {
      const response = await fetcher(target, {method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: {"content-type": "application/json", ...sign(e.N8N_WEBHOOK_SECRET, "POST", target.pathname, eventId, raw)}, body: raw});
      await response.body?.cancel();
      if (!response.ok) throw new Error("SYNC_DISPATCH_FAILED");
    } catch {
      await pool.query("UPDATE conversation_sync_requests SET status='unknown',last_error_code='sync_dispatch_unknown' WHERE id=$1 AND status='dispatching'", [r.id]);
    }
  }
  return {dispatched: requests.length};
}
