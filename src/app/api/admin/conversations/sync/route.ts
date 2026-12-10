import { db } from "@/server/db";
import { handle,identity,json,origin,body,quota,limited } from "@/server/services/api";
import { requestConversationSync } from "@/server/services/conversations";
export const runtime="nodejs";
export function POST(req:Request){return handle(async()=>{origin(req);const a=await identity("admin");if(a instanceof Response)return a;if(!await quota(req,"conversation-sync",3,a.id))return limited();return json(await requestConversationSync(db(),a,await body(req)),202);});}
