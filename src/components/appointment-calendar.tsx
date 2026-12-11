"use client";
import { useEffect,useId,useState } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { Button } from "@/components/ui/button";

export type CalendarSlot={startUtc:string;endUtc:string;labelLocal:string;available:boolean};
type Props={timezone:string;value:CalendarSlot|null;onChange:(slot:CalendarSlot|null)=>void;onValidityChange?:(valid:boolean)=>void;disabled?:boolean;refreshKey?:number;initialDate?:string};
const weekdays=["lunes","martes","miércoles","jueves","viernes","sábado","domingo"];
function dateOf(iso:string,zone:string){return Temporal.Instant.from(iso).toZonedDateTimeISO(zone).toPlainDate().toString();}
function dateLabel(date:string,options:Intl.DateTimeFormatOptions){
 return new Intl.DateTimeFormat("es-ES",{timeZone:"UTC",...options}).format(new Date(date+"T12:00:00Z"));
}

/** Shared booking control. Only the existing availability endpoint decides which slots are selectable. */
export function AppointmentCalendar({timezone,value,onChange,onValidityChange,disabled=false,refreshKey=0,initialDate}:Props){
 const id=useId();
 const [month,setMonth]=useState(()=>Temporal.PlainDate.from(value?dateOf(value.startUtc,timezone):initialDate?dateOf(initialDate,timezone):Temporal.Now.plainDateISO(timezone)).with({day:1}).toString());
 const [day,setDay]=useState(()=>value?dateOf(value.startUtc,timezone):initialDate?dateOf(initialDate,timezone):Temporal.Now.plainDateISO(timezone).toString());
 const [result,setResult]=useState<{key:string;slots:CalendarSlot[]}|null>(null);
 const [error,setError]=useState(""),[retry,setRetry]=useState(0);
 const key=`${month}:${timezone}:${refreshKey}:${retry}`;
 const loaded=result?.key===key;
 const slots=loaded?(result?.slots??[]):[];
 const first=Temporal.PlainDate.from(month);
 const today=Temporal.Now.plainDateISO(timezone).toString();
 const byDay=new Map<string,CalendarSlot[]>();
 for(const slot of slots){
  const date=dateOf(slot.startUtc,timezone),items=byDay.get(date)??[];
  items.push(slot);byDay.set(date,items);
 }
 const daySlots=byDay.get(day)??[];
 const monthTitle=dateLabel(month,{month:"long",year:"numeric"});
 const dayTitle=dateLabel(day,{weekday:"long",day:"numeric",month:"long"});
 const cells=Array.from({length:Math.ceil((first.dayOfWeek-1+first.daysInMonth)/7)*7},(_,index)=>{
  const n=index-first.dayOfWeek+2;
  return n>0&&n<=first.daysInMonth?first.with({day:n}).toString():null;
 });
 useEffect(()=>{
  const controller=new AbortController();
  setError("");
  void fetch("/api/v1/availability?"+new URLSearchParams({from:month,to:Temporal.PlainDate.from(month).add({months:1}).toString(),tz:timezone,includeTaken:"true"}),{signal:controller.signal,cache:"no-store"})
   .then(async response=>{
    const data=await response.json();
    if(!response.ok)throw new Error(data.error?.message??"No se pueden consultar los horarios.");
    if(controller.signal.aborted)return;
    const items:CalendarSlot[]=data.slots;
    setResult({key,slots:items});
    setDay(current=>items.some(s=>s.available&&dateOf(s.startUtc,timezone)===current)?current:(items.find(s=>s.available)?dateOf(items.find(s=>s.available)!.startUtc,timezone):month));
   })
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"No se pueden consultar los horarios.");});
  return()=>controller.abort();
 },[key,month,timezone]);
 useEffect(()=>{
  if(loaded&&value&&!result?.slots.some(s=>s.available&&s.startUtc===value.startUtc))onChange(null);
 },[loaded,result,value,onChange]);
 const selectionValid=loaded&&!!value&&!!result?.slots.some(s=>s.available&&s.startUtc===value.startUtc);
 useEffect(()=>{onValidityChange?.(selectionValid);},[onValidityChange,selectionValid]);
 function moveMonth(amount:number){
  onChange(null);setMonth(first.add({months:amount}).toString());
 }
 const time=(iso:string)=>new Intl.DateTimeFormat("es-ES",{timeZone:timezone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(iso));
 return <section className="appointment-calendar" aria-label="Seleccionar día y hora">
  <div className="calendar-layout" aria-busy={!loaded&&!error}>
   <div className="calendar-month">
    <div className="calendar-toolbar">
     <h3 id={id+"-month"}>{monthTitle}</h3>
     <div className="calendar-arrows">
      <Button type="button" variant="secondary" disabled={disabled||month<=today.slice(0,7)+"-01"} aria-label="Mes anterior" onClick={()=>moveMonth(-1)}>‹</Button>
      <Button type="button" variant="secondary" disabled={disabled} aria-label="Mes siguiente" onClick={()=>moveMonth(1)}>›</Button>
     </div>
    </div>
    <table className="calendar-grid" aria-labelledby={id+"-month"}>
     <thead><tr>{weekdays.map(d=><th scope="col" key={d}><abbr title={d}>{d.slice(0,1).toUpperCase()+d.slice(1,2)}</abbr></th>)}</tr></thead>
     <tbody>{Array.from({length:cells.length/7},(_,row)=><tr key={row}>{cells.slice(row*7,row*7+7).map((date,column)=><td key={date??"empty-"+column}>
      {date&&<Button type="button" variant={date===day?"default":"secondary"} className="calendar-day"
       disabled={disabled||!loaded||!(byDay.get(date)?.some(s=>s.available))}
       aria-label={dateLabel(date,{weekday:"long",day:"numeric",month:"long",year:"numeric"})+(date===today?", hoy":"")}
       aria-current={date===today?"date":undefined} aria-pressed={date===day}
       onClick={()=>{setDay(date);onChange(null);}}>
       {Temporal.PlainDate.from(date).day}{date===today&&<span className="calendar-today-dot" aria-hidden="true"/>}
      </Button>}
     </td>)}</tr>)}</tbody>
    </table>
    <p className="muted calendar-hint">Los días sin huecos no se pueden seleccionar.</p>
   </div>
   <div className="calendar-hours">
    <h3 id={id+"-day"}>{dayTitle}</h3>
    {!loaded&&!error&&<p role="status">Consultando horarios…</p>}
    {error&&<div role="alert"><p>{error}</p><Button type="button" variant="secondary" disabled={disabled} onClick={()=>setRetry(n=>n+1)}>Reintentar</Button></div>}
    {loaded&&<><p className="muted" role="status">{daySlots.some(s=>s.available)?"Elige una hora disponible.":"No hay huecos disponibles. Prueba otro día o mes."}</p>
     <div className="calendar-time-list" role="group" aria-labelledby={id+"-day"}>{daySlots.map(slot=><Button key={slot.startUtc} type="button"
      variant={value?.startUtc===slot.startUtc?"default":"secondary"} disabled={disabled||!slot.available}
      aria-pressed={value?.startUtc===slot.startUtc} aria-label={`${time(slot.startUtc)}${slot.available?"":", no disponible"}`}
      onClick={()=>onChange(slot)}>{time(slot.startUtc)}{!slot.available&&<small>Ocupada</small>}</Button>)}</div>
    </>}
   </div>
  </div>
 </section>;
}
