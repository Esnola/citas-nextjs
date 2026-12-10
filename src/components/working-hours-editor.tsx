"use client";
import { useCallback,useEffect,useState,type FormEvent } from "react";
import { Button } from "@/components/ui/button";

type Span={startTime:string;endTime:string};
type Day={weekday:number;open:boolean;spans:Span[]};
type Rule=Span&{weekday:number;active:boolean};
type Schedule={version:string;rules:Rule[];mixed:boolean;timezone:string;canEdit:boolean;enabled:boolean};
const weekdays=[{weekday:1,label:"Lunes"},{weekday:2,label:"Martes"},{weekday:3,label:"Miércoles"},{weekday:4,label:"Jueves"},{weekday:5,label:"Viernes"},{weekday:6,label:"Sábado"},{weekday:0,label:"Domingo"}];
const timePattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]";
async function request(method:string,body?:unknown,version?:string,signal?:AbortSignal){
 const response=await fetch("/api/v1/admin/working-hours",{method,signal,cache:"no-store",
  headers:{"Content-Type":"application/json",...(version?{"If-Match":`"${version}"`}:{})},
  ...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json();
 if(!response.ok)throw new Error(data.error?.message??"No se puede guardar el horario. Recarga y revisa los datos.");
 return data;
}
function daysFrom(rules:Rule[]):Day[]{
 return weekdays.map(({weekday})=>{
  const spans=rules.filter(r=>r.active&&r.weekday===weekday).map(({startTime,endTime})=>({startTime,endTime}));
  return {weekday,open:spans.length>0,spans};
 });
}

export function WorkingHoursEditor({onSaved}:{onSaved?:()=>void}){
 const [schedule,setSchedule]=useState<Schedule|null>(null),[days,setDays]=useState<Day[]>([]);
 const [busy,setBusy]=useState(true),[error,setError]=useState(""),[message,setMessage]=useState(""),[unify,setUnify]=useState(false);
 const apply=useCallback((data:Schedule)=>{setSchedule(data);setDays(daysFrom(data.rules));setUnify(false);},[]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  setBusy(true);setError("");setMessage("");
  try{const data=await request("GET",undefined,undefined,signal);if(!signal?.aborted)apply(data);}
  catch(e){if(!signal?.aborted)setError(e instanceof Error?e.message:"No se puede cargar el horario.");}
  finally{if(!signal?.aborted)setBusy(false);}
 },[apply]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
 function update(weekday:number,change:(day:Day)=>Day){
  setDays(current=>current.map(day=>day.weekday===weekday?change(day):day));setMessage("");
 }
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!schedule||busy||!schedule.canEdit)return;
  setError("");setMessage("");
  const rules:Rule[]=[];
  for(const day of days.filter(d=>d.open)){
   const spans=[...day.spans].sort((a,b)=>a.startTime.localeCompare(b.startTime));
   if(!spans.length||spans.some(s=>!new RegExp("^"+timePattern+"$").test(s.startTime)||!new RegExp("^"+timePattern+"$").test(s.endTime)||s.startTime>=s.endTime)){
    setError("Cada día abierto necesita al menos un tramo válido en formato 24 h, con apertura anterior al cierre.");return;
   }
   if(spans.some((span,index)=>index>0&&spans[index-1].endTime>span.startTime)){
    setError("Los tramos de un mismo día no pueden solaparse.");return;
   }
   rules.push(...spans.map(span=>({...span,weekday:day.weekday,active:true})));
  }
  if(schedule.mixed&&!unify){setError("Confirma que deseas unificar el horario antes de guardar.");return;}
  setBusy(true);
  try{
   const data=await request("PUT",{rules},schedule.version);apply(data);
   setMessage(`Horario laborable guardado. ${data.affectedAppointments} citas futuras conservadas sin cambios.`);
   onSaved?.();
  }catch(e){setError(e instanceof Error?e.message:"No se puede guardar el horario.");}
  finally{setBusy(false);}
 }
 return <section className="working-hours" aria-label="Horario laborable" aria-busy={busy}>
  <h3>Horario laborable</h3>
  <p className="muted">Configura los días abiertos y sus tramos en formato 24 h (HH:mm). Se aplican a las nuevas horas disponibles del calendario; las citas existentes no se modifican.</p>
  {busy&&!schedule&&<p role="status">Cargando horario…</p>}
  <p role="alert" className="form-message">{error}</p>
  <p role="status" aria-live="polite">{message}</p>
  {schedule&&<form onSubmit={save}>
   {!schedule.canEdit&&<p className="notice">No hay una agenda configurada. Contacta con administración técnica.</p>}
   {schedule.canEdit&&!schedule.enabled&&<p className="notice">El horario se puede guardar, pero la atención aún no está habilitada. No se ofrecerán horas hasta habilitarla.</p>}
   {schedule.mixed&&<div className="notice"><p>Los horarios actuales no coinciden. Se muestra uno como punto de partida; guardar aplicará esta misma semana a toda la agenda.</p>
    <label className="check"><input type="checkbox" checked={unify} onChange={e=>setUnify(e.target.checked)} disabled={busy} required/>Confirmo que quiero unificar el horario laborable.</label>
   </div>}
   <div className="working-week">{days.map(day=>{
    const name=weekdays.find(d=>d.weekday===day.weekday)!.label;
    return <fieldset key={day.weekday} className="working-day" disabled={busy||!schedule.canEdit}>
     <legend>{name}</legend>
     <label className="check"><input type="checkbox" checked={day.open} aria-label={`${name}: abierto`}
      onChange={e=>update(day.weekday,d=>({...d,open:e.target.checked,spans:d.spans.length?d.spans:[{startTime:"",endTime:""}]}))}/>{day.open?"Abierto":"Cerrado"}</label>
     {day.open?<div className="working-day-spans">{day.spans.map((span,index)=><div className="working-span" key={index}>
      <label>Apertura<input type="text" aria-label={`${name}, tramo ${index+1}: apertura en formato 24 h`} placeholder="HH:mm" pattern={timePattern} maxLength={5} required value={span.startTime}
       onChange={e=>update(day.weekday,d=>({...d,spans:d.spans.map((s,i)=>i===index?{...s,startTime:e.target.value}:s)}))}/></label>
      <label>Cierre<input type="text" aria-label={`${name}, tramo ${index+1}: cierre en formato 24 h`} placeholder="HH:mm" pattern={timePattern} maxLength={5} required value={span.endTime}
       onChange={e=>update(day.weekday,d=>({...d,spans:d.spans.map((s,i)=>i===index?{...s,endTime:e.target.value}:s)}))}/></label>
      <Button type="button" variant="secondary" aria-label={`Quitar tramo ${index+1} del ${name.toLowerCase()}`} onClick={()=>update(day.weekday,d=>({...d,open:d.spans.length>1,spans:d.spans.filter((_,i)=>i!==index)}))}>Quitar tramo</Button>
     </div>)}
      <Button type="button" variant="secondary" onClick={()=>update(day.weekday,d=>({...d,spans:[...d.spans,{startTime:"",endTime:""}]}))}>Añadir tramo</Button>
     </div>:<p className="muted">No se ofrecen horas este día.</p>}
    </fieldset>;
   })}</div>
   {!days.some(d=>d.open)&&<p className="notice">La semana está cerrada. Al guardar no se ofrecerán nuevas horas.</p>}
   <div className="actions"><Button type="submit" disabled={busy||!schedule.canEdit}>{busy?"Guardando…":"Guardar horario laborable"}</Button></div>
  </form>}
  <Button type="button" variant="secondary" disabled={busy} onClick={()=>void load()}>Recargar horario</Button>
 </section>;
}
