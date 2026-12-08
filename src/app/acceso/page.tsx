import { env } from "@/server/env";
import LoginForm from "./form";
export const dynamic = "force-dynamic";
export default function Access() {
  return <section className="max-w-lg"><p className="text-sm font-semibold text-primary">Tu espacio</p><h1 className="mt-3 text-3xl font-semibold tracking-tight">Accede con tu correo</h1><p className="mt-4 text-muted">Sin contraseña. El enlace es de un solo uso y caduca a las 24 horas.</p><LoginForm enabled={env().AUTH_EMAIL_ENABLED}/></section>;
}
