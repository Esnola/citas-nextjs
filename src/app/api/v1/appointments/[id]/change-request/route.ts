import { db } from "@/server/db";
import { handle,identity,json,limited,origin,quota } from "@/server/services/api";
import { requestChange } from "@/server/services/scheduling";
import { wakeDispatcher } from "@/server/services/notification-wakeup";

export function POST(req:Request,ctx:{params:Promise<{id:string}>}){return handle(async()=>{
 origin(req);const actor=await identity();if(actor instanceof Response)return actor;
 if(!await quota(req,"appointment-change-request",10,actor.id))return limited();
 const result=await requestChange(db(),actor,(await ctx.params).id);
 wakeDispatcher();return json(result);
});}
