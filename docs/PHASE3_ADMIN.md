# Fase 3 — Historial administrativo de notificaciones

Entrega local, sin publicación, envíos reales ni CRUD de agenda Fase 4.

## Superficie y autorización

- `/admin/notificaciones`: listado, filtros y navegación por cursor.
- `/admin/notificaciones/[id]`: estado, seguimiento de entrega independiente, intentos,
  auditoría y reintento manual.
- Cada página exige `requireAdmin`; cada handler exige `identity("admin")`.
  Estos guards consultan el rol y la verificación actuales en PostgreSQL, no un rol
  confiado al cliente. El módulo también rechaza actores no administradores.
- Los GET responden `Cache-Control: private, no-store`. Los POST exigen Origin
  autorizado, JSON de hasta 8192 bytes y cuota compartida existente de 10/minuto.
- El layout permanece intacto; la integración añade en `/admin` el enlace al historial.

## Contrato HTTP

### `GET /api/v1/admin/notifications`

Filtros opcionales:

| Parámetro | Contrato |
|---|---|
| `status` | `pending/sending/accepted/failed/unknown/cancelled/skipped` |
| `channel` | `email/whatsapp` |
| `kind` | Tipos de notificación de esquema005 |
| `appointmentId` | UUID de cita |
| `from`, `to` | ISO datetime con zona; creación `>= from`, `< to` |
| `limit` | Entero 1–100, defecto25 |
| `cursor` | Cursor opaco devuelto por la página anterior |

Parámetros repetidos, desconocidos o inválidos se rechazan con422.
Orden descendente `(created_at,id)`, sin OFFSET. El cursor conserva microsegundos
de PostgreSQL y se vincula al conjunto de filtros y límite; cambiar los filtros
exige empezar otra vez. Es posicionamiento, no autorización ni snapshot de todo
el listado. Un cambio concurrente de estado puede cambiar la pertenencia al filtro.

Respuesta `{items, nextCursor}`. Los DTO no incluyen destinatarios completos,
lock tokens, cuerpos de proveedor, datos clínicos ni payload en el listado.
Correo: primera letra + `•••@•••`; teléfono: solo los dos últimos dígitos.
Errores que no parezcan códigos técnicos normalizados se sustituyen por
`REDACTED_CODE`; no se muestran mensajes de excepción.

### `GET /api/v1/admin/notifications/[id]`

Detalle en snapshot de lectura `REPEATABLE READ`, últimos100 intentos mostrados
en orden ascendente y últimos200 eventos en orden descendente. La respuesta
incluye `timelineLimit`; no presenta la ventana acotada como historial ilimitado.
`attemptCount` es el contador del aviso; `attempts` es la lista de intentos.

Payload permitido exclusivamente:
`appointmentId`, `startsAt`, `endsAt`, `clinicTimezone`, `patientTimezone`,
`offsetMinutes`, cada uno validado por tipo/formato. No hay passthrough JSON.
Eventos solo exponen identificador, tipo normalizado, intento y fecha; para
`manual_retry` se añaden actor, razón enum y reconocimiento de riesgo. No se
devuelven cuerpos de callbacks ni metadatos arbitrarios.

### `POST /api/v1/admin/notifications/[id]/retry`

```json
{"reason":"operator_review","acknowledgeDuplicateRisk":true}
```

Razones cerradas: `operator_review`, `provider_recovered`, `contact_corrected`.
No se acepta texto libre ni propiedades adicionales. La razón es obligatoria
en todos los reintentos; `acknowledgeDuplicateRisk=true` es obligatorio para
`unknown` y no se sustituye por un valor truthy/string.

Dentro de una única transacción:

1. `SELECT ... FOR UPDATE` de la notificación.
2. Solo `failed` **terminal** o `unknown`; rechaza cualquier
   `cancel_requested_at` y un contador `attempts>=20`.
3. Para `confirmation/reminder/reschedule`, la cita debe existir, seguir
   confirmada y no haber comenzado. Es una lectura, sin modificar agenda;
   el engine vuelve a validar al autorizar para cerrar la carrera posterior.
4. Si existe `current_attempt_id`, inserta evento `manual_retry` con
   `data={actorId,reason,acknowledgeDuplicateRisk}`. Un error de auditoría
   revierte toda la operación. No inventa un intento si aún no había ninguno.
