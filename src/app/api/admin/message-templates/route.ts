import { db } from "@/server/db";
import { handle,identity,json,origin,body,quota,limited } from "@/server/services/api";
import { listTemplates,saveTemplate } from "@/server/services/message-templates";
export const runtime="nodejs";
export function GET(){return handle(async()=>{const a=await identity("admin");if(a instanceof Response)return a;return json(await listTemplates(db(),a));});}
export function PUT(req:Request){return handle(async()=>{origin(req);const a=await identity("admin");if(a instanceof Response)return a;if(!await quota(req,"message-templates",30,a.id))return limited();return json(await saveTemplate(db(),a,await body(req)));});}
