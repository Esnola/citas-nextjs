"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { NotificationHistoryPage } from "@/server/services/notification-history";
import { dateLabel, kindLabels, statusLabels } from "./labels";
// Medianoche en hora de Madrid para una fecha AAAA-MM-DD, con el desfase de ese día (invierno +01:00, verano +02:00).
function madridMidnight(day: string) {
  const hour = new Intl.DateTimeFormat("en-GB", {timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", hour12: false});
  return [`${day}T00:00:00+01:00`, `${day}T00:00:00+02:00`].find(v => hour.format(new Date(v)) === "00:00") ?? `${day}T00:00:00+01:00`;
}

export function NotificationHistoryList() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<NotificationHistoryPage | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setBusy(true); setError("");
      try {
        const response = await fetch(`/api/v1/admin/notifications?${query}`, {cache: "no-store", signal: controller.signal});
        if (!response.ok) {
          setPage(null);
          setError(response.status === 401 ? "Tu sesión ha caducado. Vuelve a iniciar sesión."
            : response.status === 403 ? "No tienes permisos de administración."
            : response.status === 422 ? "Revisa los filtros y vuelve a aplicarlos." : "No se pudo cargar el historial. Inténtalo de nuevo.");
          return;
        }
        setPage(await response.json());
      } catch {
        if (!controller.signal.aborted) { setPage(null); setError("No se pudo conectar. Inténtalo de nuevo."); }
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    return () => controller.abort();
  }, [query, reload]);
  function apply(form: HTMLFormElement) {
    const params = new URLSearchParams();
    for (const [key, raw] of new FormData(form)) {
      const value = String(raw).trim();
      if (value) params.set(key, key === "from" || key === "to" ? madridMidnight(String(value)) : value);
    }
    setQuery(params.toString()); setReload(v => v + 1);
  }
  function next(cursor: string) {
    const params = new URLSearchParams(query);
    params.set("cursor", cursor); setQuery(params.toString());
  }
  return <div className="flex min-w-0 flex-col gap-6">
    <form className="booking-panel" onSubmit={e => { e.preventDefault(); apply(e.currentTarget); }}>
      <h2>Filtrar historial</h2>
      <div className="grid gap-4 md:grid-cols-3">
        <label>Estado<select name="status" defaultValue="">
          <option value="">Todos los estados</option>
          {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Canal<select name="channel" defaultValue=""><option value="">Todos los canales</option><option value="email">Correo</option><option value="whatsapp">WhatsApp</option><option value="calendar">Google Calendar</option></select></label>
        <label>Tipo<select name="kind" defaultValue=""><option value="">Todos los tipos</option>
          {Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      <details className="mt-4">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-primary">Más filtros: fechas e ID de cita</summary>
        <div className="grid gap-4 md:grid-cols-3">
          <label>Creado desde<input name="from" type="date"/></label>
          <label>Creado antes de<input name="to" type="date"/></label>
          <label>ID de cita<input name="appointmentId" placeholder="UUID de la cita" maxLength={36}/></label>
        </div>
      </details>
      <div className="actions">
        <Button type="submit" disabled={busy}>Aplicar filtros</Button>
        <Button variant="secondary" type="reset" disabled={busy} onClick={() => {setQuery(""); setReload(v => v + 1);}}>Limpiar filtros</Button>
      </div>
    </form>
    <div aria-live="polite" role="status">{busy ? "Cargando historial…" : page ? `${page.items.length} avisos en esta página. Orden: más recientes primero.` : ""}</div>
    {error && <div role="alert" className="notice"><p>{error}</p><Button variant="secondary" onClick={() => setReload(v => v + 1)}>Volver a cargar</Button></div>}
    {!busy && page && <section aria-label="Resultados" className="min-w-0">
      {!page.items.length ? <div className="booking-panel"><h2>No hay avisos con estos filtros</h2><p>Prueba otro estado o amplía el intervalo de creación.</p></div> :
        <ol className="flex min-w-0 flex-col gap-4">
          {page.items.map(item => <li key={item.id} className="booking-panel">
            <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <div className="min-w-0"><strong className="management-badge" data-status={item.status}>{statusLabels[item.status]}</strong>
                <p>{kindLabels[item.kind]} · {item.channel === "calendar" ? "Google Calendar" : item.channel === "email" ? "Correo" : "WhatsApp"}</p>
                <p className="break-all">{item.recipient}</p>
                {item.status === "unknown" && <p className="mt-2 font-semibold">Atención: pudo enviarse. Reintentar puede duplicarlo.</p>}
              </div>
              <dl><dt className="text-sm text-muted">Intentos / presupuesto</dt><dd className="tabular-nums">{item.attempts} / {item.maxAttempts}</dd>
                <dt className="mt-2 text-sm text-muted">Último error</dt><dd className="break-all">{item.lastErrorCode ?? "—"}</dd>
              </dl>
              <div className="min-w-0"><p className="text-sm text-muted">Creada: {dateLabel(item.createdAt)}</p>
                <p className="text-sm text-muted">Programada: {dateLabel(item.scheduledFor)}</p>
                <p className="text-sm text-muted">Próximo intento: {dateLabel(item.nextAttemptAt)}</p>
                <Link className="mt-3 inline-flex min-h-11 items-center text-primary underline underline-offset-4" href={`/admin/notificaciones/${item.id}`} aria-label={`Ver detalle de ${kindLabels[item.kind]}, ${item.recipient}`}>Ver detalle e intentos →</Link>
              </div>
            </div>
          </li>)}
        </ol>}
      <nav aria-label="Paginación del historial" className="actions">
        {new URLSearchParams(query).has("cursor") && <Button variant="secondary" onClick={() => { const params = new URLSearchParams(query); params.delete("cursor"); setQuery(params.toString()); }}>Primera página</Button>}
        {page.nextCursor && <Button onClick={() => next(page.nextCursor!)}>Siguiente página</Button>}
      </nav>
    </section>}
  </div>;
}
