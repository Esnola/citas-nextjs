import { db } from "@/server/db";
import { handle,json } from "@/server/services/api";
import { signedBody } from "@/server/services/notification-http";
import { conversationImport,importConversations } from "@/server/services/conversations";
import { fail } from "@/server/services/errors";
export const runtime="nodejs";
export function POST(req:Request){return handle(async()=>{const s=await signedBody(req),v=conversationImport.parse(s.value);if(v.source!=="sync")fail("INVALID_EVENT_SOURCE",422);return json(await importConversations(db(),v,s.hash));});}
