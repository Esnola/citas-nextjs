import Link from "next/link";
import { requireAdmin } from "@/server/identity/guards";
import { NotificationHistoryList } from "@/components/notifications/history-list";

export const dynamic = "force-dynamic";
export default async function Page() {
  await requireAdmin();
  return <section className="min-w-0">
    <Link className="subtle-link" href="/admin">← Administración</Link>
    <p className="eyebrow">Operación de avisos</p>
    <h1>Historial de notificaciones</h1>
    <p className="intro">Revisa pendientes, aceptadas, fallidas e intentos. Los destinatarios se muestran enmascarados.</p>
    <aside className="notice"><strong>Aceptación no significa entrega.</strong><p>«Aceptada por proveedor» confirma únicamente la aceptación. Un resultado desconocido requiere revisión; puede haberse enviado.</p></aside>
    <NotificationHistoryList/>
  </section>;
}
