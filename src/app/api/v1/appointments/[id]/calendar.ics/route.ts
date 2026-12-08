import { db } from "@/server/db";
import { detail } from "@/server/services/scheduling";
import { handle,identity } from "@/server/services/api";
const stamp=(s:string)=>s.replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
export function GET(_req:Request,ctx:{params:Promise<{id:string}>}){return handle(async()=>{
 const actor=await identity();if(actor instanceof Response)return actor;
 const {appointment:a}=await detail(db(),actor,(await ctx.params).id);
 const data=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Citas//Agenda//ES","BEGIN:VEVENT",`UID:${a.id}@citas.invalid`,`DTSTAMP:${stamp(new Date().toISOString())}`,`DTSTART:${stamp(a.startsAt)}`,`DTEND:${stamp(a.endsAt)}`,`STATUS:${a.status==="cancelled"?"CANCELLED":"CONFIRMED"}`,"SUMMARY:Cita", "END:VEVENT","END:VCALENDAR",""].join("\r\n");
 return new Response(data,{headers:{"Content-Type":"text/calendar; charset=utf-8","Content-Disposition":'attachment; filename="cita.ics"',"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
});}
