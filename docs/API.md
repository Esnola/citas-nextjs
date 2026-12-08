# Contratos HTTP de citas dentales

## 5. Contratos HTTP

### 5.1 Reglas comunes

- JSON UTF-8, camelCase, versión `/api/v1`. Fechas de instantes ISO 8601 con `Z`; `from`/`to` de disponibilidad son fechas locales `YYYY-MM-DD` en zona de clínica, `from` inclusivo y `to` exclusivo, máximo 31 días por petición. Se documenta claramente que `tz` es zona de presentación.
- Autenticación por cookie de sesión `HttpOnly`, `Secure` en producción y política `SameSite` apropiada. Toda mutación basada en cookie verifica Origin/CSRF; CORS no abierto. HTTPS y Host de confianza.
- Esquemas estrictos: campos desconocidos rechazados en mutaciones. Los endpoints públicos rechazan `resourceId`, `endsAt`, `duration`, `role`, `patientId` y `adminNotes`. No basta con ignorarlos.
- Error: `{ "error": { "code": "...", "message": "...", "details": {} }, "requestId": "..." }`. Sin SQL, stack, datos de otros pacientes ni motivo interno. Códigos del brief más los aquí definidos. `401` sin sesión, `403` rol insuficiente, `404` cita inexistente **o ajena**, `422 VALIDATION_ERROR`, `409` conflicto, `429` con `Retry-After`, `503` indisponibilidad transitoria.
- Listados `{items,nextCursor}`; `limit` 1–100 (defecto 25). Cursor opaco firmado incluye filtros y último `(startsAt,id)` o `(createdAt,id)`; cambio de filtros reinicia cursor. Orden estable y filtros parametrizados.
- GET autenticados `Cache-Control: private, no-store`. Disponibilidad inicialmente `no-store`; caché solo de reglas/ajustes por petición. Nada de cachear una respuesta de otro paciente.
- `Idempotency-Key` opcional por compatibilidad, recomendada y siempre enviada por la UI para reservas y altas manuales; soportada también en cancelación/reprogramación/bloqueos/reintentos. 16–128 caracteres, TTL 7 días. Tras caducar no se promete deduplicación. Mismo scope/key + mismo cuerpo: mismo status/resultado; distinto cuerpo: `409 IDEMPOTENCY_KEY_REUSED`. Concurrencia con misma key serializa o responde `409 REQUEST_IN_PROGRESS` y `Retry-After`; nunca crea dos citas.
- Mutaciones administrativas de configuración exigen versión con `If-Match`; si falta `428 PRECONDITION_REQUIRED`, si obsoleta `412 PRECONDITION_FAILED`. La respuesta entrega `ETag`. Estados de citas se verifican siempre bajo lock, con versión opcional para pacientes.
- Límites iniciales compartidos entre instancias, no un `Map` de Node: reserva 10/min por usuario e IP; magic link 3/15 min por correo normalizado e IP; disponibilidad 60/min por IP. Internos con cuotas por emisor y ráfagas mayores para callbacks. No bloquear callbacks legítimos de 25 envíos/min con el límite público de 10.

### 5.2 DTO permitidos

**PatientAppointment:** `id`, `startsAt`, `endsAt`, `status`, `patientTimezone`, `patientNotes`, `isFirstVisit`, `insuranceProvider`, `createdAt`, `version`, `rescheduledFrom?`, `rescheduledTo?`, `clinic{name,address,phone,timezone}`, `canCancel`, `canReschedule`, `cancellationDeadline`. `patientNotes` y seguro solo al titular en detalle autenticado, no al catálogo de disponibilidad.

**Nunca** incluir `resourceId`, objeto recurso, número de recursos, cargas por recurso, `adminNotes`, auditoría interna, destinatarios de clínica, secretos ni payloads de mensajería en un DTO paciente. Un DTO público se construye con allowlist explícita; nunca con `{...dbRow}` y un borrado posterior.

**AdminAppointment:** DTO administrativo propio, con recurso, paciente, notas internas y estado de avisos autorizado. La búsqueda solo admin y consultas parametrizadas.

