import { db } from "@/server/db";
import { availability } from "@/server/services/scheduling";
import { handle,json,quota,limited } from "@/server/services/api";
export function GET(req:Request){return handle(async()=>{if(!await quota(req,"availability",60))return limited();return json(await availability(db(),Object.fromEntries(new URL(req.url).searchParams)));});}
