import { quota,limited } from "@/server/services/api";
import { db } from "@/server/db";
import { cancel } from "@/server/services/scheduling";
import { wakeDispatcher } from "@/server/services/notification-wakeup";
import { handle,json,identity,origin,body,key } from "@/server/services/api";
export function POST(req:Request,ctx:{params:Promise<{id:string}>}){return handle(async()=>{
 origin(req);const actor=await identity();if(actor instanceof Response)return actor;
 if(!await quota(req,"appointment-cancel",10,actor.id))return limited();
 
 const value=await cancel(db(),actor,(await ctx.params).id,await body(req),key(req));
 wakeDispatcher();return json(value,200);
});}
