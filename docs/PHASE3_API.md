# Fase 3 — contratos internos y operativos

Los handlers Node son finos; errores JSON uniformes con requestId/no-store y sin
detalle de SQL/proveedor. No hay CORS abierto. Admin requiere sesión y rol actual
en servidor además de Origin exacto para mutar.

## HMAC Next ↔ n8n

Cabeceras `X-Citas-Key-Id: primary`, `X-Citas-Timestamp` epoch segundos,
`X-Citas-Event-Id` (16–128 ASCII alfanumérico, `:_-`), `X-Citas-Signature: sha256=hex`.
Bytes UTF-8, sin salto final:

```text
v1\n{timestamp}\n{eventId}\n{METHOD_MAYÚSCULA}\n{path_sin_query}\n{sha256_bytes_cuerpo}
```

Ventana ±300s incluso para eventos conocidos. Método y ruta están firmados.
Next acepta key-id=previous solo si N8N_CALLBACK_PREVIOUS_SECRET está configurado;
el export actual n8n firma/acepta primary. Rotación requiere coordinar ambos lados.
Límite entrante16KiB antes de parsear, cuota compartida240/min después de autenticar.
No enviar query en endpoints firmados. El eventId de cabecera y JSON debe coincidir.

Inbox `(source,event_id)` se guarda en el mismo commit del efecto/respuesta.
Evento idéntico devuelve el resultado anterior; mismo ID con bytes distintos409.
El callback posterior a5min debe volver a firmarse con timestamp actual, **mismo
eventId y mismos bytes**. Un paquete capturado viejo siempre401.
Excepción: repetir authorize nunca reproduce send; devuelve skip.

## Endpoints

| Método/ruta | Autorización | Contrato |
|---|---|---|
| POST `/api/cron/dispatch` | Bearer CRON_SECRET | Hasta25 vencidas, claims/intentos atómicos, HTTP n8n después de commit; `{claimed}`.503 si transporte cerrado. GET405. |
| POST `/api/cron/sweep` | Bearer CRON_SECRET | Resuelve leases pre/post permiso y huérfanos; `{unknown,requeued}`. No habilita envíos ni reintenta unknown. |
| GET `/api/internal/health` | Bearer CRON_SECRET | Última ejecución, cola vencida, unknown y leases; no destinatarios. |
| POST `/api/internal/notifications/:id/authorize` | HMAC | `{eventId,attemptId,attemptNo,lockToken}` → `{decision:"send",permitId}` o skip/wait+reason. |
| POST `/api/internal/notifications/:id/result` | HMAC | Correlación obligatoria + `{outcome,provider,externalMessageId?,errorCode?,retryable?,noEffect?,retryAfterSeconds?,templateVersion?}` → `{processed:true}`. |
| POST `/api/internal/digest` | HMAC | `{eventId,clinicLocalDate:"YYYY-MM-DD"}` solo día actual de clínica;202 `{queued}`, outbox de recuento dedupe día/contacto. |
| POST `/api/internal/system-alerts` | HMAC | `{eventId,incidentCode:"workflow_failed"|"integration_unavailable"}` →202 `{queued}`, sin error libre/stack/URL. |
| POST `/api/internal/whatsapp/inbound` y `/events` | HMAC + origen pendiente |503 `WAWP_ORIGIN_NOT_CONFIGURED`, sin mutación de negocio/consentimiento. La firma n8n no prueba origen Wawp. |
| GET `/api/v1/admin/notifications` | admin | Filtros/cursor; destinatario enmascarado. Ver PHASE3_ADMIN.md. |
| GET `/api/v1/admin/notifications/:id` | admin | Detalle de campos permitidos, ledger y eventos saneados. |
| POST `/api/v1/admin/notifications/:id/retry` | admin+Origin | Razón enum y ack obligatorio unknown;202, presupuesto auditado, techo20. |

`outcome`: accepted/rejected/skipped/unknown. `provider`: wawp/smtp según canal.
`errorCode`: lower snake, máx80; no errorMessage libre. ID externo ASCII imprimible
sin espacios,1–256 (no truncar IDs). Template version alfanumérica/`._-`, máx40.
DTO strict: no campos adicionales. Código/transitoriedad debe pasar política
del servidor; retryable no es autoridad.

Dispatcher envía `{eventId,notificationId,attemptId,attemptNo,lockToken,expiresAt,
dedupeKey,channel,recipient,kind,template,variables}`. E.164 conserva `+` hasta
adapter Wawp, que crea JID sin+ y con@c.us. Variables incluyen `eventAction` para
clinic_notice. Ver allowlist/contrato ejecutable en
`notification-policy.ts` y `notification-workflow-contract.test.ts`.

Salud pública `/api/health` sigue mínima `{status:"ok"|"unavailable"}`,200/503;
no expone cola, destinatarios, infraestructura ni secretos.
