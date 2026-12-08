import { db } from "@/server/db";
import { env } from "@/server/env";
import { list } from "@/server/services/scheduling";
import { handle,json,identity } from "@/server/services/api";
export function GET(req:Request){return handle(async()=>{const actor=await identity();if(actor instanceof Response)return actor;return json(await list(db(),actor,Object.fromEntries(new URL(req.url).searchParams),env().AUTH_SECRET));});}
