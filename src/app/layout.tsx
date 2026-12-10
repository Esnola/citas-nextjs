import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { currentIdentity } from "@/server/identity/guards";
import "./globals.css";
export const metadata:Metadata={title:{default:"Citas · Tu visita",template:"%s · Citas"},description:"Consulta de horarios y gestión de citas en entorno de preparación."};
export default async function RootLayout({children}:Readonly<{children:React.ReactNode}>) {
  const identity=await currentIdentity();
  return <html lang="es-ES"><body><a href="#contenido" className="sr-only focus:not-sr-only">Saltar al contenido</a>
    <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-6"><Link href="/" className="flex items-center gap-3 font-semibold"><CalendarDays size={24} aria-hidden/>Citas</Link><nav aria-label="Navegación principal" className="flex flex-wrap items-center gap-6"><Link href="/mis-citas" className="text-sm font-medium">Mis citas</Link>{identity?.role==="admin"&&<Link href="/admin" className="text-sm font-medium">Administración</Link>}</nav></header>
    <main id="contenido" className="mx-auto max-w-6xl px-6 py-0">{children}</main>
    <footer className="mx-auto max-w-6xl px-6 py-10 text-sm text-muted">Entorno de preparación · Reservas reales y envíos externos deshabilitados</footer>
  </body></html>;
}
