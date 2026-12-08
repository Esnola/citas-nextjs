"use client";
import { useState } from "react";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
export default function LoginForm({enabled,returnTo="/mis-citas"}:{enabled:boolean;returnTo?:string}) {
  const [pending,setPending]=useState(false); const [message,setMessage]=useState("");
  return <form className="mt-8 space-y-5" onSubmit={async event => {
    event.preventDefault();setPending(true);setMessage("");
    const data=new FormData(event.currentTarget);
    try { const r=await signIn("nodemailer",{email:String(data.get("email")),redirect:false,redirectTo:returnTo});
      if (r?.error || !r?.ok) setMessage("No se pudo solicitar el enlace. Revisa el correo o espera 15 minutos.");
      else setMessage("Si la solicitud es válida, recibirás un enlace. Revisa también el correo no deseado.");
    } catch {setMessage("No se pudo conectar. Inténtalo de nuevo más tarde.");} finally {setPending(false);}
  }}>
    {!enabled && <p role="status" className="rounded-lg bg-secondary p-4 text-sm">Acceso aún no configurado. No se enviará ningún correo.</p>}
    <div><label htmlFor="email" className="mb-2 block text-sm font-semibold">Correo electrónico</label><input id="email" name="email" type="email" autoComplete="email" required maxLength={254} disabled={!enabled || pending} className="min-h-12 w-full rounded-lg bg-panel px-4 py-3 shadow-sm outline-offset-4 focus:outline-2 focus:outline-primary disabled:opacity-50"/></div>
    <Button type="submit" disabled={!enabled || pending}>{pending ? "Solicitando…" : "Solicitar enlace"}</Button><p aria-live="polite" className="text-sm">{message}</p>
  </form>;
}
