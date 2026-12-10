import { db } from "@/server/db";
import { signedBody } from "@/server/services/notification-http";
import { handle,json } from "@/server/services/api";
import { conversationImport,importConversations } from "@/server/services/conversations";
import { fail } from "@/server/services/errors";
import { env } from "@/server/env";
export const runtime="nodejs";
// HMAC authenticates n8n, NOT Wawp. n8n retains its unconditional origin guard.
export function POST(req:Request){return handle(async()=>{
 if(!env().WHATSAPP_INBOUND_ENABLED)fail("WAWP_ORIGIN_NOT_CONFIGURED",503);
 const s=await signedBody(req);
 const v=conversationImport.parse(s.value);if(v.source!=="webhook")fail("INVALID_EVENT_SOURCE",422);
 return json(await importConversations(db(),v,s.hash));
});}
