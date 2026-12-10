export const statusLabels: Record<string, string> = {
  pending: "Pendiente", sending: "En proceso", accepted: "Aceptada por proveedor",
  failed: "Fallida", unknown: "Resultado desconocido", cancelled: "Cancelada", skipped: "Omitida",
};
export const kindLabels: Record<string, string> = {
  calendar_mirror: "Espejo Google Calendar",
  conversation_reply: "Respuesta de conversación", confirmation: "Confirmación", reminder: "Recordatorio", cancellation: "Cancelación",
  reschedule: "Reprogramación", clinic_notice: "Aviso de clínica", daily_digest: "Resumen diario", system_alert: "Alerta del sistema",
};
export const deliveryLabels: Record<string, string> = {
  untracked: "Sin seguimiento", pending: "Pendiente de confirmación", delivered: "Entrega confirmada",
  read: "Lectura confirmada", bounced: "Rebotada", failed: "Entrega fallida", unknown: "Entrega desconocida",
};
export const reasonLabels: Record<string, string> = {
  operator_review: "Revisión del operador", provider_recovered: "Proveedor recuperado", contact_corrected: "Contacto corregido",
};
export function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("es-ES", {day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Madrid"}).format(new Date(value));
}
