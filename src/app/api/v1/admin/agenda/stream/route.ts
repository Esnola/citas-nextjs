import { randomUUID } from "node:crypto";
import { db } from "@/server/db";
import * as api from "@/server/services/api";
import { subscribe,healthy } from "@/server/services/realtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(req:Request){
 return api.handle(async()=>{
  const actor=await api.identity("admin");if(actor instanceof Response)return actor;
  if(!await api.quota(req,"agenda-stream",12,actor.id))return api.limited();
  const pool=db(),lease=randomUUID();
  const c=await pool.connect();
  try{
   await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(731042,2)");
   await c.query("DELETE FROM agenda_stream_leases WHERE expires_at<clock_timestamp()");
   const count=Number((await c.query("SELECT count(*) FROM agenda_stream_leases WHERE actor_id=$1",[actor.id])).rows[0].count);
   if(count>=3){await c.query("ROLLBACK");return api.limited();}
   await c.query("INSERT INTO agenda_stream_leases(id,actor_id,expires_at) VALUES($1,$2,clock_timestamp()+interval '70 seconds')",[lease,actor.id]);await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
  const encoder=new TextEncoder();let stop:()=>void=()=>{};
  const body=new ReadableStream<Uint8Array>({
   async start(controller){
    let closed=false,unsubscribe:(()=>void)|undefined;const timers:{heartbeat?:ReturnType<typeof setInterval>;deadline?:ReturnType<typeof setTimeout>}={};
    stop=()=>{if(closed)return;closed=true;clearInterval(timers.heartbeat);clearTimeout(timers.deadline);unsubscribe?.();req.signal.removeEventListener("abort",stop);void pool.query("DELETE FROM agenda_stream_leases WHERE id=$1",[lease]).catch(()=>{});try{controller.close();}catch{}};
    const send=()=>{if(!closed)controller.enqueue(encoder.encode("event: agenda-invalidated\ndata: {}\n\n"));};
    try{unsubscribe=await subscribe(send);if(closed){unsubscribe();return;}send();}
    catch{stop();return;}
    req.signal.addEventListener("abort",stop,{once:true});
    if(req.signal.aborted){stop();return;}
    timers.heartbeat=setInterval(()=>{void (async()=>{const current=await api.identity("admin");if(current instanceof Response||current.id!==actor.id||!healthy()){stop();return;}if(!closed)controller.enqueue(encoder.encode(": heartbeat\n\n"));})().catch(stop);},25000);
    timers.deadline=setTimeout(stop,60000);
   },
   cancel(){stop();},
  });
  return new Response(body,{headers:{"Content-Type":"text/event-stream","Cache-Control":"private, no-store, no-transform","X-Accel-Buffering":"no","Connection":"keep-alive"}});
 });
}
