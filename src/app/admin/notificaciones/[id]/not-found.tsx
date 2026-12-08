import Link from "next/link";
export default function NotFound() { return <section><h1>Aviso no encontrado</h1><p>Comprueba el identificador y vuelve al historial.</p><Link href="/admin/notificaciones" className="subtle-link">Volver al historial</Link></section>; }