5. En `unknown`, libera únicamente el claim de destinatario cuyo
   `active_attempt_id` sea el intento anterior. Preserva el throttle máximo
   existente o al menos ahora+1s. Orden de locks compatible con engine:
   notificación antes de destinatario.
6. Reencola `pending`, `max_attempts=least(attempts+5,20)`, próximo intento ahora.
   Mantiene contadores; limpia terminal, lease, lock token, resultado anterior
   y `current_attempt_id` para impedir que un callback tardío sea el intento
   actual. Los intentos previos y su autorización permanecen inmutados.
7. Registra además `notification.manual_retry` en auditoría general con actor real,
   razón, estado anterior y presupuesto, incluso si aún no existía un intento.

Devuelve202 `{id,status:"pending",maxAttempts}`. No envía desde esta ruta y no
confirma aceptación ni entrega. Dos reintentos simultáneos producen una sola
transición/auditoría; el siguiente encuentra `pending` y recibe409.

Errores de negocio: `NOTIFICATION_STATE_CONFLICT`409,
`DUPLICATE_RISK_ACK_REQUIRED`422, `NOTIFICATION_ATTEMPT_LIMIT`409,
`NOTIFICATION_APPOINTMENT_INELIGIBLE`409, `NOT_FOUND`404.
Auth401/403, validación422 y cuota429 siguen el envelope compartido existente.

## Contrato SQL real y límites de integración

Se leyó `005_booking.sql` completo. Las tablas de intentos ya existen.
`notification_attempt_events` usa **`type` y `data`**, no
`event_type/metadata`; no requiere006 para esta entrega. No se cambian esquema,
roles SQL, configuración ni archivos env.

El retry no concede permisos al proveedor ni restablece consentimientos.
El engine debe revalidar cita/preferencias/canal antes de autorizar, conservar
`authorized_at` consumido e impedir resultados tardíos sobre otro intento.
No depende de transporte real; `accepted` solo significa aceptación por proveedor.
No hay resolución «exactly once» externa para `unknown`.

## Dirección UI y revisión

Se reutilizan `DESIGN.md`, Button y tokens provisionales F1/F2; ninguna marca,
color, fuente o componente global nuevo. Flujo: contexto honesto → filtros
principales → resultados enmascarados → detalle → revisión de riesgo → reencolar.
Fechas/ID son filtros avanzados plegables para no desplazar todo el historial
fuera del primer recorrido móvil. La lista muestra creación acorde a su orden.

Referencias de patrones heredadas: GOV.UK (etiquetas/advertencias explícitas) y
Cal.com (controles cómodos). Sin recursos externos ni identidad inventada.
Se inspeccionaron capturas de lista y detalle a375/768/1440px; sin overflow
horizontal, texto y advertencia de duplicado legibles. Revisión inicial:
demasiada altura de filtros y falta de creación visible; corregido y recapturado.
Solo tema claro, conforme a los tokens existentes.

## Verificación local

Este apartado conserva el resultado del stream aislado. Para la entrega integrada
con F2 corregida, engine006 y recorrido E2E formal, manda `PHASE3_VERIFICATION.md`.
La integración añade soporte visible de códigos lower-snake del engine y auditoría
general también sin intento; el cursor es posicionamiento opaco vinculado a filtros,
no una autorización ni una firma criptográfica.

Worker privado Node22.23.5, pnpm12.26.0 y PostgreSQL15 nativo, DB desechable
`*_test` con roles separados. Los tests nuevos de DB llaman
`openTestDatabases` antes de construir pools/migrar/escribir.

- Tests propios:44 (unitarios, handlers y PostgreSQL real).
- Suite completa:109 tests, todos ejecutados, sin skips en el worker.
- Lint, tipos y build Next ejecutados.
- Chromium real con sesión Auth.js: filtrar → abrir detalle → comprobar bloqueo
  de checkbox → reconocer riesgo → reintentar → estado pendiente y auditoría única.
- Capturas375/768/1440;401 sin sesión;403 inmediato al revocar rol; UI protegida
  redirige a `/sin-permiso`; sin errores runtime del navegador.

No se probaron transporte real, proveedor, SMTP, WhatsApp, despliegue ni el
engine integrado de otra rama de trabajo. La prueba de autorización y UI usa
fixtures `.invalid` y una sesión sembrada solo en la DB aislada, no un envío de
magic link. No se han modificado Mac, remoto, Git ni datos externos.