**NotificationSummary de paciente:** `id`, `channel`, `kind`, `scheduledFor`, estado público reducido. No destinatarios de clínica, errores crudos de proveedor ni intentos.

### 5.3 Reserva y cuenta

| Método y ruta | Entrada | Salida / particularidades |
|---|---|---|
| `GET /api/v1/availability` | `from,to,tz`; `includeTaken=true` opcional | `200 {clinicTimezone,displayTimezone,generatedAt,slots:[{startUtc,endUtc,labelLocal,available}]}`. Si se incluyen ocupados, solo booleano genérico: sin motivo, número de plazas ni datos de citas. No mostrar en público recurso/capacidad. `available=false` solo para horarios del catálogo dentro del rango, no todos los minutos del día. |
| `GET /api/v1/me/profile` | Sesión | Nombre, email verificado, teléfono, zona y preferencias propias. |
| `PATCH /api/v1/me/profile` | `name?`, `phoneE164?`, `timezone?`, `notificationPreferences?`, aceptación de aviso versionado cuando proceda | `200` perfil. No permite cambiar rol, verificar email por payload ni habilitar una baja de proveedor sin flujo autorizado. Cambiar email se hará mediante nueva verificación, no aquí. |
| `POST /api/v1/appointments` | `startsAt,tz,notes?,channels[],isFirstVisit?,insuranceProvider?`; perfil completo | `201 {appointment:PatientAppointment,notifications:[NotificationSummary]}`. Canales únicos, mínimo uno de `email/whatsapp`. Notes 2000; seguro 120; fecha exacta de la rejilla vigente. |
| `GET /api/v1/me/appointments` | `status?`, `upcoming?`, cursor | Solo citas del titular, historial y próximas. |
| `GET /api/v1/appointments/:id` | Titular/admin | DTO según rol; no un objeto único parcialmente ocultado en cliente. |
| `POST /api/v1/appointments/:id/cancel` | `reason?` máx. 500 | `200 {appointment}`. Razón interna no pasa a WhatsApp/correo; plantillas usan texto neutro. |
| `POST /api/v1/appointments/:id/reschedule` | `startsAt,tz` | `201 {appointment,previousAppointmentId,notifications}`; operación atómica. Mantiene preferencias de reserva si siguen autorizadas; si no queda canal, se solicita corregir contacto. |
| `GET /api/v1/appointments/:id/calendar.ics` | Titular/admin | Calendario con UID estable y hora UTC; sin notas clínicas. |

La UI muestra nombre, apellidos, teléfono y correo del perfil en el segundo paso; puede guardar perfil y reservar consecutivamente. No se afirma que ese formulario quepa en el body original de `/appointments`: el contrato separa perfil de cita y revalida ambos al confirmar.

Errores de negocio específicos: `SLOT_TAKEN` si la capacidad del horario acaba de consumirse; `SLOT_UNAVAILABLE` si ya no pertenece a la rejilla/configuración; `OUTSIDE_BUSINESS_HOURS`; `TIME_IN_PAST`; `TOO_SOON`; `HORIZON_EXCEEDED`; `CANCELLATION_WINDOW_PASSED`; `APPOINTMENT_STATE_CONFLICT`; `NO_USABLE_CHANNEL`; `PROFILE_INCOMPLETE`. No revelar si la indisponibilidad corresponde a vacaciones o a un paciente.

### 5.4 Administración

