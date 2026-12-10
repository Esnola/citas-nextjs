import { db } from "@/server/db";
import { handle,identity,json,origin,body,quota,limited } from "@/server/services/api";
import { replyConversation } from "@/server/services/conversations";
import { wakeDispatcher } from "@/server/services/notification-wakeup";
export const runtime="nodejs";
export function POST(req:Request,ctx:{params:Promise<{id:string}>}){return handle(async()=>{origin(req);const a=await identity("admin");if(a instanceof Response)return a;if(!await quota(req,"conversation-reply",20,a.id))return limited();const r=await replyConversation(db(),a,(await ctx.params).id,await body(req));wakeDispatcher();return json(r,202);});}
