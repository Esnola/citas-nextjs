"use client";
import { useEffect,useRef,useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { nextCalendarDate } from "@/lib/calendar-date";
type Slot={startUtc:string;endUtc:string;labelLocal:string;available:boolean};
type Profile={name:string|null;email:string;phoneE164:string|null;timezone:string};
async function request(url:string,method="GET",data?:unknown,key?:string){
 const r=await fetch(url,{method,headers:{"Content-Type":"application/json",...(key?{"Idempotency-Key":key}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const v=await r.json();if(!r.ok)throw new Error(v.error?.message??"No se pudo completar la solicitud.");return v;
}
export default function BookingWizard({enabled,channels,rescheduleId}:{enabled:boolean;channels:("email"|"whatsapp")[];rescheduleId?:string}){
 const router=useRouter();
 const [day,setDay]=useState(()=>new Date().toISOString().slice(0,10));
 const [tz,setTz]=useState("Europe/Madrid"),[slots,setSlots]=useState<Slot[]>([]),[selected,setSelected]=useState<Slot|null>(null);
 const [step,setStep]=useState(1),[pending,setPending]=useState(false),[message,setMessage]=useState(""),[profile,setProfile]=useState<Profile|null>(null);
 const heading=useRef<HTMLHeadingElement>(null),attemptKey=useRef<string|null>(null);
 useEffect(()=>{queueMicrotask(()=>{const saved=sessionStorage.getItem("bookingSelection");if(saved){try{const v=JSON.parse(saved);setSelected(v.slot);setDay(v.day);setTz(v.tz);}catch{sessionStorage.removeItem("bookingSelection");}}});},[]);
 useEffect(()=>{if(step===2)heading.current?.focus();},[step]);
 async function load(){
  setPending(true);setMessage("");setSelected(null);
  try{const v=await request("/api/v1/availability?"+new URLSearchParams({from:day,to:nextCalendarDate(day),tz}));setSlots(v.slots);if(!v.slots.length)setMessage("No hay horarios disponibles ese día. Prueba otra fecha.");}
  catch(e){setMessage((e as Error).message);}finally{setPending(false);}
 }
 async function next(){
  if(!selected)return;
  sessionStorage.setItem("bookingSelection",JSON.stringify({slot:selected,day,tz}));
  setPending(true);setMessage("");
  try{
   const response=await fetch("/api/v1/me/profile");
   if(response.status===401){router.push("/login?returnTo="+encodeURIComponent(rescheduleId?`/mis-citas/${rescheduleId}/reprogramar`:"/reservar"));return;}
   const v=await response.json();if(!response.ok)throw new Error("No se pudo cargar tu perfil.");
   setProfile(v);setStep(2);
  }catch(e){setMessage((e as Error).message);}finally{setPending(false);}
 }
 return <section className="booking-panel" aria-busy={pending}>
  {!enabled&&<div className="notice" role="status"><strong>Reservas aún no habilitadas</strong><p>Puedes consultar horarios. Antes de abrir las reservas, la clínica debe completar su configuración. No se están enviando avisos.</p></div>}
  <h2 ref={heading} tabIndex={-1}>{step===1?"1. Día y hora":"2. Revisa y confirma"}</h2>
  {step===1?<><div className="field-row"><label>Fecha en la clínica<input type="date" value={day} required onChange={e=>{setDay(e.target.value);setSelected(null);setSlots([]);attemptKey.current=null;}}/></label><label>Zona para mostrar las horas<select value={tz} onChange={e=>{setTz(e.target.value);setSelected(null);setSlots([]);attemptKey.current=null;}}><option value="Europe/Madrid">Madrid</option><option value="America/New_York">Nueva York</option><option value="UTC">UTC</option></select></label></div>
   <Button onClick={load} disabled={pending||!day}>{pending?"Buscando…":"Consultar horarios"}</Button>
   {slots.length>0&&<fieldset className="slot-list"><legend>Horarios disponibles</legend>{slots.map(slot=><label key={slot.startUtc} className={selected?.startUtc===slot.startUtc?"slot selected":"slot"}><input type="radio" name="slot" checked={selected?.startUtc===slot.startUtc} onChange={()=>{setSelected(slot);attemptKey.current=null;}}/><span>{slot.labelLocal}</span></label>)}</fieldset>}
   {selected&&<p className="selection">Tu elección: <strong>{selected.labelLocal}</strong></p>}
   <Button onClick={next} disabled={!enabled||!selected||pending}>Continuar</Button>
  </>:<form onSubmit={async e=>{
   e.preventDefault();if(!selected)return;const data=new FormData(e.currentTarget);setPending(true);setMessage("");
   try{
    if(!rescheduleId)await request("/api/v1/me/profile","PATCH",{name:String(data.get("name")),phoneE164:String(data.get("phone")),timezone:tz,notificationPreferences:channels.map(channel=>({channel,enabled:data.has(channel)})),privacyAcknowledgement:"booking-v1"});
    attemptKey.current??=crypto.randomUUID();
    const v=await request(rescheduleId?`/api/v1/appointments/${rescheduleId}/reschedule`:"/api/v1/appointments","POST",rescheduleId?{startsAt:selected.startUtc,tz}:{startsAt:selected.startUtc,tz,notes:String(data.get("notes")??""),channels:channels.filter(ch=>data.has(ch)),isFirstVisit:data.has("first"),insuranceProvider:String(data.get("insurance")??"")},attemptKey.current);
    sessionStorage.removeItem("bookingSelection");router.push(`/reservar/confirmacion/${v.appointment.id}`);
   }catch(err){setMessage((err as Error).message);}finally{setPending(false);}
  }}>
   <p className="selection">{selected?.labelLocal}</p>
   {!rescheduleId&&<><label>Nombre y apellidos<input name="name" defaultValue={profile?.name??""} autoComplete="name" minLength={2} maxLength={255} required/></label>
    <label>Correo verificado<input name="email" type="email" value={profile?.email??""} readOnly/></label>
    <label>Teléfono internacional<input name="phone" type="tel" defaultValue={profile?.phoneE164??""} placeholder="+34 612 345 678" autoComplete="tel" required maxLength={30}/></label>
    <label className="check"><input name="first" type="checkbox"/>Es mi primera visita (opcional)</label>
    <label>Seguro (opcional)<input name="insurance" maxLength={120}/></label>
    <label>Información para la clínica (opcional)<textarea name="notes" maxLength={2000}/><small>No se incluirá en los avisos ni en el calendario.</small></label>
    <fieldset><legend>Avisos de la cita</legend>{channels.map(ch=><label key={ch} className="check"><input type="checkbox" name={ch} defaultChecked/>{ch==="email"?"Correo electrónico":"WhatsApp"}</label>)}</fieldset>
    <label className="check"><input type="checkbox" required/>He leído el aviso de privacidad de preparación (booking-v1). No está aprobado para producción.</label>
   </>}
   <p className="muted">Al confirmar se guardará la cita y se programarán avisos. Este entorno no envía mensajes. Puedes gestionar cambios hasta 24 horas antes.</p>
   <div className="actions"><Button type="button" variant="secondary" onClick={()=>setStep(1)}>Volver</Button><Button type="submit" disabled={pending||!enabled}>{pending?"Confirmando…":rescheduleId?"Confirmar cambio":"Confirmar cita"}</Button></div>
  </form>}
  <p role="status" aria-live="polite" className="form-message">{message}</p><Link href="/mis-citas" className="subtle-link">Ir a mis citas</Link>
 </section>;
}
