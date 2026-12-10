import "server-only";
import { createHash,timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Pool } from "pg";
import { env } from "../env";
import { fail } from "./errors";
import { quota } from "./api";
import { importConversations,conversationImport } from "./conversations";
import { transact } from "./notification-engine";

const record=z.record(z.string(),z.unknown());
const printable=z.string().regex(/^[\x21-\x7e]{1,256}$/);
const jid=z.string().regex(/^[1-9]\d{7,14}@c\.us$/);
const digest=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
function at(value:unknown,path:string):unknown {
  return path.split(".").reduce<unknown>((v,k)=>v && typeof v==="object" ? (v as Record<string,unknown>)[k] : undefined,value);
}
// Only selection fields, never quoted original menu rows.
const selectionPaths=[
  "listResponse.singleSelectReply.selectedRowId","listResponse.singleSelectReply.selectedRowID",
  "listResponse.selectedRowId","listResponse.selectedRowID","selectedRowId","selectedRowID","rowId","rowID",
  "_data.listResponse.singleSelectReply.selectedRowId","_data.listResponse.singleSelectReply.selectedRowID",
  "_data.listResponse.selectedRowId","_data.listResponse.selectedRowID","_data.selectedRowId","_data.selectedRowID",
  "_data.Message.listResponseMessage.singleSelectReply.selectedRowId","_data.Message.listResponseMessage.singleSelectReply.selectedRowID",
  "_data.RawMessage.listResponseMessage.singleSelectReply.selectedRowId","_data.RawMessage.listResponseMessage.singleSelectReply.selectedRowID",
];
function messageIdentity(m:Record<string,unknown>,fromMe:boolean) {
  const chat=jid.parse(fromMe?m.to:m.from);
  const id=printable.parse(typeof m.id==="string"?m.id:at(m,"id._serialized"));
  if(!id.startsWith(`${fromMe}_${chat}_`))fail("WAWP_MESSAGE_ID_MISMATCH",422);
  if(typeof m.id==="object" && (at(m,"id.fromMe")!==fromMe || at(m,"id.remote")!==chat))fail("WAWP_MESSAGE_ID_MISMATCH",422);
  return {chat,id};
}
export function normalizeWawp(value:unknown) {
  const event=record.parse(value);
  // Wawp does not sign. Secret authentication is separate and precedes parsing.
  // If the envelope identifies an instance, it must match this server's instance.
  if(event.instance_id!==undefined && String(event.instance_id)!==env().WAWP_INSTANCE_ID)fail("WAWP_INSTANCE_MISMATCH",422);
  const type=z.enum(["message","message.any","message.ack"]).parse(event.event);
  const m=record.parse(event.payload??event.data);
  if(type==="message.ack") {
    const ack=z.number().int().min(-1).max(4).parse(m.ack);
    const id=printable.parse(typeof m.id==="string"?m.id:at(m,"id._serialized"));
    const match=/^true_([1-9]\d{7,14}@c\.us)_(.+)$/.exec(id);
    if(!match)fail("WAWP_ACK_ID_MISMATCH",422);
    if(m.fromMe!==undefined && m.fromMe!==true)fail("WAWP_ACK_ID_MISMATCH",422);
    if(m.to!==undefined && m.to!==match[1])fail("WAWP_ACK_ID_MISMATCH",422);
    if((at(m,"id.fromMe")!==undefined && at(m,"id.fromMe")!==true) ||
      (at(m,"id.remote")!==undefined && at(m,"id.remote")!==match[1]))fail("WAWP_ACK_ID_MISMATCH",422);
    return {kind:"ack" as const,id,chat:match[1],ack};
  }
  const fromMe=z.boolean().parse(m.fromMe);
  const {chat,id}=messageIdentity(m,fromMe);
  const timestamp=z.number().int().positive().parse(m.timestamp);
  if(timestamp*1000>Date.now()+30000)fail("FUTURE_MESSAGE_TIMESTAMP",422);
  const ids=[...new Set(selectionPaths.map(p=>at(m,p)).filter((x):x is string=>typeof x==="string" && !!x.trim()).map(x=>x.trim()))];
  if(ids.length>1)fail("WAWP_SELECTION_CONFLICT",422);
  const selectedRowId=ids[0];
  if(selectedRowId && (fromMe || !/^[\x21-\x7e]{1,160}$/.test(selectedRowId)))fail("WAWP_SELECTION_INVALID",422);
  const titles=["listResponse.singleSelectReply.title","listResponse.title","selectedRowTitle","selectedRowtitle",
    "_data.listResponse.singleSelectReply.title","_data.listResponse.title","_data.selectedRowTitle","_data.selectedRowtitle",
    "_data.Message.listResponseMessage.title","_data.RawMessage.listResponseMessage.title"].map(p=>at(m,p));
  const title=titles.find((x):x is string=>typeof x==="string" && !!x.trim());
  const selection=!!selectedRowId || ["list_response","listResponse"].includes(String(m.type)) || title!==undefined || !!m.listResponse || !!at(m,"_data.listResponse");
  const text=selection?(title || (typeof m.body==="string"?m.body:"") || "[Selección de lista sin identificador]"):m.body;
  const textual=!m.hasMedia && (selection || m.type==="chat" || m.type===undefined) && typeof text==="string";
  const message={externalMessageId:id,chatId:chat,fromMe,
    body:textual?z.string().max(10000).parse(text):"",type:textual && (!selection || selectedRowId)?"chat":"unsupported",
    ...(selectedRowId?{selectedRowId}:{}),sentAt:new Date(timestamp*1000).toISOString()};
  // Event IDs sometimes change across retries. Canonical message identity is
  // stable and source-independent; DB uniqueness also fences new event IDs.
  return {kind:"message" as const,input:conversationImport.parse({
    eventId:"wawp-message:"+digest(id),source:"webhook",messages:[message],complete:false,
  })};
}
export async function authenticatedWawpBody(req:Request) {
  const secret=env().WAWP_WEBHOOK_SECRET;
  if(secret.length<48 || !env().WAWP_INSTANCE_ID || !env().WAWP_ACCESS_TOKEN)fail("WAWP_WEBHOOK_NOT_CONFIGURED",503);
  const params=new URL(req.url).searchParams.getAll("secret");
  const header=req.headers.get("x-wawp-webhook-secret");
  if(params.length>1 || (header!==null && params.length && header!==params[0]))fail("UNAUTHENTICATED",401);
  const received=header??params[0]??"";
  const expected=Buffer.from(secret),given=Buffer.from(received);
  if(given.length!==expected.length || !timingSafeEqual(expected,given))fail("UNAUTHENTICATED",401);
  if(!await quota(req,"wawp-webhook",240))fail("RATE_LIMITED",429);
  if(!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))fail("VALIDATION_ERROR",422);
  const reader=req.body?.getReader();if(!reader)fail("VALIDATION_ERROR",422);
  const parts:Uint8Array[]=[];let size=0;
  for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;
    if(size>32768){await reader.cancel();fail("PAYLOAD_TOO_LARGE",413);}parts.push(r.value);}
  return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
}
export async function receiveWawp(pool:Pool,value:unknown) {
  if(!env().WHATSAPP_INBOUND_ENABLED)fail("WHATSAPP_INBOUND_GATE_CLOSED",503);
  const normalized=normalizeWawp(value);
  if(normalized.kind==="message")return importConversations(pool,normalized.input,digest(normalized.input));
  return transact(pool,async c=>{
    // Same agenda-first order as send/result/import. ACK never changes a booking.
    await c.query("SELECT pg_advisory_xact_lock(731042,1)");
    await c.query(`INSERT INTO wawp_message_receipts(external_message_id,provider_chat_id,ack) VALUES($1,$2,$3)
      ON CONFLICT(external_message_id) DO UPDATE SET ack=greatest(wawp_message_receipts.ack,EXCLUDED.ack),
      updated_at=clock_timestamp() WHERE wawp_message_receipts.provider_chat_id=EXCLUDED.provider_chat_id`,
    [normalized.id,normalized.chat,normalized.ack]);
    await c.query(`UPDATE notifications n SET delivery_status=CASE
      WHEN r.ack>=3 THEN 'read' WHEN r.ack>=2 THEN 'delivered' WHEN r.ack>=0 THEN 'pending' ELSE 'failed' END
      FROM wawp_message_receipts r WHERE r.external_message_id=$1 AND n.external_message_id=r.external_message_id
      AND n.channel='whatsapp' AND n.recipient=$2`,[normalized.id,"+"+normalized.chat.split("@")[0]]);
    return {processed:true};
  });
}
