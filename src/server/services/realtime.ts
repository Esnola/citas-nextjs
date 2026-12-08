import "server-only";
import { Client } from "pg";
import { env } from "../env";
type Callback=()=>void;
const shared=globalThis as unknown as {agendaListener?:{client:Client|null;callbacks:Set<Callback>;connecting:Promise<void>|null}};
const state=shared.agendaListener??={client:null,callbacks:new Set<Callback>(),connecting:null};
function invalidate(){for(const cb of state.callbacks)cb();}
async function connect(){
 if(state.client||state.connecting)return state.connecting;
 state.connecting=(async()=>{
  const e=env(),c=new Client({connectionString:e.DATABASE_URL,connectionTimeoutMillis:5000,ssl:e.DATABASE_TLS_MODE==="verify-full"?{rejectUnauthorized:true,ca:e.DATABASE_CA.replace(/\\n/g,"\n")}:false});
  const broken=()=>{if(state.client===c){state.client=null;invalidate();}void c.end().catch(()=>{});};
  c.on("error",broken);c.on("end",()=>{if(state.client===c){state.client=null;invalidate();}});
  c.on("notification",()=>invalidate());
  try{await c.connect();await c.query("LISTEN agenda_changed");state.client=c;invalidate();}
  catch{await c.end().catch(()=>{});throw new Error("Agenda listener unavailable");}
 })().finally(()=>{state.connecting=null;});
 return state.connecting;
}
export async function subscribe(callback:Callback){
 state.callbacks.add(callback);
 try{await connect();}catch{state.callbacks.delete(callback);throw new Error("Agenda listener unavailable");}
 return ()=>{state.callbacks.delete(callback);if(!state.callbacks.size&&state.client){const c=state.client;state.client=null;void c.end().catch(()=>{});}};
}
export function healthy(){return state.client!==null;}
