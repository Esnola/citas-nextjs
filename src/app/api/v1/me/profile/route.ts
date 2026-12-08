import { db } from "@/server/db";
import { getProfile,updateProfile } from "@/server/services/profile";
import { handle,json,identity,origin,body } from "@/server/services/api";
export function GET(){return handle(async()=>{const actor=await identity();if(actor instanceof Response)return actor;return json(await getProfile(db(),actor));});}
export function PATCH(req:Request){return handle(async()=>{origin(req);const actor=await identity();if(actor instanceof Response)return actor;return json(await updateProfile(db(),actor,await body(req)));});}