| Método y ruta | Contrato |
|---|---|
| `GET /api/v1/admin/appointments` | Rango de instantes `[from,to)`, máximo 31 días, `status,q,resourceId`, cursor. `includeTaken` no aporta nada al listado de citas y se elimina de esta ruta; los huecos y bloques se obtienen de agenda. |
| `GET /api/v1/admin/agenda` | Rango, recurso opcional; devuelve citas, reglas expandidas y bloqueos del rango. Máximo 31 días. Sin paginar una semana a medias: respuesta acotada con aviso si excede el límite operativo. |
| `POST /api/v1/admin/appointments` | `patientId` existente **o** `patient{name,email,phoneE164,timezone}`, nunca ambos; `startsAt,tz,channels[],resourceId?,force?`, notas separadas y opcionales. Si email ya existe se usa esa identidad sin sobrescribirla. `force=false` por defecto. La cita manual puede existir con email aún no verificado; para verla el paciente debe verificarlo con Auth. `201`. |
| `PATCH /api/v1/admin/appointments/:id` | Solo `adminNotes?`, `status?` hacia `completed/no_show`, versión; cambiar hora usa reprogramación, cancelar usa cancelación. `200`. |
| `GET/POST /api/v1/admin/resources` | Lista; crear `{name}` devuelve `201` recurso sin horarios, por defecto inactivo hasta configurar horario o activación explícita válida. |
| `PUT /api/v1/admin/resources/:id` | `{name,active}` + versión; `200` con número de citas futuras afectadas como advertencia administrativa. |
| `DELETE /api/v1/admin/resources/:id` | Borrado lógico equivalente a desactivar, idempotente `204`. Nunca borrar FKs ni historial. |
| `GET/PUT /api/v1/admin/availability` | `resourceId` obligatorio; PUT `{resourceId,rules:[{weekday,startTime,endTime,active}]}` reemplaza conjunto en una transacción con versión. Rechaza solapamientos. Devuelve preview opcional de excepciones de citas existentes. |
| `GET /api/v1/admin/time-off` | `from,to,resourceId?`, lista acotada. |
| `POST /api/v1/admin/time-off` | `{resourceIds[],startsAt,endsAt,reason?}`; permite bloquear todos sin N peticiones parciales. `201 {items}` o `409 APPOINTMENTS_CONFLICT`, todo o nada. |
| `DELETE /api/v1/admin/time-off/:id` | Retira bloqueo bajo lock, `204`. Corrección de la ruta incompleta del brief. |
| `GET /api/v1/admin/patients` | `q`, cursor; solo campos identificativos mínimos. |
| `GET /api/v1/admin/patients/:id` | Perfil e historial paginado; acceso auditado. |
| `GET /api/v1/admin/notifications` | Estado, canal, kind, rango, paciente/cita y cursor; destinatarios enmascarados en listado. |
| `GET /api/v1/admin/notifications/:id` | Detalle saneado, intentos y eventos; nunca credenciales o cuerpos HMAC. |
| `POST /api/v1/admin/notifications/:id/retry` | Fallo definitivo: `{reason}` reencola la misma notificación con presupuesto nuevo auditado y techo operativo. `unknown`: exige `{reason,acknowledgeDuplicateRisk:true}` antes de autorizar una intervención manual. No reintentar `accepted/delivered/read/cancelled/skipped` sin resolver su causa mediante flujo diferente. `202`. |
| `GET/PUT /api/v1/admin/settings` | GET ajustes/contactos. PUT ajuste completo validado y versión. Para contactos, reemplazo explícito por IDs, desactivando ausentes, no borrando historial. Todo atómico. Devuelve offsets canónicos con 120. |
| `GET /api/v1/admin/agenda/stream` | SSE admin; heartbeats 25 s; eventos de invalidación mínimos, nunca payload de cita. |

Alta manual no inicia sesión como el paciente ni inventa que este dio consentimiento. Recepción registra la procedencia de autorización según la política de clínica; si no hay canal autorizado, el sistema puede registrar la cita operativa solo mediante una excepción administrativa explícita y auditada `notificationExceptionReason`, sin afirmar que se enviarán avisos. Esa excepción no está disponible en reserva pública.

### 5.5 Integraciones y operación

