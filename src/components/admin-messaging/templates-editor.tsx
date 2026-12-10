"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { AdminMessagingError, adminMessagingRequest, messagingError, type MessageTemplate } from "./api";
import styles from "./messaging.module.css";

const kinds: { value: MessageTemplate["kind"]; label: string }[] = [
  { value: "confirmation", label: "Crear cita" },
  { value: "reschedule", label: "Modificar cita" },
  { value: "cancellation", label: "Cancelar cita" },
];
const channels: { value: MessageTemplate["channel"]; label: string }[] = [
  { value: "whatsapp", label: "WhatsApp" }, { value: "email", label: "Correo electrónico" },
];
const variables = ["patientName", "clinicName", "clinicAddress", "dateLabel", "timeLabel", "manageUrl"];
const templateKey = (template: Pick<MessageTemplate, "kind" | "channel">) => `${template.kind}:${template.channel}`;
const copyTemplate = (template: MessageTemplate): MessageTemplate => ({
  ...template, buttons: template.buttons.map(button => ({ ...button })),
});
function textLength(template: MessageTemplate) {
  return template.body.length + (template.buttons.length ? "\n\nResponde con un número:\n".length
    + template.buttons.map((button,index)=>`${index+1}. ${button.label}`).join("\n").length : 0);
}
function templateProblem(template: MessageTemplate) {
  if (!template.body.trim()) return "Escribe el mensaje antes de continuar.";
  if (textLength(template) >= 1000) return "El texto total debe tener menos de 1.000 caracteres.";
  if (template.buttons.length > 3) return "Configura como máximo tres opciones numéricas.";
  for (const button of template.buttons) {
    if (!button.label.trim() || !button.reply.trim()) return "Completa la etiqueta y la respuesta de cada opción, o elimínala.";
    if (button.label.length > 40 || button.reply.length > 300) return "Cada etiqueta admite 40 caracteres y cada respuesta, 300.";
    if (/(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:|tel:)/i.test(`${button.label} ${button.reply}`)) {
      return "Las opciones y sus respuestas no pueden contener enlaces.";
    }
  }
  // The server also validates allowed variables, expanded length and the single HTTPS URL/CTA.
  return "";
}

