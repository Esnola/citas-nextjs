import { db } from "@/server/db";
import { handle,identity,json,origin,body,quota,limited } from "@/server/services/api";
import { listConversations } from "@/server/services/conversations";
export const runtime="nodejs";
export function GET(req:Request){return handle(async()=>{const a=await identity("admin");if(a instanceof Response)return a;return json(await listConversations(db(),a,Object.fromEntries(new URL(req.url).searchParams)));});}
