import { db } from "@/server/db";
import { authorize } from "@/server/services/notification-engine";
import { signedBody,transportConfig } from "@/server/services/notification-http";
import { handle,json } from "@/server/services/api";
import { z } from "zod";
export const runtime="nodejs";
export function POST(req:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{
 const {id}=await context.params;z.uuid().parse(id);
 const signed=await signedBody(req);
 return json(await authorize(db(),id,signed.value,signed.hash,transportConfig()));
});}