| Método y ruta | Contrato |
|---|---|
| `POST /api/internal/notifications/:id/authorize` | HMAC; `{eventId,attemptId,attemptNo,lockToken}`. Permiso de **un único** envío tras revalidar cita, baja, contacto activo, lease y serialización por destinatario. Devuelve `{decision:"send"|"skip"|"wait",reason?,permitId?,notBefore?}`. Duplicado de permiso ya consumido no autoriza de nuevo. |
| `POST /api/internal/notifications/:id/result` | HMAC; `{eventId,attemptId,attemptNo,lockToken,outcome:"accepted"|"rejected"|"skipped"|"unknown",provider,externalMessageId?,errorCode?,retryable?,retryAfterSeconds?,templateVersion?}`. Todos los identificadores de intento obligatorios. Servidor valida la clasificación de error; `retryable` no decide por sí solo. `200` para primer evento válido y duplicado idéntico. |
| `POST /api/internal/whatsapp/events` | HMAC n8n; ACK de proveedor normalizado, `eventId`, instancia, message ID, estado/fecha y correlación de intento si existe. Deduplica y aplica entrega sin regresiones. |
| `POST /api/internal/whatsapp/inbound` | HMAC n8n; evento Wawp normalizado, ID estable, remitente normalizado, intención/texto estrictamente necesario. No guarda conversación completa ni datos clínicos innecesarios. |
| `POST /api/internal/digest` | HMAC; `{eventId,clinicLocalDate}`; Next genera outbox de resumen para contactos activos con dedupe por día/contacto. `202 {queued}`. No devuelve una lista de pacientes a un workflow que luego decida destinatarios o estado. |
| `POST /api/internal/system-alerts` | HMAC; workflow Error Trigger registra incidente y Next encola alerta mínima con dedupe/rate limit y sin bucles de alerta-sobre-alerta. No envía si eso vuelve a disparar el mismo circuito. |
| `POST /api/cron/dispatch` | `Authorization: Bearer CRON_SECRET`; reclama lote y reporta contadores. Elegido POST porque muta estado; la rutina de host usa este método. No secretos en query. |
| `POST /api/cron/sweep` | Mismo auth; revisión de leases, cola y estados ambiguos. Puede compartir ejecución con dispatcher conservando métricas separadas. |
| `GET /api/health` | Público mínimo `{status}` y código 200/503. No conteos sensibles ni infraestructura detallada. |
| `GET /api/internal/health` | Autenticación operativa; latencia DB, última ejecución, cola vencida, leases y resultados desconocidos. |

#### Firma, repetición y callbacks duplicados

Cabeceras en ambas direcciones: `X-Citas-Key-Id`, `X-Citas-Timestamp` (epoch segundos), `X-Citas-Event-Id`, `X-Citas-Signature: sha256=...`.

Cadena firmada: versión + timestamp + event ID + método HTTP + ruta normalizada sin query + SHA-256 de los **bytes brutos** del cuerpo. UTF-8 y separadores definidos y probados como fixtures compartidos. Secretos distintos por dirección, rotación por key ID y comparación en tiempo constante.

1. Tamaño máximo antes de parsear; verificar cabeceras, HMAC y timestamp con tolerancia ±5 min. Relojes sincronizados.
2. Si evento nuevo dentro de ventana, insertar inbox y aplicar resultado en una transacción. Solo marcarlo procesado al commit.
3. Si llega duplicado dentro de ventana con mismo hash, devolver el resultado almacenado; no repetir efectos ni crear otro intento. **Excepción de seguridad de `/authorize`:** un permiso consumido no se vuelve a entregar como `send`; cualquier repetición devuelve `skip/already_authorized`. Si la primera respuesta se perdió, se resuelve como desconocido, no se vuelve a habilitar la llamada externa.
4. Un reintento posterior a la ventana vuelve a firmarse con timestamp actual y **mismo event ID**; el cuerpo y hash conservan la identidad del evento. Se devuelve la respuesta anterior, salvo la excepción de permiso consumido. Un paquete capturado con timestamp antiguo se rechaza, aunque su ID ya exista.
5. Mismo ID/cuerpo diferente: rechazar y alertar. Retener inbox al menos 30 días; no confiar en memoria de proceso. La deduplicación de eventos de negocio persistentes sobrevive además por las claves únicas de cita/intento/message ID.

No confundir `lock_token` con firma HTTP: uno evita callbacks de intentos obsoletos; la otra autentica al emisor. Ambos son obligatorios.

