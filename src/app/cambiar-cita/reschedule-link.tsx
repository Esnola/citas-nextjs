"use client";
import { useEffect,useRef,useState } from "react";
import { AppointmentCalendar,type CalendarSlot } from "@/components/appointment-calendar";
import { Button } from "@/components/ui/button";
type Details={startsAt:string;endsAt:string;clinic:{name:string;address:string;timezone:string}};
async function request(token:string,selection?:CalendarSlot,timezone?:string):Promise<Details>{
 const response=await fetch("/api/v1/appointment-change",{method:"POST",cache:"no-store",credentials:"omit",
  headers:{"Content-Type":"application/json"},body:JSON.stringify({token,...(selection?{change:{startsAt:selection.startUtc,tz:timezone}}:{})})});
 const data=await response.json();
 if(!response.ok)throw Object.assign(new Error(data.error?.message??"No se puede abrir el enlace. Inténtalo de nuevo o contacta con la clínica."),{code:data.error?.code});
 return data;
}
export default function RescheduleLink(){
 const token=useRef(""),started=useRef(false);
 const [details,setDetails]=useState<Details|null>(null),[selected,setSelected]=useState<CalendarSlot|null>(null);
 const [valid,setValid]=useState(false),[pending,setPending]=useState(true),[message,setMessage]=useState(""),[done,setDone]=useState(false),[blocked,setBlocked]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{
  if(started.current)return;started.current=true;
  // Fragment is not sent in HTTP URLs/referrers; remove it from this history entry.
  token.current=window.location.hash.slice(1);window.history.replaceState(null,"",window.location.pathname);
  if(!token.current){setMessage("Enlace no válido. Abre el enlace completo del aviso o contacta con la clínica.");setPending(false);return;}
  request(token.current).then(setDetails).catch(e=>setMessage(e.message)).finally(()=>setPending(false));
 },[]);
 const format=(iso:string)=>new Intl.DateTimeFormat("es-ES",{timeZone:details?.clinic.timezone,dateStyle:"full",timeStyle:"short",hourCycle:"h23"}).format(new Date(iso));
 if(done)return <div role="status"><h2>Cita cambiada</h2><p>{details?.clinic.name} · {details&&format(details.startsAt)}</p><p>El enlace anterior ya no permite más cambios.</p></div>;
 return <section className="booking-panel" aria-busy={pending}>
  {details&&<><h2>{details.clinic.name}</h2><p>{details.clinic.address}</p><p>Cita actual: <strong>{format(details.startsAt)}</strong></p><p>Se conservan los datos de tu cita. Solo eliges un nuevo día y hora.</p>
   {!blocked&&<form onSubmit={async e=>{
    e.preventDefault();if(!selected||!valid||pending)return;setPending(true);setMessage("");
    try{setDetails(await request(token.current,selected,details.clinic.timezone));token.current="";setDone(true);}
    catch(e){const error=e as Error&{code?:string};setMessage(error.message);
     if(error.code==="SLOT_TAKEN"||error.code==="SLOT_UNAVAILABLE"){setSelected(null);setRevision(n=>n+1);}
     if(["RESCHEDULE_LINK_INVALID","CANCELLATION_WINDOW_PASSED"].includes(error.code??"")){token.current="";setBlocked(true);}
    }finally{setPending(false);}
   }}>
    <AppointmentCalendar timezone={details.clinic.timezone} initialDate={details.startsAt} value={selected} onChange={setSelected} onValidityChange={setValid} disabled={pending} refreshKey={revision}/>
    {selected&&<p className="selection">Nuevo horario: <strong>{selected.labelLocal}</strong></p>}
    <Button type="submit" disabled={!selected||!valid||pending}>{pending?"Guardando…":"Confirmar cambio"}</Button>
   </form>}
  </>}
  {!details&&pending&&<p role="status">Validando enlace…</p>}
  <p role="status" aria-live="polite" className="form-message">{message}</p>
 </section>;
}
