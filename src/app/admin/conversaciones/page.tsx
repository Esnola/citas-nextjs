import Link from "next/link";
import { db } from "@/server/db";
import { z } from "zod";
import { requireAdmin } from "@/server/identity/guards";
import { ConversationsPanel } from "@/components/admin-messaging/conversations-panel";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireAdmin();
  const timezone=z.string().parse((await db().query("SELECT timezone FROM app_settings WHERE id=1")).rows[0].timezone);
  return <section className="min-w-0">
    <nav className="actions" aria-label="Administración de mensajes">
      <Link className="subtle-link" href="/admin">← Administración</Link>
      <Link className="subtle-link" href="/admin/plantillas">Plantillas</Link>
      <Link className="subtle-link" href="/admin/notificaciones">Historial de notificaciones</Link>
    </nav>
    <p className="eyebrow">Atención desde recepción</p>
    <h1>Conversaciones</h1>
    <p className="intro">Consulta el hilo de mensajes registrado y prepara una respuesta sin salir de la app.</p>
    <ConversationsPanel timezone={timezone}/>
  </section>;
}
