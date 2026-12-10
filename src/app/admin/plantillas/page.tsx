import Link from "next/link";
import { requireAdmin } from "@/server/identity/guards";
import { TemplatesEditor } from "@/components/admin-messaging/templates-editor";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireAdmin();
  return <section className="min-w-0">
    <nav className="actions" aria-label="Administración de mensajes">
      <Link className="subtle-link" href="/admin">← Administración</Link>
      <Link className="subtle-link" href="/admin/conversaciones">Conversaciones</Link>
      <Link className="subtle-link" href="/admin/notificaciones">Historial de notificaciones</Link>
    </nav>
    <p className="eyebrow">Mensajes de la clínica</p>
    <h1>Plantillas de mensajes</h1>
    <p className="intro">Gestiona el catálogo y asigna plantillas a creación, modificación, cancelación y recordatorios, por WhatsApp o correo electrónico.</p>
    <aside className="notice"><strong>Editar no activa el transporte.</strong><p>Guardar plantillas y generar vistas previas no envía mensajes ni abre los permisos de entrada, sincronización o respuesta.</p></aside>
    <TemplatesEditor/>
  </section>;
}
