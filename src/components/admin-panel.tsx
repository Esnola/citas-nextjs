"use client";
import { cloneElement,isValidElement,useCallback,useEffect,useId,useRef,useState,type FormEvent,type ReactNode,type ReactElement } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { Button } from "@/components/ui/button";
import { AppointmentStatusBadge } from "@/components/appointment-status-badge";
import { appointmentStatuses } from "@/lib/appointment-status";
import { AppointmentCalendar,type CalendarSlot } from "@/components/appointment-calendar";

type Resource={id:string;name:string;active:boolean;version:number};
type Appointment={id:string;patientId:number;patientName:string;email:string;phoneE164:string;resourceId:string;resourceName:string;startsAt:string;endsAt:string;status:string;version:number;patientNotes:string|null;adminNotes:string|null;patientConfirmedAt:string|null;rescheduleRequestedAt:string|null};
type Block={id:string;resourceId:string;startsAt:string;endsAt:string;reason:string|null};
type Patient={id:number;name:string;email:string;phoneE164:string;timezone:string;active:boolean;version:number};
type Rule={weekday:number;startTime:string;endTime:string;active:boolean};
type Settings={version:number;clinicName:string;clinicAddress:string;timezone:string;durationMinutes:number;minNoticeMinutes:number;maxHorizonDays:number;cancellationWindowHours:number;reminderHours:number;reminderDays:number;emailEnabled:boolean;whatsappEnabled:boolean;bookingEnabled:boolean;calendarMirrorEnabled:boolean;googleCalendarId:string};
type Agenda={timezone:string;appointments:Appointment[];blocks:Block[];hours:{resourceId:string;startsAt:string;endsAt:string}[];truncated:boolean};
type PatientChannels=Record<"email"|"whatsapp",{enabled:boolean;optedOut:boolean}>;
const patientOrderKey="citas:admin:patient-order";
const noChannels:PatientChannels={email:{enabled:false,optedOut:false},whatsapp:{enabled:false,optedOut:false}};
const emptyAgenda:Agenda={timezone:"Europe/Madrid",appointments:[],blocks:[],hours:[],truncated:false};
async function request(path:string,method="GET",body?:unknown,version?:number,signal?:AbortSignal){
 const r=await fetch("/api/v1/admin/"+path,{method,signal,headers:{"Content-Type":"application/json",...(version?{"If-Match":`"${version}"`}:{}),...(method==="POST"?{"Idempotency-Key":crypto.randomUUID()}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 if(!r.ok){const e=await r.json().catch(()=>({}));throw new Error(`${e.error?.code??r.status}: ${e.error?.message??"No se ha guardado. Actualiza y revisa los datos."}`);}
 return r.status===204?{}:await r.json();
}
function Field({label,help,children}:{label:string;help?:string;children:ReactNode}){
 const helpId=useId();
 return <label>{label}{isValidElement(children)?cloneElement(children as ReactElement<{"aria-label"?:string;"aria-describedby"?:string}>,{"aria-label":label,...(help?{"aria-describedby":helpId}:{})}):children}{help&&<small id={helpId} className="block font-normal">{help}</small>}</label>;
}
function text(data:FormData,key:string){return String(data.get(key)??"");}
function utc(local:string,zone:string){return Temporal.PlainDateTime.from(local).toZonedDateTime(zone,{disambiguation:"reject"}).toInstant().toString({smallestUnit:"millisecond"});}
function local(iso:string,zone:string){return Temporal.Instant.from(iso).toZonedDateTimeISO(zone).toPlainDateTime().toString({smallestUnit:"minute"});}
function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current;if(d&&!d.open)d.showModal();},[]);
 return <dialog ref={ref} className="modal" aria-label={title} onClose={onClose} onClick={e=>{if(e.target===ref.current)onClose();}}><div className="modal-body">{children}</div></dialog>;
}
const days=["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
export function AdminPanel(){
 const [tab,setTab]=useState("agenda"),[resources,setResources]=useState<Resource[]>([]),[agenda,setAgenda]=useState<Agenda>(emptyAgenda),[settings,setSettings]=useState<Settings|null>(null);
 const [date,setDate]=useState(()=>Temporal.Now.plainDateISO("Europe/Madrid").toString()),[view,setView]=useState("day"),[resource,setResource]=useState(""),[search,setSearch]=useState("");
 const [message,setMessage]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[realtime,setRealtime]=useState(false),[selected,setSelected]=useState<Appointment|null>(null);
 const [rescheduleSlot,setRescheduleSlot]=useState<CalendarSlot|null>(null),[manualSlot,setManualSlot]=useState<CalendarSlot|null>(null),[calendarRevision,setCalendarRevision]=useState(0);
 const [rescheduleValid,setRescheduleValid]=useState(false),[manualValid,setManualValid]=useState(false);
 const [rules,setRules]=useState<Rule[]>([]),[ruleResource,setRuleResource]=useState<Resource|null>(null);
 const [patients,setPatients]=useState<Patient[]>([]),[patient,setPatient]=useState<Patient|null>(null),[history,setHistory]=useState<Appointment[]>([]),[patientQ,setPatientQ]=useState(""),[patientCursor,setPatientCursor]=useState<string|null>(null),[historyCursor,setHistoryCursor]=useState<string|null>(null),[patientOpen,setPatientOpen]=useState(false),[patientPending,setPatientPending]=useState(0),[patientChannels,setPatientChannels]=useState<PatientChannels>(noChannels);
 const [patientLoading,setPatientLoading]=useState(false);
 const [customTimezone,setCustomTimezone]=useState(false);
 const [patientOrder,setPatientOrder]=useState<number[]>([]);
 const [draggedPatient,setDraggedPatient]=useState<number|null>(null),[patientOrderMessage,setPatientOrderMessage]=useState("");
 const patientRequest=useRef(0);
 useEffect(()=>{
  try{
   const stored:unknown=JSON.parse(localStorage.getItem(patientOrderKey)??"[]");
   if(Array.isArray(stored))setPatientOrder([...new Set(stored.filter((id):id is number=>typeof id==="number"&&Number.isSafeInteger(id)&&id>0))]);
  }catch{/* Storage may be unavailable; ordering still works for this session. */}
 },[]);
 const patientRanks=new Map(patientOrder.map((id,index)=>[id,index]));
 const orderedPatients=[...patients].sort((a,b)=>(patientRanks.get(a.id)??Infinity)-(patientRanks.get(b.id)??Infinity));
 function movePatient(sourceId:number,targetId:number){
  if(sourceId===targetId||patientLoading)return;
  const visibleIds=orderedPatients.map(p=>p.id),from=visibleIds.indexOf(sourceId),to=visibleIds.indexOf(targetId);
  if(from<0||to<0)return;
  const fullOrder=[...new Set([...patientOrder,...visibleIds])],visibleSet=new Set(visibleIds);
  visibleIds.splice(from,1);visibleIds.splice(to,0,sourceId);
  let index=0;
  // Only replace visible slots: filtered-out patients keep their positions.
  const next=fullOrder.map(id=>visibleSet.has(id)?visibleIds[index++]:id);
  setPatientOrder(next);
  try{
   localStorage.setItem(patientOrderKey,JSON.stringify(next));
   setPatientOrderMessage(`Orden guardado en este navegador. Posición ${to+1} de ${visibleIds.length}.`);
  }catch{setPatientOrderMessage("Orden actualizado, pero no se pudo guardar en este navegador.");}
 }
 const zone=settings?.timezone??agenda.timezone;
 const range=useCallback(()=>{
  const from=Temporal.PlainDate.from(date).toZonedDateTime({timeZone:zone,plainTime:"00:00"});
  return new URLSearchParams({from:from.toInstant().toString({smallestUnit:"millisecond"}),to:from.add({days:view==="week"?7:1}).toInstant().toString({smallestUnit:"millisecond"}),...(resource?{resourceId:resource}:{})});
 },[date,view,resource,zone]);
 const refresh=useCallback(async()=>{
  const [a,r]=await Promise.all([request("agenda?"+range()),request("resources")]);setAgenda(a);setResources(r.items);
 },[range]);
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);setError("");setMessage("");try{await fn();setMessage(previous=>previous||"Guardado. La agenda está actualizada.");}catch(e){setError(e instanceof Error?e.message:"No se puede completar la operación.");}finally{setBusy(false);}};
 useEffect(()=>{let active=true;void Promise.all([request("settings"),request("resources")]).then(([s,r])=>{if(active){setSettings(s);setCustomTimezone(s.timezone!=="Europe/Madrid");setResources(r.items);}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
 useEffect(()=>{
  let active=true;const update=()=>{void refresh().catch(e=>{if(active)setError(e.message);});};update();
  const stream=new EventSource("/api/v1/admin/agenda/stream");
  stream.onopen=()=>{if(active)setRealtime(true);update();};
  stream.addEventListener("agenda-invalidated",update);
  stream.onerror=()=>{if(active)setRealtime(false);};
  const poll=setInterval(update,15000);window.addEventListener("focus",update);
  return()=>{active=false;stream.close();clearInterval(poll);window.removeEventListener("focus",update);};
 },[refresh]);
 const loadPatients=useCallback(async(cursor?:string,signal?:AbortSignal)=>{
  const sequence=++patientRequest.current;
  setPatientLoading(true);
  try{
   const q=new URLSearchParams({q:patientQ,...(cursor?{cursor}:{})});
   const r=await request("patients?"+q,"GET",undefined,undefined,signal);
   if(sequence===patientRequest.current&&!signal?.aborted){setPatients(r.items);setPatientCursor(r.nextCursor);}
  }finally{if(sequence===patientRequest.current&&!signal?.aborted)setPatientLoading(false);}
 },[patientQ]);
 useEffect(()=>{
  if(tab!=="patients")return;
  const controller=new AbortController();
  setPatientCursor(null);
  setPatientLoading(true);
  setError("");
  const timer=setTimeout(()=>{void loadPatients(undefined,controller.signal).catch(e=>{
   if(!controller.signal.aborted)setError(e instanceof Error?e.message:"No se pueden cargar los pacientes.");
  });},250);
  return()=>{clearTimeout(timer);controller.abort();patientRequest.current++;};
 },[tab,loadPatients]);
 async function openPatient(id:number,cursor?:string){const r=await request(`patients/${id}`+(cursor?"?cursor="+encodeURIComponent(cursor):""));setPatient(r.profile);setPatientPending(r.pendingAppointments??0);setPatientChannels(r.channels??noChannels);setHistory(r.items);setHistoryCursor(r.nextCursor);}
 const submit=(fn:(data:FormData)=>Promise<void>)=>(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const data=new FormData(e.currentTarget);void run(()=>fn(data));};
 const fmt=(iso:string)=>new Intl.DateTimeFormat("es-ES",{timeZone:zone,dateStyle:"medium",timeStyle:"short",hour12:false}).format(new Date(iso));
 const dayTitle=(d:string)=>new Intl.DateTimeFormat("es-ES",{timeZone:"UTC",weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date(d+"T12:00:00Z"));
 const visible=agenda.appointments.filter(a=>`${a.patientName} ${a.email} ${a.phoneE164}`.toLowerCase().includes(search.toLowerCase()));
 return <div className="admin-workspace">
  <header><p className="eyebrow">RECEPCIÓN</p><h1>Administración</h1><p className="muted">La cita confirmada no acredita que sus avisos hayan sido entregados.</p></header>
  <nav className="actions admin-tabs" aria-label="Administración">{[["agenda","Agenda"],["resources","Recursos y horarios"],["patients","Pacientes"],["manual","Cita manual"],["settings","Configuración"]].map(([key,label])=><Button key={key} variant={tab===key?"default":"secondary"} onClick={()=>{setTab(key);setError("");setMessage("");}} aria-current={tab===key?"page":undefined}>{label}</Button>)}</nav>
  <div role="status" aria-live="polite">{busy?"Guardando…":message}</div><p role="alert" className="form-message">{error}</p>
  {tab==="agenda"&&<section aria-labelledby="agenda-title"><h2 id="agenda-title">Agenda {view==="week"?"semanal":"diaria"}</h2>
   <p className="muted" role="status">{realtime?"En directo · SSE conectado":"Actualización reducida · consulta cada 15 segundos"}</p>
   <div className="booking-panel"><div className="field-row"><Field label="Fecha"><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="Vista"><select value={view} onChange={e=>setView(e.target.value)}><option value="day">Día</option><option value="week">Semana desde la fecha</option></select></Field><Field label="Recurso"><select value={resource} onChange={e=>setResource(e.target.value)}><option value="">Todos</option>{resources.map(r=><option key={r.id} value={r.id}>{r.name}{r.active?"":" (inactivo)"}</option>)}</select></Field><Field label="Buscar en la agenda"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nombre, correo o teléfono"/></Field></div><Button onClick={()=>void run(refresh)} disabled={busy}>Actualizar</Button></div>
   {agenda.truncated&&<p role="alert">El rango supera el límite operativo. Filtra por recurso o por día; esta vista no está completa.</p>}
   {Array.from({length:view==="week"?7:1},(_,i)=>Temporal.PlainDate.from(date).add({days:i}).toString()).map(day=><section key={day} className="agenda-day"><h3>{dayTitle(day)}</h3>
    <p className="muted">{agenda.hours.filter(h=>local(h.startsAt,zone).startsWith(day)).map(h=>`${resources.find(r=>r.id===h.resourceId)?.name??"Recurso"} ${local(h.startsAt,zone).slice(11)}–${local(h.endsAt,zone).slice(11)}`).join(" · ")||"Sin horario de apertura"}</p>
    {visible.filter(a=>local(a.startsAt,zone).startsWith(day)).map(a=><article key={a.id} className="agenda-entry"><div><strong>{fmt(a.startsAt)} · {a.patientName}</strong><p><AppointmentStatusBadge status={a.status}/></p>{a.status==="confirmed"&&(a.rescheduleRequestedAt?<p>WhatsApp: cambio de cita solicitado</p>:a.patientConfirmedAt?<p>WhatsApp: asistencia confirmada</p>:null)}</div><Button variant="secondary" onClick={()=>{setSelected(a);setRescheduleSlot(null);}}>Gestionar cita de {a.patientName}</Button></article>)}
    {!visible.some(a=>local(a.startsAt,zone).startsWith(day))&&<p>No hay citas en este día.</p>}
    {agenda.blocks.filter(b=>local(b.startsAt,zone).slice(0,10)<=day&&local(b.endsAt,zone).slice(0,10)>=day).map(b=><article key={b.id} className="notice"><strong>Bloqueo · {resources.find(r=>r.id===b.resourceId)?.name}</strong><p>{fmt(b.startsAt)} — {fmt(b.endsAt)}</p><p>{b.reason}</p><Button variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await request("time-off/"+b.id,"DELETE");await refresh();})}>Retirar bloqueo</Button></article>)}
   </section>)}
   {selected&&<section className="booking-panel" aria-label="Detalle de cita"><h2>Cita de {selected.patientName}</h2><p>{fmt(selected.startsAt)} · <AppointmentStatusBadge status={selected.status}/></p><p>{selected.email} · {selected.phoneE164}</p>{selected.status==="confirmed"&&(selected.rescheduleRequestedAt?<p role="status">Cambio solicitado por WhatsApp el {fmt(selected.rescheduleRequestedAt)}. Revisa la cita con el paciente antes de reprogramar.</p>:selected.patientConfirmedAt?<p>Asistencia confirmada por WhatsApp el {fmt(selected.patientConfirmedAt)}.</p>:null)}<p>Notas del paciente: {selected.patientNotes||"Sin notas"}</p>
    <form onSubmit={submit(async d=>{await request("appointments/"+selected.id,"PATCH",{adminNotes:text(d,"adminNotes"),...(text(d,"status")?{status:text(d,"status")}:{})},selected.version);setSelected(null);await refresh();})}>
     <Field label="Notas internas"><textarea name="adminNotes" maxLength={4000} defaultValue={selected.adminNotes??""}/></Field><Field label="Estado final (solo tras el inicio)"><select name="status"><option value="">Sin cambio</option><option value="completed">{appointmentStatuses.completed.label}</option><option value="no_show">{appointmentStatuses.no_show.label}</option></select></Field><Button disabled={busy}>Guardar detalle</Button>
    </form>
    {selected.status==="confirmed"&&<><form onSubmit={submit(async()=>{
     if(!rescheduleSlot||!rescheduleValid)throw new Error("Elige un día y una hora disponibles.");
     try{await request(`appointments/${selected.id}/reschedule`,"POST",{startsAt:rescheduleSlot.startUtc,tz:zone});setSelected(null);setRescheduleSlot(null);setCalendarRevision(n=>n+1);await refresh();}
     catch(e){setRescheduleSlot(null);setCalendarRevision(n=>n+1);throw e;}
    })}><h3>Cambiar día y hora</h3><p>La cita actual se conserva si el nuevo horario ya no está disponible.</p>
     <AppointmentCalendar key={selected.id+":"+zone} timezone={zone} value={rescheduleSlot} onChange={setRescheduleSlot} onValidityChange={setRescheduleValid} disabled={busy} refreshKey={calendarRevision}/>
     {rescheduleSlot&&<p className="selection">Nuevo horario: <strong>{rescheduleSlot.labelLocal}</strong></p>}
     <Button disabled={busy||!rescheduleSlot||!rescheduleValid}>Reprogramar cita</Button></form>
    <form onSubmit={submit(async()=>{await request(`appointments/${selected.id}/cancel`,"POST",{});setSelected(null);await refresh();})}><label className="check"><input type="checkbox" required/>Confirmo cancelar esta cita</label><Button variant="secondary" disabled={busy}>Cancelar cita</Button></form></>}
    <Button variant="secondary" onClick={()=>setSelected(null)}>Cerrar detalle</Button>
   </section>}
   <section className="booking-panel"><h2>Nuevo bloqueo</h2><form onSubmit={submit(async d=>{await request("time-off","POST",{resourceIds:d.getAll("resourceIds"),startsAt:utc(text(d,"startsAt"),zone),endsAt:utc(text(d,"endsAt"),zone),reason:text(d,"reason")});await refresh();})}>
    <fieldset><legend>Recursos afectados (todos o ninguno)</legend>{resources.map(r=><label className="check" key={r.id}><input type="checkbox" name="resourceIds" value={r.id}/>{r.name}</label>)}</fieldset><div className="field-row"><Field label="Inicio"><input name="startsAt" type="datetime-local" required/></Field><Field label="Fin"><input name="endsAt" type="datetime-local" required/></Field></div><Field label="Motivo interno (sin datos clínicos)"><input name="reason" maxLength={500}/></Field><Button disabled={busy}>Bloquear horario</Button>
   </form></section>
  </section>}
  {tab==="resources"&&<section><h2>Recursos y horarios</h2><p className="notice">Activa un segundo recurso solo si representa atención simultánea real. Cambiar horarios o desactivar no cancela citas existentes.</p>
   <div className="booking-panel"><form onSubmit={submit(async d=>{await request("resources","POST",{name:text(d,"name")});await refresh();})}><Field label="Nombre del nuevo recurso"><input name="name" maxLength={100} required/></Field><Button disabled={busy}>Añadir recurso inactivo</Button></form></div>
   {resources.map(r=><form key={r.id+":"+r.version} className="booking-panel" onSubmit={submit(async d=>{const out=await request("resources/"+r.id,"PUT",{name:text(d,"name"),active:d.has("active")},r.version);await refresh();setMessage(`Guardado. ${out.affectedAppointments} citas futuras conservadas; revisa excepciones.`);})}><Field label="Nombre del recurso"><input name="name" defaultValue={r.name} required maxLength={100}/></Field><label className="check"><input type="checkbox" name="active" defaultChecked={r.active}/>Activo</label><div className="actions"><Button disabled={busy}>Guardar recurso</Button><Button type="button" variant="secondary" disabled={busy} onClick={()=>void run(async()=>{const out=await request("availability?resourceId="+r.id);setRuleResource(out.resource);setRules(out.rules);})}>Editar horarios de {r.name}</Button><Button type="button" variant="secondary" disabled={busy} onClick={()=>void run(async()=>{await request("resources/"+r.id,"DELETE",undefined,r.version);await refresh();})}>Desactivar {r.name}</Button></div></form>)}
   {ruleResource&&<form className="booking-panel" onSubmit={submit(async()=>{const out=await request("availability","PUT",{resourceId:ruleResource.id,rules},ruleResource.version);setRuleResource({...ruleResource,version:out.version});await refresh();setMessage(`Horarios guardados; ${out.affectedAppointments} citas futuras conservadas.`);})}><h2>Horarios de {ruleResource.name}</h2>
    {rules.map((r,i)=><fieldset key={i} className="rule-row"><legend>Tramo {i+1}</legend><Field label="Día"><select value={r.weekday} onChange={e=>setRules(rules.map((x,j)=>i===j?{...x,weekday:Number(e.target.value)}:x))}>{days.map((d,n)=><option key={d} value={n}>{d}</option>)}</select></Field><Field label="Apertura"><input type="time" value={r.startTime} required onChange={e=>setRules(rules.map((x,j)=>i===j?{...x,startTime:e.target.value}:x))}/></Field><Field label="Cierre"><input type="time" value={r.endTime} required onChange={e=>setRules(rules.map((x,j)=>i===j?{...x,endTime:e.target.value}:x))}/></Field><label className="check"><input type="checkbox" checked={r.active} onChange={e=>setRules(rules.map((x,j)=>i===j?{...x,active:e.target.checked}:x))}/>Tramo activo</label><Button type="button" variant="secondary" onClick={()=>setRules(rules.filter((_,j)=>i!==j))}>Quitar tramo {i+1}</Button></fieldset>)}
    <div className="actions"><Button type="button" variant="secondary" onClick={()=>setRules([...rules,{weekday:1,startTime:"09:00",endTime:"13:00",active:true}])}>Añadir tramo</Button><Button disabled={busy}>Guardar horarios</Button></div>
   </form>}
  </section>}
  {tab==="manual"&&<section className="booking-panel"><h2>Crear cita manual</h2><p>La identidad existente por correo se reutiliza sin sobrescribirla. No se inicia sesión como paciente.</p>
   <form onSubmit={submit(async d=>{
    if(!manualSlot||!manualValid)throw new Error("Elige un día y una hora disponibles.");
    const channels=d.getAll("channels");
    try{const out=await request("appointments","POST",{...(text(d,"patientId")?{patientId:Number(text(d,"patientId"))}:{patient:{name:text(d,"name"),email:text(d,"email"),phoneE164:text(d,"phone"),timezone:zone}}),startsAt:manualSlot.startUtc,tz:zone,channels,force:false,...(text(d,"authorizationSource")?{authorizationSource:text(d,"authorizationSource")}:{ }),...(text(d,"exception")?{notificationExceptionReason:text(d,"exception")}:{ }),adminNotes:text(d,"adminNotes")});setSelected(null);setManualSlot(null);setCalendarRevision(n=>n+1);await refresh();setMessage(`Cita registrada: ${out.appointment.id}. Avisos en cola, no entregados.`);}
    catch(e){setManualSlot(null);setCalendarRevision(n=>n+1);throw e;}
   })}>
    <Field label="ID de paciente existente (o completa los tres datos siguientes)"><input name="patientId" type="number" min="1"/></Field><Field label="Nombre del nuevo paciente"><input name="name" maxLength={100}/></Field><Field label="Correo del nuevo paciente"><input name="email" type="email"/></Field><Field label="Teléfono internacional del nuevo paciente"><input name="phone" type="tel" placeholder="+34…"/></Field>
    <AppointmentCalendar key={zone} timezone={zone} value={manualSlot} onChange={setManualSlot} onValidityChange={setManualValid} disabled={busy} refreshKey={calendarRevision}/>
    {manualSlot&&<p className="selection">Horario elegido: <strong>{manualSlot.labelLocal}</strong></p>}
    <fieldset><legend>Canales autorizados</legend><label className="check"><input name="channels" type="checkbox" value="email"/>Correo</label><label className="check"><input name="channels" type="checkbox" value="whatsapp"/>WhatsApp</label></fieldset><Field label="Procedencia de autorización para avisos (no inventar consentimiento)"><input name="authorizationSource" maxLength={120}/></Field><Field label="Excepción si no hay canal autorizado (obligatoria sin canales)"><input name="exception" maxLength={500}/></Field><Field label="Notas internas"><textarea name="adminNotes" maxLength={4000}/></Field><Button disabled={busy||!manualSlot||!manualValid}>Crear cita manual</Button>
   </form>
  </section>}
  {tab==="patients"&&<section><h2>Pacientes</h2><div className="booking-panel patient-toolbar">
   <div className="patient-search"><label htmlFor="patient-search">Buscar paciente</label><div className="patient-search-input"><input id="patient-search" value={patientQ} onChange={e=>setPatientQ(e.target.value)} placeholder="Nombre, correo o teléfono" maxLength={100}/>{patientQ&&<button type="button" aria-label="Limpiar filtro de pacientes" onClick={()=>setPatientQ("")}>×</button>}</div></div>
   <Button variant="secondary" onClick={()=>{setPatient(null);setPatientChannels(noChannels);setHistory([]);setHistoryCursor(null);setError("");setPatientOpen(true);}}>Nuevo paciente</Button>
   </div><p className="muted" role="status" aria-live="polite">{patientLoading?"Filtrando pacientes…":""}</p>
   <p id="patient-order-help" className="muted">Arrastra las tarjetas o usa Anterior y Siguiente para ordenarlas. El orden solo se guarda en este navegador.</p>
   <p className="muted" role="status" aria-live="polite">{patientOrderMessage}</p>
   <ul className="patient-list" aria-busy={patientLoading} aria-describedby="patient-order-help">{orderedPatients.map((p,index)=><li key={p.id} draggable={!patientLoading} className={draggedPatient===p.id?"patient-dragging":undefined}
    onDragStart={e=>{setDraggedPatient(p.id);e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",String(p.id));}}
    onDragEnd={()=>setDraggedPatient(null)}
    onDragOver={e=>{if(draggedPatient!==null&&!patientLoading){e.preventDefault();e.dataTransfer.dropEffect="move";}}}
    onDrop={e=>{e.preventDefault();if(draggedPatient!==null)movePatient(draggedPatient,p.id);setDraggedPatient(null);}}>
    <strong>{p.name}</strong><p>#{p.id} · {p.email} · {p.phoneE164} · {p.active?"activo":"inactivo"}</p>
    <div className="patient-card-actions"><Button variant="secondary" aria-label={`Editar paciente ${p.name}`} onClick={()=>void run(async()=>{await openPatient(p.id);setPatientOpen(true);setMessage(" ");})}>Editar</Button>
     <Button type="button" variant="secondary" disabled={patientLoading||index===0} aria-label={`Mover a ${p.name} a la posición anterior`} onClick={()=>movePatient(p.id,orderedPatients[index-1].id)}>Anterior</Button>
     <Button type="button" variant="secondary" disabled={patientLoading||index===orderedPatients.length-1} aria-label={`Mover a ${p.name} a la posición siguiente`} onClick={()=>movePatient(p.id,orderedPatients[index+1].id)}>Siguiente</Button></div>
   </li>)}</ul>{!patientLoading&&!patients.length&&<p>No se han encontrado pacientes.</p>}{patientCursor&&<Button disabled={busy||patientLoading} onClick={()=>void run(()=>loadPatients(patientCursor))}>Siguiente página de pacientes</Button>}
   {patientOpen&&<Modal title={patient?"Editar paciente":"Alta de paciente"} onClose={()=>{setPatientOpen(false);setError("");}}>
    <form key={patient?.id??"new"} className="booking-panel" onSubmit={submit(async d=>{await request("patients"+(patient?"/"+patient.id:""),patient?"PUT":"POST",{name:text(d,"name"),email:text(d,"email"),phoneE164:text(d,"phone"),timezone:patient?.timezone??zone,active:d.has("active"),channels:d.getAll("channels")},patient?.version);await loadPatients();setPatientOpen(false);setMessage("Paciente guardado.");})}><h2>{patient?"Editar paciente":"Alta de paciente"}</h2><Field label="Nombre"><input name="name" defaultValue={patient?.name??""} required maxLength={100} autoFocus/></Field><Field label="Correo"><input name="email" type="email" defaultValue={patient?.email??""} maxLength={255} required/></Field><Field label="Teléfono E.164"><input name="phone" type="tel" defaultValue={patient?.phoneE164??""} required/></Field><fieldset><legend>Canales de aviso aprobados</legend>{(["email","whatsapp"] as const).map(ch=><label className="check" key={ch}><input name="channels" value={ch} type="checkbox" defaultChecked={patientChannels[ch].enabled} disabled={patientChannels[ch].optedOut}/>{ch==="email"?"Correo electrónico":"WhatsApp"}{patientChannels[ch].optedOut?" (el paciente se dio de baja de este canal)":""}</label>)}<p className="muted">Solo se envían avisos por los canales marcados.</p></fieldset><label className="check"><input name="active" type="checkbox" defaultChecked={patient?.active??true}/>Paciente activo (desactivar revoca sus sesiones, no cancela sus citas)</label>
     {error&&<p role="alert" className="form-message">{error}</p>}
     <div className="actions"><Button disabled={busy}>{busy?"Guardando…":"Guardar paciente"}</Button><Button type="button" variant="secondary" onClick={()=>{setPatientOpen(false);setError("");}}>Cancelar</Button>{patient&&<Button type="button" variant="secondary" className="danger" disabled={busy||patientPending>0} title={patientPending>0?"Tiene citas pendientes":undefined} onClick={()=>{if(!window.confirm(`¿Eliminar a ${patient.name}? Se borran sus datos personales y no se puede deshacer.`))return;void run(async()=>{await request(`patients/${patient.id}`,"DELETE",undefined,patient.version);await loadPatients();setPatientOpen(false);setPatient(null);setMessage("Paciente eliminado.");});}}>Eliminar paciente</Button>}</div>
     {patient&&patientPending>0&&<p className="muted">No se puede eliminar: tiene {patientPending} {patientPending===1?"cita pendiente":"citas pendientes"}. Cancélalas antes.</p>}
     {patient&&<section><h3>Historial de {patient.name}</h3>{history.map(a=><p key={a.id}>{fmt(a.startsAt)} · <AppointmentStatusBadge status={a.status}/></p>)}{!history.length&&<p>Sin citas registradas.</p>}{historyCursor&&<Button type="button" variant="secondary" onClick={()=>void run(()=>openPatient(patient.id,historyCursor))}>Siguiente página de historial</Button>}</section>}
    </form>
   </Modal>}
  </section>}
  {tab==="settings"&&settings&&<section className="booking-panel"><h2>Configuración de la clínica</h2><p className="notice">La versión protege contra cambios simultáneos. Los ajustes no reinterpretan citas existentes. Las credenciales y gates de transporte se gestionan fuera de esta pantalla.</p><form onSubmit={submit(async d=>{
   const payload={...settings,clinicName:text(d,"clinicName"),clinicAddress:text(d,"clinicAddress"),customTimezone,timezone:customTimezone?text(d,"timezone"):"Europe/Madrid",durationMinutes:Number(text(d,"duration")),minNoticeMinutes:Number(text(d,"notice")),maxHorizonDays:Number(text(d,"horizon")),cancellationWindowHours:Number(text(d,"cancel")),reminderHours:Number(text(d,"reminderHours")),reminderDays:Number(text(d,"reminderDays")),emailEnabled:d.has("emailEnabled"),whatsappEnabled:d.has("whatsappEnabled"),bookingEnabled:d.has("bookingEnabled")};
   const {version,...input}=payload;const out=await request("settings","PUT",{...input,calendarMirrorEnabled:d.has("calendarMirrorEnabled"),googleCalendarId:text(d,"googleCalendarId")},version);setSettings(await request("settings"));await refresh();setMessage(`Configuración guardada; recordatorio obligatorio de 2 horas conservado. ${out.affectedAppointments} citas futuras conservadas. ${out.warnings.join(" ")}`);
  })}>
   <div className="settings-fields">
    <Field label="Nombre de clínica"><input name="clinicName" defaultValue={settings.clinicName} maxLength={100}/></Field>
    <Field label="Dirección"><input name="clinicAddress" defaultValue={settings.clinicAddress} maxLength={500}/></Field>
    <div className="timezone-control">
     <button type="button" role="switch" aria-checked={customTimezone} aria-controls={customTimezone?"clinic-custom-timezone":undefined} className="timezone-switch" onClick={()=>setCustomTimezone(value=>!value)}>
      <span className="timezone-switch-track" aria-hidden="true"><span className="timezone-switch-thumb"/></span>
      <span>Personalizar zona horaria (por defecto Europe/Madrid)</span>
     </button>
     {customTimezone&&<input id="clinic-custom-timezone" name="timezone" aria-label="Zona horaria personalizada" defaultValue={settings.timezone||"Europe/Madrid"} required/>}
    </div>
    <Field label="Duración global (minutos)" help="Minutos que ocupa cada nueva cita. Las citas ya guardadas conservan su duración."><input name="duration" type="number" min="5" max="480" defaultValue={settings.durationMinutes} required/></Field>
    <Field label="Antelación mínima (minutos)" help="Tiempo mínimo desde ahora hasta el inicio al reservar o reprogramar. La creación manual forzada puede omitirlo."><input name="notice" type="number" min="0" defaultValue={settings.minNoticeMinutes} required/></Field>
    <Field label="Horizonte (días)" help="Máximo de días desde ahora para reservar o reprogramar, según la zona horaria de la clínica."><input name="horizon" type="number" min="1" max="365" defaultValue={settings.maxHorizonDays} required/></Field>
    <Field label="Ventana de cancelación (horas)" help="Horas de antelación exigidas al paciente para cancelar o cambiar una cita. El administrador no está sujeto a este plazo."><input name="cancel" type="number" min="0" max="720" defaultValue={settings.cancellationWindowHours} required/></Field>
    <Field label="Recordatorio: horas antes (1 a 8)"><select name="reminderHours" defaultValue={settings.reminderHours}>{Array.from({length:8},(_,i)=>i+1).map(n=><option key={n} value={n}>{n} {n===1?"hora":"horas"}</option>)}</select></Field>
    <Field label="Recordatorio: días antes (1 a 7)"><select name="reminderDays" defaultValue={settings.reminderDays}>{Array.from({length:7},(_,i)=>i+1).map(n=><option key={n} value={n}>{n} {n===1?"día":"días"}</option>)}</select></Field>
   </div>
   <p className="muted">Siempre se conserva el recordatorio obligatorio de 2 horas, además de las horas y días seleccionados. Los cambios se aplican a nuevos avisos; las citas ya creadas conservan su programación.</p>
   <p className="muted">El WhatsApp del centro se obtiene de la instancia Wawp conectada. Si no se puede resolver, el servidor puede definir CLINIC_NOTICE_WHATSAPP. El correo usa CLINIC_NOTICE_EMAIL. Los permisos de envío se mantienen.</p>
   <div className="settings-fields">{(["emailEnabled","whatsappEnabled","bookingEnabled"] as const).map((k,i)=><label className="check" key={k}><input name={k} type="checkbox" defaultChecked={settings[k]}/>{["Canal correo disponible","Canal WhatsApp disponible","Reservas públicas habilitadas (solo tras validar operación real)"][i]}</label>)}</div>
   <h3>Google Calendar: espejo de la agenda</h3>
   <label className="check"><input name="calendarMirrorEnabled" type="checkbox" defaultChecked={settings.calendarMirrorEnabled}/>Activar espejo app → Google Calendar</label>
   <Field label="ID del calendario de Google" help="ID de Integrar calendario, no su URL. Tras encolar eventos no se puede cambiar sin revisión operativa."><input name="googleCalendarId" defaultValue={settings.googleCalendarId} maxLength={254} autoComplete="off"/></Field>
   <p className="muted">La aplicación manda; Google no modifica citas ni bloquea horarios. Se copia el nombre del paciente en el título «Cita – Nombre Apellido», fecha y duración, sin teléfono, correo ni datos clínicos. El paciente no recibe invitaciones ni acceso al calendario. Desactivar pausa el espejo, no borra Google. Además requiere habilitación explícita del servidor y de n8n. Al activar se encolan las citas futuras.</p>
   <div className="actions"><Button disabled={busy}>Guardar configuración</Button></div>
  </form></section>}
 </div>;
}
