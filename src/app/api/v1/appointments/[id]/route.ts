import { db } from "@/server/db";
import { detail } from "@/server/services/scheduling";
import { handle,json,identity } from "@/server/services/api";
export function GET(_req:Request,ctx:{params:Promise<{id:string}>}){return handle(async()=>{const actor=await identity();if(actor instanceof Response)return actor;return json(await detail(db(),actor,(await ctx.params).id));});}
