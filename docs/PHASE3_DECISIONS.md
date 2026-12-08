# Fase 3 — decisiones y arquitectura de avisos

## Base y alcance

Entrega incremental sobre Fase 2 corregida y congelada (94 pruebas + 8 navegador).
Se integraron los 17 archivos de `CORRECTIONS_VS_FIRST_FREEZE.json` por sus hashes:
rutas canónicas, preferencias vigentes al cambiar/cancelar y lifecycle de pruebas.
No hay repositorio Git/remoto conocido, PR, despliegue, escritura en Mac ni envíos reales.
No se añadieron dependencias ni se alteraron versiones, migraciones001–005 ni
documentación histórica.006 solo añade índices operativos e historial.

`booking_enabled=false`, canales off, contactos semilla inactivos y
`NOTIFICATIONS_ENABLED=false` siguen siendo los valores iniciales. Las credenciales
Wawp/SMTP de negocio pertenecen exclusivamente a n8n Credentials.

## Módulos

- `services/notifications.ts`: outbox de citas en la misma transacción y dedupe
  F2; invalidación ampliada a unknown sin borrar su evidencia.
- `services/notification-engine.ts`: claims SKIP LOCKED, permiso único, ledger,
  resultados, inbox persistente, barrido, serialización y despacho fuera de locks.
- `services/notification-policy.ts`: DTO estrictos, variables permitidas, rechazo
  inequívoco/backoff y clasificación conservadora.
- `integrations/hmac.ts`: bytes exactos, firma canónica, timestamp, ID y key ID.
- `services/notification-http.ts`: frontera limitada16KiB, firma antes de cuota,
  secretos por dirección, autenticación operativa y salud privada.
- `services/notification-ops.ts`: digest diario de **recuento**, alertas mínimas,
  dedupe persistente y límite de una alerta operativa/contacto/hora.
- `services/notification-history.ts`: listado cursor keyset ligado a filtros, detalle redactado,
  autorización admin y retry manual auditado.
- `services/notification-wakeup.ts`: `after` de Next tras commit de reserva,
  cancelación, sucesora o alta manual. Es best-effort; el proceso persistente y la
  rutina del host son la recuperación duradera.

No se implementa aquí agenda/SSE/CRUD administrativo completo (Fase4).

## Permiso y resultado

El claim crea intento UUID estable, número de claim y token, lease60s y `sending`.
No consume presupuesto del proveedor. Solo `/authorize` lo consume, una vez,
después de comprobar bajo mutex de agenda y fila:
configuración, cita no cancelada/iniciada, preferencias/baja actual, contacto aún
vigente, lease, presupuesto y exclusión por destinatario. El workflow duplicado
nunca vuelve a recibir `send`, ni siquiera si se perdió la primera respuesta.

Locks: authorize toma agenda → notificación → intento → destinatario. Result y
retry manual no escriben agenda: notificación → intento/destinatario. Ninguna
llamada HTTP conserva una transacción abierta. Los permisos se serializan por
HMAC estable de canal/destinatario, mínimo1s entre ellos. Resultado o resolución
del lease libera esa exclusión; **unknown nunca vuelve por ello a pending**.

El barrido distingue claim nunca autorizado (reencolable) de efecto posible
(unknown terminal). Resuelve además leases de destinatarios cuyo intento quedó
huérfano porque una aceptación tardía ya finalizó la notificación. El ledger de
ese intento termina unknown sin degradar la aceptación global ni reenviar.

Una aceptación es aceptación del proveedor, no entrega ni lectura. Correo queda
`delivery_status=untracked`. ACK e inbound están cerrados: no se inventa origen
autenticado de Wawp ni se presenta su procesamiento como terminado.

## Resultados inciertos y reintentos

Wawp no publica clave idempotente remota acreditada. `dedupe_key`, inbox y permiso
único protegen el lado local; no existe transacción distribuida ni exactly-once.
Timeout, conexión perdida, crash posterior al permiso, proxy_error y HTTP5xx/429
sin prueba de rechazo previo al efecto son **unknown, sin retry automático**.

La allowlist de reintento requiere outcome=rejected, noEffect=true y código
`rate_limited_before_send` o `service_unavailable_before_send`. Los workflows
entregados no emiten esa prueba sin fixture real. Un booleano retryable o status
HTTP aislado no autoriza nada. Credenciales inválidas son terminales; número
inválido/baja/bloqueo son skipped. Alertas operativas quedan en auditoría y outbox
genérica a contactos activos; un fallo de system_alert no genera otra alerta.

Presupuesto inicial:5 permisos totales, esperas1/5/15/60min antes de2–5, jitter
0–10%, Retry-After acotado6h. No hay sexto intento implícito. Se preserva ledger
append-only de eventos y resúmenes por intento. Aceptación siempre gana ante
evidencia contradictoria, conserva su primera fecha y archiva/incide el conflicto.
Un fallo obsoleto nunca degrada otro intento. La aceptación posterior a cancelar
queda `accepted_after_cancellation`, incluida cancelación desde unknown.

Confirmaciones/recordatorios/cambios no se autorizan al iniciar la cita.
Cancelaciones, clinic_notice, digest y alertas caducan24h desde scheduled_for.
No hay recordatorio retrospectivo. El offset120 permanece obligatorio en SQL/F2.

Retry admin: failed definitivo o unknown con razón enum y reconocimiento
explícito del riesgo. No para accepted/cancelled/skipped/en curso; no para una
invalidación o cita ya no vigente. Presupuesto adicional5 con techo20 total y
auditoría; no se borra ningún intento. No equivale a garantizar ausencia de duplicado.

## Minimización y límites

Variables para transporte solo allowlist: nombre, clínica/dirección, fecha/hora y
zona, enlace autenticado de gestión, IDs y acción de evento; digest solo recuento.
Clinic_notice distingue creación/cancelación/cambio desde appointment_events,
nunca desde un motivo libre. No salen notas, seguro, diagnósticos ni causa libre
de cancelación; tampoco cuerpos HTTP, tokens o teléfonos completos en logs.
El listado admin enmascara destinatarios; el detalle sigue siendo acceso personal
restringido. Ver `PHASE3_ADMIN.md`.

Inbound/ACK necesitan guard Wawp→n8n real antes de aplicar bajas/altas/confirmación
o entrega monótona. El endpoint devuelve503 aun con firma legítima n8n.
Los cuatro exports inactivos y sus puertas pendientes se documentan en
`PHASE3_N8N.md`: no se ha probado importación n8n ni envío SMTP/Wawp.
SMTP nativo no expone timeout15s: la acreditación de relay/deadline queda pendiente,
no se inventa una opción. Nodemailer10.6.4 fuera del peer Auth beta sigue siendo
un límite histórico, no una integración SMTP acreditada.
