"use client";
import { useEffect,useRef,useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppointmentCalendar,type CalendarSlot } from "@/components/appointment-calendar";
type Profile={name:string|null;email:string;phoneE164:string|null;timezone:string};
async function request(url:string,method="GET",data?:unknown,key?:string){
 const r=await fetch(url,{method,headers:{"Content-Type":"application/json",...(key?{"Idempotency-Key":key}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const v=await r.json();if(!r.ok)throw Object.assign(new Error(v.error?.message??"No se pudo completar la solicitud."),{code:v.error?.code});return v;
}
export default function BookingWizard({enabled,channels,rescheduleId,clinicTimezone="Europe/Madrid"}:{enabled:boolean;channels:("email"|"whatsapp")[];rescheduleId?:string;clinicTimezone?:string}){
 const router=useRouter();
 const tz=clinicTimezone;
 const [selected,setSelected]=useState<CalendarSlot|null>(null),[calendarReady,setCalendarReady]=useState(false),[calendarRevision,setCalendarRevision]=useState(0);
 const [selectionValid,setSelectionValid]=useState(false);
 const [step,setStep]=useState(1),[pending,setPending]=useState(false),[message,setMessage]=useState(""),[profile,setProfile]=useState<Profile|null>(null);
 const heading=useRef<HTMLHeadingElement>(null),attemptKey=useRef<string|null>(null);
 useEffect(()=>{queueMicrotask(()=>{
  try{const saved=sessionStorage.getItem("bookingSelection");if(saved){const v=JSON.parse(saved);if(v.tz===tz&&v.slot?.available&&typeof v.slot.startUtc==="string"&&!Number.isNaN(Date.parse(v.slot.startUtc)))setSelected(v.slot);}}
  catch{/* Storage may be unavailable; booking can continue without restoring a selection. */}
  setCalendarReady(true);
 });},[tz]);
 useEffect(()=>{if(step===2)heading.current?.focus();},[step]);
 async function next(){
  if(!selected||!selectionValid)return;
  try{sessionStorage.setItem("bookingSelection",JSON.stringify({slot:selected,tz}));}catch{}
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
  {step===1?<>
   {calendarReady?<AppointmentCalendar key={tz} timezone={tz} value={selected} disabled={pending} refreshKey={calendarRevision} onValidityChange={setSelectionValid} onChange={slot=>{setSelected(slot);attemptKey.current=null;}}/>:<p role="status">Preparando calendario…</p>}
   {selected&&<p className="selection">Tu elección: <strong>{selected.labelLocal}</strong></p>}
   <Button onClick={next} disabled={!enabled||!selected||!selectionValid||pending}>Continuar</Button>
  </>:<form onSubmit={async e=>{
   e.preventDefault();if(!selected)return;const data=new FormData(e.currentTarget);setPending(true);setMessage("");
   try{
    if(!rescheduleId)await request("/api/v1/me/profile","PATCH",{name:String(data.get("name")),phoneE164:String(data.get("phone")),timezone:tz,notificationPreferences:channels.map(channel=>({channel,enabled:data.has(channel)})),privacyAcknowledgement:"booking-v1"});
    attemptKey.current??=crypto.randomUUID();
    const v=await request(rescheduleId?`/api/v1/appointments/${rescheduleId}/reschedule`:"/api/v1/appointments","POST",rescheduleId?{startsAt:selected.startUtc,tz}:{startsAt:selected.startUtc,tz,notes:String(data.get("notes")??""),channels:channels.filter(ch=>data.has(ch)),isFirstVisit:data.has("first"),insuranceProvider:String(data.get("insurance")??"")},attemptKey.current);
    try{sessionStorage.removeItem("bookingSelection");}catch{}router.push(`/reservar/confirmacion/${v.appointment.id}`);
   }catch(err){
    setMessage((err as Error).message);
    if((err as {code?:string}).code==="SLOT_TAKEN"){setSelected(null);setStep(1);setCalendarRevision(n=>n+1);attemptKey.current=null;}
   }finally{setPending(false);}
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
   <p className="muted">Al confirmar se guardará la cita y se programarán los avisos configurados. Los cambios dependen del plazo establecido por la clínica.</p>
   <div className="actions"><Button type="button" variant="secondary" onClick={()=>setStep(1)}>Volver</Button><Button type="submit" disabled={pending||!enabled}>{pending?"Confirmando…":rescheduleId?"Confirmar cambio":"Confirmar cita"}</Button></div>
  </form>}
  <p role="status" aria-live="polite" className="form-message">{message}</p><Link href="/mis-citas" className="subtle-link">Ir a mis citas</Link>
 </section>;
}
