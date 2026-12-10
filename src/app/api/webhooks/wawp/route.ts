import { db } from "@/server/db";
import { handle,json } from "@/server/services/api";
import { authenticatedWawpBody,receiveWawp } from "@/server/services/wawp-webhook";
import { wakeDispatcher } from "@/server/services/notification-wakeup";
export const runtime="nodejs";
export function POST(req:Request){return handle(async()=>{
  const value=await authenticatedWawpBody(req);
  const result=await receiveWawp(db(),value);
  wakeDispatcher(); // Enqueued ACK replies still pass outbox, consent and allowlist.
  return json(result);
});}
