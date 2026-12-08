import { db } from "@/server/db";
import { sweep } from "@/server/services/notification-engine";
import { cronAuth } from "@/server/services/notification-http";
import { handle,json } from "@/server/services/api";
export const runtime="nodejs";
export function POST(req:Request){return handle(async()=>{cronAuth(req);return json(await sweep(db()));});}
