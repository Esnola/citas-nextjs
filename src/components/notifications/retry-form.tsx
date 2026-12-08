"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { reasonLabels } from "./labels";

const errors: Record<string, string> = {
  NOTIFICATION_STATE_CONFLICT: "El aviso cambió o no admite reintento. Actualiza el detalle.",
  DUPLICATE_RISK_ACK_REQUIRED: "Debes reconocer explícitamente el riesgo de duplicado.",
  NOTIFICATION_ATTEMPT_LIMIT: "Se alcanzó el techo operativo de 20 intentos. No se puede reencolar.",
  NOTIFICATION_APPOINTMENT_INELIGIBLE: "La cita ya no está confirmada, ha comenzado o no existe. No se puede reencolar este aviso.",
  RATE_LIMITED: "Has hecho demasiadas solicitudes. Espera un minuto.",
  UNAUTHENTICATED: "Tu sesión ha caducado. Vuelve a iniciar sesión.",
  FORBIDDEN: "No tienes permiso para esta operación.",
  VALIDATION_ERROR: "Selecciona una razón válida y revisa la confirmación.",
};
export function NotificationRetryForm({id, unknown}: {id: string; unknown: boolean}) {
  const router = useRouter(), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [done, setDone] = useState(false);
  return <section className="booking-panel" aria-labelledby="retry-title">
    <h2 id="retry-title">Reintento manual</h2>
    <p>Reencola el aviso; no envía desde esta pantalla. Se conserva el contador y se añaden hasta cinco intentos, sin superar veinte.</p>
    {unknown && <div className="notice mt-4" role="note"><strong>Resultado desconocido: riesgo de duplicado</strong><p>El proveedor pudo aceptar o enviar el aviso sin devolver confirmación. Revisa su estado antes de continuar. Reintentar puede generar un segundo mensaje.</p></div>}
    <form onSubmit={async e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      setBusy(true); setMessage("");
      try {
        const response = await fetch(`/api/v1/admin/notifications/${id}/retry`, {
          method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({reason: form.get("reason"), acknowledgeDuplicateRisk: form.get("risk") === "on"}),
        });
        if (!response.ok) {
          const result = await response.json();
          setMessage(errors[result.error?.code] ?? "No se pudo reencolar. Actualiza el detalle antes de volver a intentarlo.");
          return;
        }
        setDone(true); setMessage("Aviso reencolado. Sigue pendiente; no se confirma aceptación ni entrega."); router.refresh();
      } catch { setMessage("No se pudo confirmar la operación. Actualiza el detalle antes de reintentar."); }
      finally { setBusy(false); }
    }}>
      <label>Razón de la revisión<select name="reason" required defaultValue="" disabled={busy || done}>
        <option value="" disabled>Selecciona una razón</option>
        {Object.entries(reasonLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <p className="text-sm text-muted">Solo se audita esta categoría y tu identificador. No escribas datos personales o clínicos.</p>
      {unknown && <label className="check"><input type="checkbox" name="risk" required disabled={busy || done}/>He revisado el estado y acepto el riesgo de enviar un mensaje duplicado.</label>}
      <div className="actions"><Button disabled={busy || done} type="submit">{busy ? "Reencolando…" : "Confirmar reintento"}</Button>
        <Button variant="secondary" type="button" onClick={() => router.refresh()} disabled={busy}>Actualizar detalle</Button></div>
      <p role="status" aria-live="polite">{message}</p>
    </form>
  </section>;
}
