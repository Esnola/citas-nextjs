import { db } from "@/server/db";
import { book } from "@/server/services/scheduling";
import { wakeDispatcher } from "@/server/services/notification-wakeup";
import { handle,json,identity,origin,body,key,quota,limited } from "@/server/services/api";
export function POST(req:Request){return handle(async()=>{
 origin(req);const actor=await identity();if(actor instanceof Response)return actor;
 if(!await quota(req,'booking',10,actor.id))return limited();
 const value=await book(db(),actor,await body(req),key(req));
 wakeDispatcher();return json(value,201);
});}
