import { db } from "@/server/db";
import { handle,identity,json,origin,body,quota,limited } from "@/server/services/api";
import { conversationThread } from "@/server/services/conversations";
export const runtime="nodejs";
export function GET(req:Request,ctx:{params:Promise<{id:string}>}){return handle(async()=>{const a=await identity("admin");if(a instanceof Response)return a;return json(await conversationThread(db(),a,(await ctx.params).id,new URL(req.url).searchParams.get("cursor")??undefined));});}
