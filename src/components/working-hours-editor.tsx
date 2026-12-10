"use client";
import { useCallback,useEffect,useId,useState,type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { TimeInput,timeInputPattern } from "@/components/ui/time-input";
import { afternoonBreakMinutes,clockLabel,clockMinutes } from "@/lib/working-hours";

type Span={startTime:string;endTime:string};
type Day={weekday:number;open:boolean;afternoon:boolean;spans:Span[]};
type Rule=Span&{weekday:number;active:boolean};
type Schedule={version:string;rules:Rule[];mixed:boolean;timezone:string;canEdit:boolean;enabled:boolean};
const weekdays=[{weekday:1,label:"Lunes"},{weekday:2,label:"Martes"},{weekday:3,label:"Miércoles"},{weekday:4,label:"Jueves"},{weekday:5,label:"Viernes"},{weekday:6,label:"Sábado"},{weekday:0,label:"Domingo"}];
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
  const spans=rules.filter(r=>r.active&&r.weekday===weekday).map(({startTime,endTime})=>({startTime,endTime})).slice(0,2);
  return {weekday,open:spans.length>0,afternoon:spans.length>1,spans:spans.length?spans:[{startTime:"",endTime:""}]};
 });
}

export function WorkingHoursEditor({onSaved}:{onSaved?:()=>void}){
 const editorId=useId();
 const [schedule,setSchedule]=useState<Schedule|null>(null),[days,setDays]=useState<Day[]>([]);
 const [busy,setBusy]=useState(true),[error,setError]=useState(""),[message,setMessage]=useState(""),[unify,setUnify]=useState(false);
 const [adjustment,setAdjustment]=useState("");
 const unsupported=!!schedule&&weekdays.some(day=>schedule.rules.filter(r=>r.active&&r.weekday===day.weekday).length>2);
 const apply=useCallback((data:Schedule)=>{setSchedule(data);setDays(daysFrom(data.rules));setUnify(false);setAdjustment("");},[]);
 const load=useCallback(async(signal?:AbortSignal)=>{
  setBusy(true);setError("");setMessage("");
  try{const data=await request("GET",undefined,undefined,signal);if(!signal?.aborted)apply(data);}
  catch(e){if(!signal?.aborted)setError(e instanceof Error?e.message:"No se puede cargar el horario.");}
  finally{if(!signal?.aborted)setBusy(false);}
 },[apply]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
 function update(weekday:number,change:(day:Day)=>Day){
  const before=days.find(day=>day.weekday===weekday);if(!before)return;
  let after=change(before),notice="";
  if(after.open&&after.afternoon&&(after.spans[0].endTime!==before.spans[0].endTime||!before.afternoon||!before.open)){
   const morningEnd=clockMinutes(after.spans[0].endTime);
   if(morningEnd!==null){
    const minimum=morningEnd+afternoonBreakMinutes;
    if(minimum>=1439)notice="No queda tiempo para una tarde con una hora de pausa y cierre en el mismo día. Adelanta el cierre de mañana o desactiva Tarde.";
    else{
     const afternoon=after.spans[1]??{startTime:"",endTime:""};
     const start=clockMinutes(afternoon.startTime),end=clockMinutes(afternoon.endTime);
     const nextStart=start===null||start<minimum?minimum:start;
     if(nextStart>=1439)notice="La apertura de tarde no deja tiempo para cerrar en el mismo día. Revisa sus horas.";
     else{
      const nextEnd=end!==null&&end<=nextStart?nextStart+1:end;
      const changed=start!==nextStart||end!==nextEnd;
      if(changed){
       after={...after,spans:[after.spans[0],{startTime:clockLabel(nextStart)!,endTime:nextEnd===null?afternoon.endTime:clockLabel(nextEnd)!}]};
       notice="Se ha ajustado la tarde para respetar al menos 1 hora de pausa. Revisa sus horas.";
      }
     }
    }
   }
  }
  setDays(current=>current.map(day=>day.weekday===weekday?after:day));setMessage("");setAdjustment(notice);
 }
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!schedule||busy||!schedule.canEdit||unsupported)return;
  setError("");setMessage("");
  const rules:Rule[]=[];
  for(const day of days.filter(d=>d.open)){
   const spans=day.spans.slice(0,day.afternoon?2:1);
   if(spans.length!==(day.afternoon?2:1)||spans.some(s=>!new RegExp("^"+timeInputPattern+"$").test(s.startTime)||!new RegExp("^"+timeInputPattern+"$").test(s.endTime)||s.startTime>=s.endTime)){
    setError("Cada día abierto necesita al menos un horario válido en formato 24 h, con apertura anterior al cierre.");return;
   }
   if(day.afternoon&&clockMinutes(spans[1].startTime)!<clockMinutes(spans[0].endTime)!+afternoonBreakMinutes){
    setError("La tarde debe empezar al menos 1 hora después del cierre de mañana.");return;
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
  <p className="muted">Configura la mañana y, si hay consulta, activa la tarde. El selector ofrece horas de 08:00 a 20:00 cada 15 minutos; también puedes escribir HH:mm. Las citas existentes no se modifican.</p>
  {busy&&!schedule&&<p role="status">Cargando horario…</p>}
  <p role="alert" className="form-message">{error}</p>
  <p role="status" aria-live="polite">{message}</p>
  {adjustment&&<p role="status" className="notice">{adjustment}</p>}
  {schedule&&<form onSubmit={save}>
   {!schedule.canEdit&&<p className="notice">No hay una agenda configurada. Contacta con administración técnica.</p>}
   {unsupported&&<p className="notice" role="alert">Hay días guardados con más de dos horarios. Requieren revisión técnica antes de editarlos aquí; no se eliminará ninguno automáticamente.</p>}
   {schedule.canEdit&&!schedule.enabled&&<p className="notice">El horario se puede guardar, pero la atención aún no está habilitada. No se ofrecerán horas hasta habilitarla.</p>}
   {schedule.mixed&&<div className="notice"><p>Los horarios actuales no coinciden. Se muestra uno como punto de partida; guardar aplicará esta misma semana a toda la agenda.</p>
    <label className="check"><input type="checkbox" checked={unify} onChange={e=>setUnify(e.target.checked)} disabled={busy} required/>Confirmo que quiero unificar el horario laborable.</label>
   </div>}
   <div className="working-week">{days.map(day=>{
    const name=weekdays.find(d=>d.weekday===day.weekday)!.label;
    const morningEnd=clockMinutes(day.spans[0].endTime),afternoonStart=clockMinutes(day.spans[1]?.startTime??"");
    return <fieldset key={day.weekday} className="working-day" disabled={busy||!schedule.canEdit||unsupported}>
     <legend>{name}</legend>
     <div className="working-day-toggles">
     <button type="button" className="timezone-switch" role="switch" aria-checked={day.open} aria-label={`${name}: abierto`}
      aria-controls={day.open?`${editorId}-day-${day.weekday}`:undefined}
      onClick={()=>update(day.weekday,d=>({...d,open:!d.open}))}>
      <span className="timezone-switch-track" aria-hidden="true"><span className="timezone-switch-thumb"/></span><span>{day.open?"Abierto":"Cerrado"}</span>
     </button>
      <button type="button" className="timezone-switch" role="switch" aria-checked={day.afternoon} aria-label={`${name}: tarde`}
       disabled={!day.open} aria-controls={day.open&&day.afternoon?`${editorId}-afternoon-${day.weekday}`:undefined}
       onClick={()=>update(day.weekday,d=>({...d,afternoon:!d.afternoon,spans:d.spans.length>1?d.spans:[...d.spans,{startTime:"",endTime:""}]}))}>
       <span className="timezone-switch-track" aria-hidden="true"><span className="timezone-switch-thumb"/></span><span>Tarde</span>
      </button>
     </div>
     {day.open?<div id={`${editorId}-day-${day.weekday}`} className="working-day-spans">
      <h4><Badge className="working-period-badge working-period-morning">Mañana</Badge></h4>
      <div className="working-span">
      <TimeInput label="Apertura" accessibleLabel={`${name}, mañana: apertura`} value={day.spans[0].startTime} disabled={busy||!schedule.canEdit||unsupported}
       onChange={value=>update(day.weekday,d=>({...d,spans:d.spans.map((s,i)=>i===0?{...s,startTime:value}:s)}))}/>
      <TimeInput label="Cierre" accessibleLabel={`${name}, mañana: cierre`} value={day.spans[0].endTime} disabled={busy||!schedule.canEdit||unsupported}
       onChange={value=>update(day.weekday,d=>({...d,spans:d.spans.map((s,i)=>i===0?{...s,endTime:value}:s)}))}/>
      </div>
      {day.afternoon&&<><h4><Badge className="working-period-badge working-period-afternoon">Tarde</Badge></h4><div className="working-span" id={`${editorId}-afternoon-${day.weekday}`}>
      <TimeInput label="Apertura" accessibleLabel={`${name}, tarde: apertura`} value={day.spans[1]?.startTime??""} disabled={busy||!schedule.canEdit||unsupported||morningEnd===null}
       minMinutes={morningEnd===null?0:morningEnd+afternoonBreakMinutes}
       onChange={value=>update(day.weekday,d=>({...d,spans:d.spans.map((s,i)=>i===1?{...s,startTime:value}:s)}))}/>
      <TimeInput label="Cierre" accessibleLabel={`${name}, tarde: cierre`} value={day.spans[1]?.endTime??""} disabled={busy||!schedule.canEdit||unsupported||afternoonStart===null}
       minMinutes={afternoonStart===null?0:afternoonStart+1}
       onChange={value=>update(day.weekday,d=>({...d,spans:d.spans.map((s,i)=>i===1?{...s,endTime:value}:s)}))}/>
      </div></>}
     </div>:<p className="muted">No se ofrecen horas este día.</p>}
    </fieldset>;
   })}</div>
   {!days.some(d=>d.open)&&<p className="notice">La semana está cerrada. Al guardar no se ofrecerán nuevas horas.</p>}
   <div className="actions"><Button type="submit" disabled={busy||!schedule.canEdit||unsupported}>{busy?"Guardando…":"Guardar horario laborable"}</Button></div>
  </form>}
  <Button type="button" variant="secondary" disabled={busy} onClick={()=>void load()}>Recargar horario</Button>
 </section>;
}