export function TemplatesEditor() {
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [kind, setKind] = useState<MessageTemplate["kind"]>("confirmation");
  const [channel, setChannel] = useState<MessageTemplate["channel"]>("whatsapp");
  const [draft, setDraft] = useState<MessageTemplate | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<"save" | "preview" | null>(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<{ subject: string; message: string } | null>(null);
  const [reload, setReload] = useState(0);
  const selection = useRef({ kind, channel });
  const operation = useRef(false);
  const saved = templates.find(template => templateKey(template) === `${kind}:${channel}`);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
  const busy = loading || pending !== null;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true); setError(""); setConflict(false); setMessage(""); setPreview(null);
      try {
        const result = await adminMessagingRequest<{ templates: MessageTemplate[] }>("message-templates", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setTemplates(result.templates);
        const selected = result.templates.find(template => templateKey(template) === templateKey(selection.current));
        setDraft(selected ? copyTemplate(selected) : null);
      } catch (cause) {
        if (!controller.signal.aborted) { setTemplates([]); setDraft(null); setError(messagingError(cause)); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ""; }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function choose(nextKind: MessageTemplate["kind"], nextChannel: MessageTemplate["channel"]) {
    if (dirty && !window.confirm("Hay cambios sin guardar. ¿Descartarlos y cambiar de plantilla?")) return;
    setKind(nextKind); setChannel(nextChannel);
    selection.current = { kind: nextKind, channel: nextChannel };
    const selected = templates.find(template => templateKey(template) === `${nextKind}:${nextChannel}`);
    setDraft(selected ? copyTemplate(selected) : null);
    setPreview(null); setError(""); setMessage(""); setConflict(false);
  }

  function update(next: MessageTemplate) {
    setDraft(next); setPreview(null); setError(""); setMessage("");
  }

  function refresh() {
    if (dirty && !window.confirm("Volver a cargar descartará tus cambios sin guardar. ¿Continuar?")) return;
    setReload(value => value + 1);
  }

  async function submit(action: "save" | "preview") {
    if (!draft || operation.current) return;
    const problem = templateProblem(draft);
    if (problem) { setError(problem); return; }
    operation.current = true;
    setPending(action); setError(""); setMessage("");
    try {
      if (action === "preview") {
        setPreview(null);
        const result = await adminMessagingRequest<{ subject: string; message: string }>("message-templates/preview", {
          method: "POST", body: draft,
        });
        setPreview(result); setMessage("Vista previa generada. No se ha enviado ningún mensaje.");
      } else {
        const result = await adminMessagingRequest<{ template: MessageTemplate }>("message-templates", {
          method: "PUT", body: draft,
        });
        setTemplates(current => current.map(template => templateKey(template) === templateKey(result.template) ? result.template : template));
        setDraft(copyTemplate(result.template)); setConflict(false); setPreview(null);
        setMessage(`Plantilla guardada, versión ${result.template.version}. Guardar no envía mensajes.`);
      }
    } catch (cause) {
      setError(messagingError(cause));
      if (cause instanceof AdminMessagingError && (cause.status === 409 || cause.status === 412)) setConflict(true);
    } finally { operation.current = false; setPending(null); }
  }

  return <div className={styles.workspace}>
    <section className="booking-panel" aria-label="Seleccionar plantilla">
      <div className="field-row">
        <label>Acción de la cita<select value={kind} disabled={busy} onChange={event => choose(event.target.value as MessageTemplate["kind"], channel)}>
          {kinds.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select></label>
        <label>Canal<select value={channel} disabled={busy} onChange={event => choose(kind, event.target.value as MessageTemplate["channel"])}>
          {channels.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select></label>
      </div>
      <p className="muted">Seis combinaciones independientes. Los valores iniciales se cargan del servidor; no hay textos de ejemplo guardados desde esta pantalla.</p>
      <div className="actions">
        <Button variant="secondary" type="button" disabled={busy} onClick={refresh}>Volver a cargar</Button>
        <span className="muted">{draft ? `Versión ${draft.version}${dirty ? " · Cambios sin guardar" : " · Sin cambios pendientes"}` : ""}</span>
      </div>
    </section>

    <p role="status" aria-live="polite">{loading ? "Cargando plantillas…" : message}</p>
    {error && <div className="notice" role="alert"><p>{error}</p></div>}
    {conflict && <div className="notice"><strong>La versión del servidor ha cambiado.</strong><p>Tus cambios se conservan aquí. Copia el borrador si lo necesitas y vuelve a cargar la versión del servidor antes de guardar otra vez.</p></div>}
    {!loading && !error && !draft && <div className="notice"><strong>Plantilla no disponible.</strong><p>No existe una plantilla para esta combinación. No se crea un texto vacío ni se sustituye el contenido del servidor.</p></div>}

    {draft && <div className={styles.editorLayout}>
      <form className="booking-panel" onSubmit={event => { event.preventDefault(); void submit("save"); }} aria-busy={pending !== null}>
        <h2>Editar contenido</h2>
        <fieldset className={styles.plainFieldset} disabled={busy}>
          <legend className="sr-only">Contenido de la plantilla</legend>
          {channel === "email" && <label>Asunto del correo<input value={draft.subject} maxLength={999} onChange={event => update({ ...draft, subject: event.target.value })}/></label>}
          <label>Mensaje<textarea value={draft.body} rows={9} required maxLength={999} aria-describedby="template-rules template-length" onChange={event => update({ ...draft, body: event.target.value })}/></label>
          <p id="template-length" className="muted">{textLength(draft)} / 999 caracteres de texto editable, incluidas las opciones y respuestas.</p>
          <div id="template-rules" className={styles.help}>
            <p>Usa una sola URL o llamada a la acción, siempre HTTPS. El servidor valida también el texto final al sustituir variables.</p>
            <p>Variables admitidas, entre dobles llaves:</p>
            <ul className={styles.variables}>{variables.map(variable => <li key={variable}><code>{`{{${variable}}}`}</code></li>)}</ul>
          </div>

          <h3 className={styles.sectionTitle}>Opciones de respuesta</h3>
          <p className="muted">Alternativas numéricas del mensaje: el paciente responde 1, 2 o 3. No son botones nativos de Wawp. El máximo de tres es una convención de esta app.</p>
          {draft.buttons.map((button, index) => <fieldset className={styles.option} key={index}>
            <legend>Opción {index + 1}</legend>
            <label>Etiqueta de la opción {index + 1}<input value={button.label} required maxLength={40} onChange={event => update({ ...draft, buttons: draft.buttons.map((item, position) => position === index ? { ...item, label: event.target.value } : item) })}/></label>
            <label>Respuesta asociada a la opción {index + 1}<textarea value={button.reply} required maxLength={300} rows={3} onChange={event => update({ ...draft, buttons: draft.buttons.map((item, position) => position === index ? { ...item, reply: event.target.value } : item) })}/></label>
            <p className="muted">{button.label.length}/40 en etiqueta · {button.reply.length}/300 en respuesta · Sin enlaces.</p>
            <Button type="button" variant="secondary" onClick={() => update({ ...draft, buttons: draft.buttons.filter((_, position) => position !== index) })}>Quitar opción {index + 1}</Button>
          </fieldset>)}
          {!draft.buttons.length && <p className={styles.empty}>Sin opciones configuradas. Puedes guardar una plantilla de solo texto.</p>}
          <div className="actions">
            <Button type="button" variant="secondary" disabled={draft.buttons.length >= 3} onClick={() => update({ ...draft, buttons: [...draft.buttons, { label: "", reply: "" }] })}>Añadir opción numérica</Button>
          </div>
          <div className="actions">
            <Button type="submit" disabled={!dirty || conflict}>{pending === "save" ? "Guardando…" : "Guardar plantilla"}</Button>
            <Button type="button" variant="secondary" onClick={() => void submit("preview")}>{pending === "preview" ? "Generando…" : "Generar vista previa"}</Button>
          </div>
        </fieldset>
      </form>

      <aside className={`booking-panel ${styles.preview}`} aria-labelledby="preview-title" aria-busy={pending === "preview"}>
        <h2 id="preview-title">Vista previa</h2>
        <p className="muted">Se genera en el servidor con datos de muestra. No guarda ni envía mensajes.</p>
        {preview ? <>
          {preview.subject && <div className={styles.previewSubject}><strong>Asunto</strong><p>{preview.subject}</p></div>}
          <div className={styles.messageBody}>{preview.message}</div>
          {!!draft.buttons.length && <details className={styles.replyDetails}>
            <summary>Respuestas asociadas (configuración)</summary>
            <ol>{draft.buttons.map((button, index) => <li key={index}><strong>{button.label}</strong><p className={styles.messageBody}>{button.reply}</p></li>)}</ol>
          </details>}
        </> : <p className={styles.empty}>Genera la vista previa para revisar este borrador. Cualquier edición invalida la vista anterior.</p>}
      </aside>
    </div>}
  </div>;
}
