"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AdminMessagingError, adminMessagingRequest, messageDate, messagingError,
  type Conversation, type ConversationList, type ConversationThread,
} from "./api";
import styles from "./messaging.module.css";

const statusLabels: Record<string, string> = {
  imported:"Importado de Wawp",skipped:"Omitido",queued: "En cola", pending: "Pendiente", sent: "Enviado, sin confirmación de entrega",
  delivered: "Entrega informada por proveedor", read: "Lectura informada por proveedor",
  received: "Recibido", accepted: "Aceptado por proveedor, no confirma entrega",
  failed: "Fallido", unknown: "Resultado desconocido", cancelled: "Cancelado",
};
const gateLabel = (gate: boolean | undefined) => gate === undefined ? "sin confirmar · bloqueado" : gate ? "habilitado" : "cerrado";

export function ConversationsPanel({timezone="Europe/Madrid"}:{timezone?:string}) {
  const [nextPage,setNextPage]=useState<string|null>(null);
  const [loadingMore,setLoadingMore]=useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [gates, setGates] = useState<ConversationList["gates"] | null>(null);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [dirty, setDirty] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [replyPending, setReplyPending] = useState(false);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const syncKey = useRef<string | null>(null);
  const syncLock = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true); setError(""); setGates(null);
      try {
        const result = await adminMessagingRequest<ConversationList>("conversations", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setConversations(result.conversations); setNextPage(result.nextCursor??null); setGates(result.gates); setLoaded(true);
      } catch (cause) {
        if (!controller.signal.aborted) setError(messagingError(cause));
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

  function choose(conversation: Conversation) {
    if (replyPending) return;
    if (selected?.id === conversation.id) return;
    if (dirty && !window.confirm("Tienes un borrador local. ¿Descartarlo y abrir otra conversación?")) return;
    setSelected(conversation); setDirty(false);
  }

  async function sync() {
    // Fail closed before making any transport request. This screen never changes a gate.
    if (gates?.sync !== true || syncLock.current || loading || replyPending) return;
    syncLock.current = true; setSyncing(true); setError(""); setMessage("");
    try {
      syncKey.current ??= crypto.randomUUID();
      const result = await adminMessagingRequest<{ queued: boolean }>("conversations/sync", {
        method: "POST", body: { key: syncKey.current },
      });
      if (!result.queued) throw new Error("No se ha confirmado que la sincronización esté en cola.");
      syncKey.current = null;
      setMessage("Sincronización en cola. No confirma recepción de mensajes. Actualiza la lista más adelante.");
      setReload(value => value + 1);
    } catch (cause) {
      setError(`${messagingError(cause)} Si reintentas, se conservará la misma clave de solicitud.`);
      if (cause instanceof AdminMessagingError && cause.status === 503) {
        setGates(current => current ? { ...current, sync: false } : null);
      }
    } finally { syncLock.current = false; setSyncing(false); }
  }

  async function moreConversations(){
    if(!nextPage || loadingMore || loading)return;
    setLoadingMore(true);
    try{const r=await adminMessagingRequest<ConversationList>(`conversations?cursor=${encodeURIComponent(nextPage)}`);
      setConversations(old=>[...old,...r.conversations.filter(c=>!old.some(x=>x.id===c.id))]);setNextPage(r.nextCursor??null);setGates(r.gates);
    }catch(e){setError(messagingError(e));}finally{setLoadingMore(false);}
  }
  const normalized = query.trim().toLocaleLowerCase("es");
  const filtered = conversations.filter(conversation =>
    `${conversation.display_name ?? ""} ${conversation.phone}`.toLocaleLowerCase("es").includes(normalized));

  return <div className={styles.workspace}>
    <aside className="notice" aria-label="Estado del transporte">
      <strong>Transporte protegido</strong>
      <p>Consultar el historial no sincroniza ni envía mensajes. Los permisos se leen del servidor y no se pueden activar aquí. Si no se pueden confirmar, las acciones quedan bloqueadas.</p>
      <ul className={styles.gateList}>
        <li>Entrada: <strong>{gateLabel(gates?.inbound)}</strong></li>
        <li>Sincronización: <strong>{gateLabel(gates?.sync)}</strong></li>
        <li>Respuestas: <strong>{gateLabel(gates?.replies)}</strong></li>
      </ul>
    </aside>
    <div className={styles.toolbar}>
      <p className="muted">Hora de la clínica · Sin actualización ni sincronización automáticas.</p>
      <div className="actions">
        <Button variant="secondary" disabled={loading || syncing || replyPending} onClick={() => { setMessage(""); setReload(value => value + 1); }}>Actualizar lista</Button>
        <Button variant="secondary" disabled={loading || syncing || replyPending || gates?.sync !== true} aria-describedby="sync-gate" onClick={() => void sync()}>{syncing ? "Solicitando…" : "Sincronizar mensajes"}</Button>
      </div>
    </div>
    <p id="sync-gate" className="muted">{gates?.sync !== true ? "Sincronización deshabilitada. Actualizar lista solo lee los registros que ya existen en la app." : "Sincronizar solicita trabajo en cola, no garantiza mensajes nuevos."}</p>
    <p role="status" aria-live="polite">{loading ? "Cargando conversaciones y permisos…" : message}</p>
    {error && <div role="alert" className="notice"><p>{error}</p><p>Las acciones de transporte permanecen bloqueadas si no se pueden confirmar sus permisos. Puedes volver a actualizar la lista.</p></div>}

    <div className={styles.conversationLayout}>
      <section className={`booking-panel ${styles.listPanel}`} aria-labelledby="conversations-title" aria-busy={loading}>
        <div className={styles.listHeading}>
          <h2 id="conversations-title">Conversaciones</h2>
          <label>Buscar por nombre o teléfono<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar en la lista cargada" disabled={!loaded}/></label>
          {loaded && <p className="muted">{filtered.length} de {conversations.length} conversaciones cargadas. Orden del servidor.</p>}
        </div>
        <ul className={styles.conversationList}>
          {filtered.map(conversation => <li key={conversation.id}>
            <button className={styles.conversationButton} type="button" disabled={loading || syncing || replyPending} aria-current={selected?.id === conversation.id ? "true" : undefined} aria-controls="conversation-thread" onClick={() => choose(conversation)}>
              <strong>{conversation.display_name || conversation.phone}</strong>
              {conversation.display_name && <span>{conversation.phone}</span>}
              <span>Último mensaje: {messageDate(conversation.last_message_at,timezone)}</span>
            </button>
          </li>)}
        </ul>
        {nextPage && <Button variant="secondary" disabled={loadingMore||loading} onClick={()=>void moreConversations()}>{loadingMore?"Cargando…":"Cargar más conversaciones"}</Button>}
        {!loading && loaded && !filtered.length && <p className={styles.empty}>{conversations.length ? "No hay coincidencias en la lista cargada." : "Todavía no hay conversaciones registradas. Con la entrada y la sincronización cerradas no se importan mensajes nuevos."}</p>}
        {!loading && !loaded && <p className={styles.empty}>No se ha podido cargar la lista. Usa «Actualizar lista» para volver a intentarlo.</p>}
      </section>
      {selected ? <ConversationDetail timezone={timezone} key={selected.id} conversation={selected} repliesEnabled={gates?.replies === true && !loading && !syncing} onDirtyChange={setDirty} onPendingChange={setReplyPending} onQueued={() => setReload(value => value + 1)} onGateClosed={() => setGates(current => current ? { ...current, replies: false } : null)}/>
        : <section id="conversation-thread" className={`booking-panel ${styles.threadPlaceholder}`}><h2>Hilo de conversación</h2><p className={styles.empty}>Selecciona una conversación para consultar sus mensajes y preparar una respuesta. No se contacta al paciente al abrirla.</p></section>}
    </div>
  </div>;
}

function ConversationDetail({ timezone,conversation, repliesEnabled, onDirtyChange, onPendingChange, onQueued, onGateClosed }: {
  conversation: Conversation;
  timezone:string;
  repliesEnabled: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onPendingChange: (pending: boolean) => void;
  onQueued: () => void;
  onGateClosed: () => void;
}) {
  const [loadingOlder,setLoadingOlder]=useState(false);
  const [thread, setThread] = useState<ConversationThread | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [message, setMessage] = useState("");
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const sendLock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true); setLoadError("");
      try {
        const result = await adminMessagingRequest<ConversationThread>(`conversations/${encodeURIComponent(conversation.id)}`, { signal: controller.signal });
        if (!controller.signal.aborted) setThread(result);
      } catch (cause) {
        if (!controller.signal.aborted) { setThread(null); setLoadError(messagingError(cause)); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [conversation.id, reload]);

  useEffect(() => { heading.current?.focus(); }, [conversation.id]);

  async function older(){
    if(!thread?.nextCursor || loadingOlder || loading)return;
    setLoadingOlder(true);
    try{const r=await adminMessagingRequest<ConversationThread>(`conversations/${encodeURIComponent(conversation.id)}?cursor=${encodeURIComponent(thread.nextCursor)}`);
      setThread(current=>current?{...current,nextCursor:r.nextCursor,messages:[...r.messages.filter(m=>!current.messages.some(x=>x.id===m.id)),...current.messages]}:r);
    }catch(e){setError(messagingError(e));}finally{setLoadingOlder(false);}
  }
  async function reply() {
    if (!repliesEnabled || !thread || loading || sendLock.current || !body.trim()) return;
    sendLock.current = true; setSending(true); onPendingChange(true); setError(""); setMessage("");
    try {
      const text = body.trim();
      if (!attempt.current || attempt.current.body !== text) attempt.current = { body: text, key: crypto.randomUUID() };
      const result = await adminMessagingRequest<{ queued: boolean }>(`conversations/${encodeURIComponent(conversation.id)}/reply`, {
        method: "POST", body: attempt.current,
      });
      if (!result.queued) throw new Error("No se ha podido confirmar que la respuesta esté en cola.");
      attempt.current = null;
      setBody(""); onDirtyChange(false); setUncertain(false);
      setMessage("Respuesta en cola. No confirma envío ni entrega al paciente.");
      setReload(value => value + 1); onQueued();
    } catch (cause) {
      setError(messagingError(cause));
      if (cause instanceof AdminMessagingError && cause.status === 503) onGateClosed();
      // Keep the exact payload and UUID after an ambiguous result; never silently send a new request.
      if (!(cause instanceof AdminMessagingError) || cause.status >= 500) setUncertain(true);
    } finally { sendLock.current = false; setSending(false); onPendingChange(false); }
  }

  return <section id="conversation-thread" className="booking-panel" aria-labelledby="thread-title">
    <header className={styles.threadHeading}>
      <h2 id="thread-title" ref={heading} tabIndex={-1}>{thread?.conversation.display_name || conversation.display_name || conversation.phone}</h2>
      <p className="muted">{thread?.conversation.phone || conversation.phone}</p>
      <p className="muted">Páginas de 100 mensajes · Más antiguos primero, más recientes al final · Hora de la clínica.</p>
      <div className="actions"><Button variant="secondary" disabled={loading || sending} onClick={() => setReload(value => value + 1)}>Actualizar hilo</Button></div>
    </header>
    <p role="status" aria-live="polite">{loading ? "Cargando hilo…" : thread ? `${thread.messages.length} mensajes cargados.` : ""}</p>
    {loadError && <p className="notice" role="alert">{loadError}</p>}
    {!loading && thread && <>
      {thread.nextCursor && <Button variant="secondary" disabled={loadingOlder||loading} onClick={()=>void older()}>{loadingOlder?"Cargando…":"Cargar mensajes anteriores"}</Button>}
      <ol className={styles.messages} aria-label="Mensajes de la conversación">
        {thread.messages.map(item => <li key={item.id} data-direction={item.direction}>
          <p className={styles.messageMeta}><strong>{item.direction === "inbound" ? "Contacto · Entrada" : "Clínica · Salida"}</strong><br/><time dateTime={item.sent_at ?? undefined}>{messageDate(item.sent_at,timezone)}</time></p>
          <div className={styles.messageBody}>{item.body}</div>
          <p className={styles.messageStatus}>Estado: {statusLabels[item.status] ?? item.status}</p>
        </li>)}
      </ol>
      {!thread.messages.length && <p className={styles.empty}>Esta conversación no tiene mensajes registrados.</p>}
      <p className="muted">El estado procede del registro del servidor. Estar en cola o ser aceptado no acredita entrega. Puedes cargar mensajes anteriores cuando estén disponibles.</p>
    </>}
    <form className={styles.composer} onSubmit={event => { event.preventDefault(); void reply(); }} aria-busy={sending}>
      <h3>Responder desde la app</h3>
      <p id="reply-gate" className="muted">{repliesEnabled ? "La respuesta se solicita en cola, nunca directamente al proveedor desde el navegador." : "Envío bloqueado. Puedes preparar un borrador local; no se guardará ni enviará mientras las respuestas estén cerradas."}</p>
      <label>Borrador de respuesta<textarea value={body} rows={4} required maxLength={999} readOnly={sending || uncertain} aria-describedby="reply-gate reply-length" onChange={event => {
        setBody(event.target.value); onDirtyChange(!!event.target.value.trim()); setError(""); setMessage("");
      }}/></label>
      <p id="reply-length" className="muted">{body.length}/999 caracteres · Borrador solo en esta pestaña, sin almacenamiento persistente.</p>
      {uncertain && <p className="notice">No se ha podido confirmar la operación. El borrador queda bloqueado para conservar la misma solicitud. Revisa el hilo y, si hace falta, reintenta con la misma clave; no se crea otra automáticamente.</p>}
      {error && <p role="alert" className="form-message">{error}</p>}
      <p role="status" aria-live="polite">{message}</p>
      <div className="actions"><Button type="submit" disabled={!repliesEnabled || !thread || loading || sending || !body.trim()}>{sending ? "Solicitando…" : uncertain ? "Reintentar misma solicitud" : "Poner respuesta en cola"}</Button></div>
    </form>
  </section>;
}
