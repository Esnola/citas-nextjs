"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { AdminMessagingError, adminMessagingRequest, messagingError, type MessageTemplate } from "./api";
import styles from "./messaging.module.css";

const kinds: {value:MessageTemplate["kind"];label:string}[] = [
  {value:"confirmation",label:"Crear cita"},{value:"reschedule",label:"Modificar cita"},
  {value:"cancellation",label:"Cancelar cita"},{value:"reminder",label:"Recordatorio"},
];
const channels = [{value:"whatsapp",label:"WhatsApp"},{value:"email",label:"Correo electrónico"}] as const;
const variables = ["patientName","clinicName","clinicAddress","dateLabel","timeLabel","manageUrl"];
type Assignment = {kind:MessageTemplate["kind"];channel:MessageTemplate["channel"];template_id:string;version:number};
type Preview = {subject:string;message:string;list?:MessageTemplate["list"] & {description:string}};
const copy = (t:MessageTemplate):MessageTemplate => ({...t,list:{...t.list},buttons:t.buttons.map(b=>({...b}))});
function blank(channel:MessageTemplate["channel"]):MessageTemplate {
  return {name:"",kind:"confirmation",channel,subject:"Aviso de cita",body:"",buttons:[],version:1,interactive:false,
    list:{title:"Gestión de cita",footer:"Selecciona una opción",button:"Responder",section:"Tu cita"}};
}
function textLength(t:MessageTemplate){
  return t.body.length+(t.buttons.length ? "\n\nResponde con un número:\n".length+t.buttons.map((b,i)=>`${i+1}. ${b.label}`).join("\n").length : 0);
}
export function TemplatesEditor(){
  const [templates,setTemplates]=useState<MessageTemplate[]>([]);
  const [assignments,setAssignments]=useState<Assignment[]>([]);
  const [draft,setDraft]=useState<MessageTemplate|null>(null);
  const [loading,setLoading]=useState(true);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [conflict,setConflict]=useState(false);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [reload,setReload]=useState(0);
  const operation=useRef(false);
  const selected=useRef<string|undefined>(undefined);
  const saved=templates.find(t=>t.id===draft?.id);
  const dirty=!!draft&&JSON.stringify(draft)!==JSON.stringify(saved);
  const busy=loading||pending;
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError("");setConflict(false);setPreview(null);
    adminMessagingRequest<{templates:MessageTemplate[];assignments:Assignment[]}>("message-templates",{signal:controller.signal})
      .then(result=>{
        if(controller.signal.aborted)return;
        setTemplates(result.templates);setAssignments(result.assignments);
        const t=result.templates.find(t=>t.id===selected.current)??result.templates[0];
        setDraft(t?copy(t):null);
      }).catch(cause=>{if(!controller.signal.aborted)setError(messagingError(cause));})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[reload]);
  function update(t:MessageTemplate){setDraft(t);setPreview(null);setMessage("");}
  function discard(){return !dirty||window.confirm("Hay cambios sin guardar. ¿Descartarlos?");}
  function choose(id:string){
    if(busy||!discard())return;
    const t=templates.find(t=>t.id===id);selected.current=id;setDraft(t?copy(t):null);
    setConflict(false);setError("");setPreview(null);setMessage("");
  }
  function create(channel:MessageTemplate["channel"]){
    if(busy||!discard())return;
    selected.current=undefined;setDraft(blank(channel));setConflict(false);setError("");setPreview(null);setMessage("");
  }
  async function perform(action:"save"|"preview"|"delete"){
    if(!draft||operation.current)return;
    if(action==="delete"&&!window.confirm(`¿Eliminar la plantilla «${draft.name}»? Las plantillas asignadas no se pueden eliminar.`))return;
    operation.current=true;setPending(true);setError("");setMessage("");
    try {
      if(action==="preview"){
        setPreview(await adminMessagingRequest<Preview>("message-templates/preview",{method:"POST",body:draft}));
        setMessage("Vista previa con datos de muestra. No se ha enviado nada.");
      } else if(action==="delete"){
        await adminMessagingRequest("message-templates",{method:"DELETE",body:{id:draft.id,version:draft.version}});
        selected.current=undefined;setReload(n=>n+1);setMessage("Plantilla eliminada.");
      } else {
        const result=await adminMessagingRequest<{template:MessageTemplate}>("message-templates",{method:draft.id?"PUT":"POST",body:draft});
        setTemplates(current=>[...current.filter(t=>t.id!==result.template.id),result.template]);
        selected.current=result.template.id;setDraft(copy(result.template));setConflict(false);setPreview(null);
        setMessage(`Plantilla guardada, versión ${result.template.version}. No envía mensajes. Se aplicará a nuevos avisos encolados.`);
      }
    }catch(cause){
      setError(messagingError(cause));
      if(cause instanceof AdminMessagingError&&cause.status===412)setConflict(true);
    }finally{operation.current=false;setPending(false);}
  }
  async function assign(a:Assignment,templateId:string){
    if(operation.current)return;
    operation.current=true;setPending(true);setError("");setMessage("");
    try {
      const result=await adminMessagingRequest<{assignment:Assignment}>("message-templates/assignments",{
        method:"PUT",body:{kind:a.kind,channel:a.channel,templateId,version:a.version},
      });
      setAssignments(current=>current.map(x=>x.kind===a.kind&&x.channel===a.channel?result.assignment:x));
      setMessage("Asignación guardada. Solo afecta a nuevos avisos; no envía mensajes.");
    }catch(cause){setError(messagingError(cause));}
    finally{operation.current=false;setPending(false);}
  }
  return <div className={styles.workspace}>
    <section className="booking-panel" aria-label="Catálogo de plantillas">
      <h2>Catálogo de plantillas</h2>
      <label>Plantilla<select value={draft?.id??""} disabled={busy} onChange={e=>choose(e.target.value)}>
        <option value="" disabled>Nueva plantilla</option>
        {templates.map(t=><option key={t.id} value={t.id}>{t.name} · {t.channel==="email"?"Correo":"WhatsApp"}</option>)}
      </select></label>
      <div className="actions">
        {channels.map(c=><Button key={c.value} type="button" variant="secondary" disabled={busy} onClick={()=>create(c.value)}>Nueva de {c.label}</Button>)}
        <Button type="button" variant="secondary" disabled={busy} onClick={()=>{if(discard())setReload(n=>n+1);}}>Volver a cargar</Button>
      </div>
      <p className="muted">Crea, edita o elimina plantillas sin asignar. El canal no se cambia después de guardar.</p>
    </section>
    <p role="status" aria-live="polite">{loading?"Cargando plantillas…":message}</p>
    {error&&<div className="notice" role="alert"><p>{error}</p></div>}
    {conflict&&<div className="notice"><strong>La versión ha cambiado.</strong><p>Conservamos tu borrador. Cópialo si lo necesitas y vuelve a cargar antes de guardar.</p></div>}
    {draft&&<div className={styles.editorLayout}>
      <form className="booking-panel" onSubmit={e=>{e.preventDefault();void perform("save");}} aria-busy={pending}>
        <h2>{draft.id?"Editar plantilla":"Nueva plantilla"} · {draft.channel==="email"?"Correo":"WhatsApp"}</h2>
        <fieldset className={styles.plainFieldset} disabled={busy}>
          <legend className="sr-only">Contenido de la plantilla</legend>
          <label>Nombre<input value={draft.name} required maxLength={100} onChange={e=>update({...draft,name:e.target.value})}/></label>
          <label>Uso de referencia<select value={draft.kind} onChange={e=>update({...draft,kind:e.target.value as MessageTemplate["kind"]})}>
            {kinds.map(k=><option key={k.value} value={k.value}>{k.label}</option>)}
          </select></label>
          <p className="muted">El uso es orientativo: las asignaciones de abajo deciden qué plantilla recibe cada evento.</p>
          <label>Asunto o título administrativo<input value={draft.subject} required maxLength={120} onChange={e=>update({...draft,subject:e.target.value})}/></label>
          <label>Mensaje<textarea value={draft.body} required maxLength={999} rows={8} onChange={e=>update({...draft,body:e.target.value})}/></label>
          <p className="muted">{textLength(draft)} / 999 caracteres antes de sustituir variables, incluido el menú de respaldo.</p>
          <div className={styles.help}>
            <p>Solo información administrativa, sin datos clínicos. Una URL HTTPS como máximo. El servidor valida el tamaño final, también el de la lista.</p>
            <ul className={styles.variables}>{variables.map(v=><li key={v}><code>{`{{${v}}}`}</code></li>)}</ul>
          </div>
          {draft.channel==="whatsapp"&&<>
            <h3 className={styles.sectionTitle}>Opciones de respuesta</h3>
            <label><input type="checkbox" checked={draft.interactive} onChange={e=>update({...draft,interactive:e.target.checked})}/> Con lista nativa de Wawp</label>
            <p className="muted">Desactivado: texto con menú numérico. Activado: lista nativa si hay opciones. El menú numérico permanece como respaldo; nunca se reenvía automáticamente como texto tras un error de Wawp.</p>
            {draft.interactive&&<fieldset className={styles.option}>
              <legend>Ajustes de la lista</legend>
              {(["title","footer","button","section"] as const).map((key,i)=><label key={key}>{["Título","Pie","Texto del botón","Título de la sección"][i]}
                <input value={draft.list[key]} required maxLength={key==="button"?20:key==="section"?40:60} onChange={e=>update({...draft,list:{...draft.list,[key]:e.target.value}})}/>
              </label>)}
            </fieldset>}
            {draft.buttons.map((b,i)=><fieldset className={styles.option} key={i}>
              <legend>Opción {i+1}</legend>
              <label>Etiqueta<input value={b.label} required maxLength={40} onChange={e=>update({...draft,buttons:draft.buttons.map((x,j)=>j===i?{...x,label:e.target.value}:x)})}/></label>
              <label>Descripción de la fila<input value={b.description} maxLength={80} onChange={e=>update({...draft,buttons:draft.buttons.map((x,j)=>j===i?{...x,description:e.target.value}:x)})}/></label>
              <label>Acción<select value={b.action} onChange={e=>update({...draft,buttons:draft.buttons.map((x,j)=>j===i?{...x,action:e.target.value as typeof b.action}:x)})}>
                <option value="reply">Solo responder</option><option value="confirm">Confirmar asistencia</option><option value="cambiar">Solicitar cambio de cita</option><option value="anular">Anular cita</option>
              </select></label>
              <label>Respuesta administrativa<textarea value={b.reply} required maxLength={300} rows={2} onChange={e=>update({...draft,buttons:draft.buttons.map((x,j)=>j===i?{...x,reply:e.target.value}:x)})}/></label>
              <Button variant="secondary" type="button" onClick={()=>update({...draft,buttons:draft.buttons.filter((_,j)=>j!==i)})}>Quitar opción {i+1}</Button>
            </fieldset>)}
            <Button variant="secondary" type="button" disabled={draft.buttons.length>=3} onClick={()=>update({...draft,buttons:[...draft.buttons,{label:"",description:"",action:"reply",reply:""}]})}>Añadir opción</Button>
            <p className="muted">Máximo tres opciones de esta app. Solicitar cambio marca la cita para revisión: no cambia la fecha ni cancela la reserva. Las respuestas automáticas siguen sujetas a sus permisos.</p>
          </>}
          <div className="actions">
            <Button type="submit" disabled={!dirty||conflict}>Guardar plantilla</Button>
            <Button type="button" variant="secondary" onClick={()=>void perform("preview")}>Generar vista previa</Button>
            {draft.id&&<Button type="button" variant="secondary" disabled={assignments.some(a=>a.template_id===draft.id)} onClick={()=>void perform("delete")}>Eliminar plantilla</Button>}
          </div>
          <p className="muted">{draft.id?`Versión ${draft.version}`:"Sin guardar"}{dirty?" · Cambios sin guardar":""}</p>
        </fieldset>
      </form>
      <aside className={`booking-panel ${styles.preview}`} aria-labelledby="preview-title">
        <h2 id="preview-title">Vista previa</h2>
        <p className="muted">Datos ficticios. No guarda ni envía.</p>
        {preview?<>
          <strong>{preview.subject}</strong>
          <div className={styles.messageBody}>{preview.list?preview.list.description:preview.message}</div>
          {preview.list&&<div className={styles.option}>
            <strong>{preview.list.title}</strong><p>{preview.list.section}</p>
            <ol>{draft.buttons.map((b,i)=><li key={i}>{b.label}{b.description?` · ${b.description}`:""}</li>)}</ol>
            <p>{preview.list.footer} · {preview.list.button}</p>
            <details><summary>Texto de respaldo</summary><p className={styles.messageBody}>{preview.message}</p></details>
          </div>}
        </>:<p className={styles.empty}>Genera una vista previa para revisar el borrador.</p>}
      </aside>
    </div>}
    <section className="booking-panel" aria-label="Asignación a eventos">
      <h2>Plantillas por evento</h2>
      <p className="muted">Selecciona la plantilla de cada canal. Los recordatorios conservan sus horarios y el obligatorio de dos horas.</p>
      <fieldset className={styles.plainFieldset} disabled={busy}>
        <legend className="sr-only">Asignaciones</legend>
        {kinds.map(k=><div className="field-row" key={k.value}>{channels.map(c=>{
          const a=assignments.find(a=>a.kind===k.value&&a.channel===c.value);
          return <label key={c.value}>{k.label} · {c.label}<select value={a?.template_id??""} disabled={!a} onChange={e=>{if(a)void assign(a,e.target.value);}}>
            {templates.filter(t=>t.channel===c.value).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label>;
        })}</div>)}
      </fieldset>
    </section>
  </div>;
}
