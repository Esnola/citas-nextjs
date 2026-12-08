import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/identity/guards";
import { BusinessError } from "@/server/services/errors";
import { getNotificationHistory } from "@/server/services/notification-history";
import { NotificationRetryForm } from "@/components/notifications/retry-form";
import { dateLabel, deliveryLabels, kindLabels, reasonLabels, statusLabels } from "@/components/notifications/labels";

export const dynamic = "force-dynamic";
export default async function Page({params}: {params: Promise<{id: string}>}) {
  const actor = await requireAdmin();
  const {id} = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const item = await getNotificationHistory(db(), {id: Number(actor.id), role: actor.role}, id).catch(e => {
    if (e instanceof BusinessError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  return <article className="flex min-w-0 flex-col gap-6">
    <Link href="/admin/notificaciones" className="subtle-link">← Volver al historial</Link>
    <header><p className="eyebrow">{kindLabels[item.kind]} · {item.channel === "email" ? "Correo" : "WhatsApp"}</p>
      <h1>Detalle del aviso</h1><p className="break-all text-sm text-muted">{item.id}</p></header>
    <section className="booking-panel" aria-labelledby="status-title">
      <h2 id="status-title">{statusLabels[item.status]}</h2>
      <p>{item.recipient} · {deliveryLabels[item.deliveryStatus] ?? "Estado de entrega no reconocido"}</p>
      <p className="mt-4 font-semibold">{item.status === "unknown" ? "Atención: el aviso pudo enviarse. No reintentes sin revisar el riesgo de duplicado." : "La aceptación por el proveedor no acredita la entrega al destinatario."}</p>
      <dl className="mt-6 grid gap-4 sm:grid-cols-2">
        <div><dt className="text-sm text-muted">Intentos / presupuesto</dt><dd>{item.attemptCount} / {item.maxAttempts}</dd></div>
        <div><dt className="text-sm text-muted">Último error (código)</dt><dd className="break-all">{item.lastErrorCode ?? "—"}</dd></div>
        <div><dt className="text-sm text-muted">Programada</dt><dd>{dateLabel(item.scheduledFor)}</dd></div>
        <div><dt className="text-sm text-muted">Próximo intento</dt><dd>{dateLabel(item.nextAttemptAt)}</dd></div>
        <div><dt className="text-sm text-muted">Creación</dt><dd>{dateLabel(item.createdAt)}</dd></div>
        <div><dt className="text-sm text-muted">Terminal</dt><dd>{dateLabel(item.terminalAt)}</dd></div>
      </dl>
    </section>
    {item.canRetry ? <NotificationRetryForm id={item.id} unknown={item.status === "unknown"}/> :
      <p className="notice">No admite reintento manual en su estado actual o ha alcanzado el techo operativo. Solo se reencolan fallos terminales y resultados desconocidos.</p>}
    <section aria-labelledby="attempts-title"><h2 id="attempts-title">Intentos</h2>
      <p className="text-sm text-muted">Últimos {item.timelineLimit.attempts} intentos, de menor a mayor. Reclamar un aviso no implica contactar al proveedor.</p>
      {!item.attempts.length ? <p className="notice">Todavía no hay intentos registrados.</p> : <ol className="mt-4 flex flex-col gap-4">
        {item.attempts.map(attempt => <li key={attempt.id} className="booking-panel">
          <h3 className="font-semibold">Intento {attempt.attemptNo} · {attempt.outcome}</h3>
          <p>Intento de proveedor: {attempt.providerAttemptNo ?? "No autorizado"}</p>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            <div><dt className="text-sm text-muted">Inicio</dt><dd>{dateLabel(attempt.startedAt)}</dd></div>
            <div><dt className="text-sm text-muted">Autorizado</dt><dd>{dateLabel(attempt.authorizedAt)}</dd></div>
            <div><dt className="text-sm text-muted">Finalizado</dt><dd>{dateLabel(attempt.finishedAt)}</dd></div>
            <div><dt className="text-sm text-muted">Error</dt><dd className="break-all">{attempt.errorCode ?? "—"}</dd></div>
          </dl>
        </li>)}
      </ol>}
    </section>
    <section><h2>Eventos de auditoría</h2><p className="text-sm text-muted">Últimos {item.timelineLimit.events} eventos, más recientes primero. No se muestran cuerpos de callbacks.</p>
      {!item.events.length ? <p className="notice mt-4">Sin eventos registrados.</p> :
        <ol className="mt-4 flex flex-col gap-4">{item.events.map(event => <li key={event.id} className="booking-panel">
          <strong>{event.type === "manual_retry" ? "Reintento manual" : event.type}</strong><p>{dateLabel(event.createdAt)}</p>
          {event.audit && <p>{reasonLabels[event.audit.reason]} · Operador {event.audit.actorId} · Riesgo de duplicado reconocido: {event.audit.acknowledgeDuplicateRisk ? "sí" : "no"}</p>}
        </li>)}</ol>}
    </section>
    <section className="booking-panel"><h2>Payload operativo permitido</h2><p className="text-sm text-muted">Lista cerrada de campos de cita y programación. Sin notas ni datos clínicos.</p>
      <dl className="mt-4 grid min-w-0 gap-3">{Object.entries(item.payload).map(([key, value]) => <div key={key}><dt className="text-sm text-muted">{key}</dt><dd className="break-all">{String(value)}</dd></div>)}</dl>
    </section>
  </article>;
}
