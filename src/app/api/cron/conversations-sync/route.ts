import { db } from "@/server/db";
import { handle,json } from "@/server/services/api";
import { cronAuth } from "@/server/services/notification-http";
import { dispatchConversationSync } from "@/server/services/conversations";
export const runtime="nodejs";
export function POST(req:Request){return handle(async()=>{cronAuth(req);return json(await dispatchConversationSync(db()));});}
