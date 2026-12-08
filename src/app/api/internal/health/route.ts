import { operationalHealth,cronAuth } from "@/server/services/notification-http";
import { handle,json } from "@/server/services/api";
export const dynamic="force-dynamic";
export function GET(req:Request){return handle(async()=>{cronAuth(req);return json(await operationalHealth());});}
