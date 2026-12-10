import { db } from "@/server/db";
import { handle,identity,json,origin,body,quota,limited } from "@/server/services/api";
import { previewTemplate } from "@/server/services/message-templates";
export const runtime="nodejs";
export function POST(req:Request){return handle(async()=>{origin(req);const a=await identity("admin");if(a instanceof Response)return a;if(!await quota(req,"message-preview",60,a.id))return limited();return json(previewTemplate(a,await body(req)));});}
