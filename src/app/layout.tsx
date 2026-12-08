import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import "./globals.css";
export const metadata:Metadata={title:{default:"Citas · Tu visita",template:"%s · Citas"},description:"Consulta de horarios y gestión de citas en entorno de preparación."};
export default function RootLayout({children}:Readonly<{children:React.ReactNode}>) {
  return <html lang="es-ES"><body><a href="#contenido" className="sr-only focus:not-sr-only">Saltar al contenido</a>
    <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6"><Link href="/" className="flex items-center gap-3 font-semibold"><CalendarDays size={24} aria-hidden/>Citas</Link><Link href="/mis-citas" className="text-sm font-medium">Mis citas</Link></header>
    <main id="contenido" className="mx-auto max-w-6xl px-6 py-10 md:py-16">{children}</main>
    <footer className="mx-auto max-w-6xl px-6 py-10 text-sm text-muted">Entorno de preparación · Reservas reales y envíos externos deshabilitados</footer>
  </body></html>;
}
