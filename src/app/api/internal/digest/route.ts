import { db } from "@/server/db";
import { queueOperational } from "@/server/services/notification-ops";
import { signedBody } from "@/server/services/notification-http";
import { handle,json } from "@/server/services/api";
export function POST(req:Request){return handle(async()=>{const s=await signedBody(req);return json(await queueOperational(db(),"daily_digest",s.value,s.hash),202);});}
