# Arquitectura de citas dentales

## 1. Punto de partida y recomendación

La inspección confirma que la carpeta del Mac existe y contiene el brief, pero no una aplicación, `package.json`, instrucciones `AGENTS.md` ni Git. No se conoce un remoto. El diseño parte de cero; no hay comportamiento existente que debamos migrar. No se han ejecutado lint, compilación ni pruebas de una aplicación inexistente.

Se mantiene el producto del brief: día y hora, una duración global, cero buffers y recursos internos. Se corrigen sus protocolos, no se amplía el alcance.

### Opciones de concurrencia

| Opción | Qué implica | Evaluación |
|---|---|---|
| Solo `EXCLUDE` en citas, como el SQL inicial | Muy poco código; no coordina `time_off`, horarios o desactivaciones con una reserva simultánea. | Rechazada: evita cita contra cita, pero no reserva contra bloqueo. |
| Mutex transaccional de agenda por clínica + `EXCLUDE` | Todos los cambios de agenda comparten un bloqueo asesor transaccional; lectura de disponibilidad sin bloqueo. Una clínica implica una clave fija. | **Elegida en v1:** sencilla de demostrar, adecuada a decenas o cientos de citas diarias y fácil de instrumentar. |
| Inventario unificado de ocupación + bloqueos por recurso | Citas y ausencias comparten exclusión; siguen haciendo falta protocolos para horarios, ajustes y recursos. Más tablas y ordenación de locks. | Posible optimización futura si la medición demuestra contención, no necesaria para empezar. |

La elección cambiaría ante saturación demostrada de escrituras, no por el mero hecho de añadir otro sillón. No introducir Redis, colas externas ni un servidor de mensajería propio.

### Incompatibilidades y límites explícitos

1. **Versiones y Auth.js v5:** comprobación del coordinador de 08/12/2026: Next estable `16.5.1`, `next-auth` v5 `5.0.0-beta.32` y `@auth/pg-adapter` `1.11.3`. La prohibición de canary/betas del brief corresponde a Next; se respeta v5 explícita fijando su prerelease y documentando el riesgo. No se inventa un bloqueo de aprobación ni se presenta v5 como estable. El módulo Identity aísla esa dependencia.
2. **Entrega exactamente una vez:** una `dedupe_key` local evita duplicados locales, no una segunda entrega del proveedor tras un timeout ambiguo. Solo puede garantizarse ausencia de reenvío automático cuando no se conoce el resultado; la garantía externa depende de idempotencia o consulta de estado demostrables del proveedor.
3. **“Enviado” no equivale a entregado:** aceptación HTTP/SMTP, entrega al destinatario y lectura son estados distintos. No prometer entrega a partir de un `200`.
4. **Recordatorio obligatorio de 2 h:** significa que el offset siempre existe en la política y se programa cuando aún es posible; no anula bajas, errores del proveedor ni la física del tiempo. Una cita manual creada dentro de las 2 h deja una excepción auditable, no un recordatorio retrospectivo.
5. **“Confirmación inmediata”:** la reserva queda confirmada al hacer commit; se encola el aviso en ese mismo commit y se despierta el dispatcher. Una caída de n8n no cancela una cita válida.


## 3. Módulos y flujos

| Módulo | Interface pública | Responsabilidades internas |
|---|---|---|
| Scheduling | `getAvailability`, `book`, `cancel`, `reschedule`, `changeSchedule` | UTC/local, reglas, locks, asignación, estados, versiones, auditoría y escritura transaccional de outbox. |
| Identity | `requirePatient`, `requireAdmin`, `updateProfile` | Auth, sesión, rol vigente, pertenencia y contacto verificado; ninguna promoción desde payload público. |
| Notifications | `enqueueForEvent`, `dispatchDue`, `authorizeAttempt`, `recordResult`, `applyProviderEvent` | Dedupe, preferencias, consentimiento/baja, leases, intentos, aceptación y entrega separadas. |
| Administration | `getAgenda`, `getPatientHistory`, configuración | DTO administrativos, búsquedas paginadas y escritura de configuración bajo el protocolo de agenda. |
| Realtime | `subscribeAgenda` | LISTEN dedicado por proceso, reconexión, SSE sin datos personales y resíncronización. |

Route Handlers finos y módulos de negocio en `src/server/services`. SQL explícito en repositorios, filas validadas con Zod. Transacciones reciben el mismo `pg.Client`; ningún repositorio abre otra conexión durante una transacción. Testear a través de estas Interfaces, con Postgres real para invariantes de almacenamiento.

### Reserva, bloqueo y configuración: un único protocolo

1. Parsear entrada, autenticar, aplicar límites y autorización sin mantener una conexión bloqueada innecesariamente.
2. Abrir transacción `READ COMMITTED`, adquirir `pg_advisory_xact_lock` con clave fija y documentada de la agenda de esta clínica. La misma clave se usa en **todas** las mutaciones de citas, recursos, reglas, bloqueos y ajustes de disponibilidad.
3. Tras adquirirlo, leer ajustes y datos vigentes; fijar un instante de evaluación mediante reloj de base de datos. No usar el snapshot de disponibilidad del navegador ni un `now()` antiguo anterior a la espera del lock.
4. Verificar el recurso activo, la rejilla, cobertura por reglas, bloqueos, aviso mínimo y horizonte. Calcular fin y duración exclusivamente en servidor.
5. Considerar **todos** los recursos elegibles, no solo tres. Ordenar por citas confirmadas del día local y por UUID. Bajo este lock, la comprobación y escritura quedan serializadas. `EXCLUDE` sigue siendo la garantía SQL cita contra cita.
6. Insertar cita, evento, preferencias/snapshot y outbox en la misma transacción. Para una `23P01` inesperada, rollback completo y siguiente intento en **transacción separada**, readquiriendo el lock y revalidando todo; máximo tres intentos de inserción según el brief. Nunca continuar usando una transacción abortada. La lista inicial de candidatos no se limita a tres recursos. Sin candidatos o agotados los intentos: `409 SLOT_TAKEN`. Un timeout del lock o de consulta es error transitorio de servicio, no “hueco ocupado”.
7. Commit y respuesta. El dispatcher se despierta después del commit, pero su ejecución por rutina de host garantiza progreso aunque el proceso muera antes de despertarlo. No depender de una promesa “fire-and-forget” como único disparador.

**Demostración de la carrera bloqueo/reserva:** si gana la reserva, el alta del bloqueo posterior ve la cita y responde `409 APPOINTMENTS_CONFLICT` con los IDs solo al admin. Si gana el bloqueo, la reserva posterior lo ve y se rechaza. Un bloqueo de varios recursos adquiere el mismo lock y se confirma entero o no se crea ninguno. No se cancela al paciente implícitamente.

Las modificaciones de reglas y desactivaciones no cancelan citas preexistentes, pero la reserva que quede detrás del lock ya ve la nueva configuración. La disponibilidad pública puede quedar obsoleta justo después de leerse: es orientativa, no una promesa de reserva.

### Reprogramación y cancelación

- Orden universal: lock de agenda → filas de citas por UUID → notificaciones por UUID. Dispatcher usa cita → notificación y no intenta adquirir el lock de agenda después: evitar ciclos de espera.
- Comprobar titular/rol, estado `confirmed`, ventana y versión bajo lock. Reprogramar a la misma hora devuelve la cita existente sin eventos ni mensajes nuevos; no crea una cadena vacía.
- Reprogramar: cancelar la original, invalidar sus avisos no finalizados, crear nueva cita con duración global vigente, enlaces de cadena, snapshot de canales y eventos en ambas. Si cualquier operación falla, rollback completo.
- La nueva cita puede reutilizar el recurso original o cualquier otro elegible. El paciente nunca lo elige.
- Dos reprogramaciones simultáneas: gana una; la otra recibe `409 APPOINTMENT_STATE_CONFLICT` con la referencia pública de la sucesora si pertenece al mismo paciente.
- Cancelar una cita ya cancelada con la misma intención devuelve su estado sin nuevos avisos. Intentar cancelar una ya completada/no presentada es conflicto; reprogramar una cancelada también.
- `completed` y `no_show` se permiten solo a admin y solo tras el inicio; no pueden usarse para “liberar” una reserva futura. Mantienen el registro histórico.


## 4. Modelo de datos final

Esta sección es normativa para las migraciones posteriores. Conserva los campos de negocio del brief salvo cambios indicados. UUID para entidades de negocio, enteros para IDs del adaptador de autenticación y `bigint` para historiales. `timestamptz` para instantes, `time` solo para recurrencias locales. Índices de claves foráneas usados en consultas.

### 4.1 Identidad y configuración

| Tabla | Campos y restricciones finales |
|---|---|
| `users` | Esquema exacto del adaptador verificado, más `role`, `phone_e164`, `timezone`, `created_at`, `updated_at`. Email normalizado y único; el proceso de normalización se aplica antes de crear/consultar identidades. `pg-adapter 1.11.3` no devuelve `role` en todos sus `RETURNING`: poblar ID y rol con consulta explícita en sesión/guardas. Sus IDs serial numéricos se normalizan a string en la frontera Auth y a entero positivo al entrar a los módulos de negocio. |
| `accounts`, `sessions`, `verification_token` | Nombres y tipos del brief contrastados por el coordinador con `pg-adapter 1.11.3`; unicidad `(provider, providerAccountId)`, `sessionToken` y token según contrato real. Expiración y consumo atómico del enlace mágico. La promoción inicial por `ADMIN_EMAILS` necesita UPDATE explícito tras verificar email; no ocurre por un campo mágico del adapter. |
| `patient_contact_preferences` | `user_id`, `channel` (`email`/`whatsapp`), `enabled`, `consent_record_id?`, `opted_out_at?`, `updated_at`; PK `(user_id, channel)`. No usar una preferencia como prueba automática de consentimiento legal suficiente. |
| `consent_records` | UUID, `user_id`, `purpose`, `channel?`, `policy_version`, `action` (grant/withdraw/acknowledge), `occurred_at`, `source`; metadatos mínimos. Append-only, sin texto clínico. Retención y base jurídica pendientes de revisión de clínica. |
| `resources` | UUID, nombre 1–100, `active`, `created_at`, `updated_at`, `version`. Sin DELETE de aplicación. |
| `availability_rules` | Campos del brief, `version` de conjunto en el recurso; `start_time < end_time`, horas locales con precisión de minuto. Rechazar solapamientos de reglas activas de un mismo recurso/día, permitir adyacencia. Validación bajo lock de agenda. |
| `time_off` | UUID, recurso obligatorio, inicio/fin UTC, motivo interno, creador, timestamps. Fin > inicio. Unicidad opcional de petición mediante idempotencia, no por texto. Bloqueos superpuestos se rechazan para evitar duplicidad administrativa; rangos adyacentes sí. No `ON DELETE CASCADE` desde recursos. |
| `clinic_contacts` | UUID, nombre, canal (`email`/`whatsapp`), valor normalizado, `active`, timestamps, `version`; unicidad `(channel, normalized_value)`. Validación E.164/email antes de activar. Sin destinatarios de ejemplo activos. |
| `app_settings` | Singleton `id=1`; datos del brief más `version`, `email_from_name?`, `email_reply_to?`. Las credenciales SMTP no viven aquí. Offsets normalizados con 120 obligatorio, valores 120–20160, sin nulos/duplicados. `min_notice_minutes >= 0`, `max_horizon_days` 1–365, ventana de cancelación 0–720 h. Zona IANA validada. |

`whatsapp_enabled` y `email_enabled` habilitan canales disponibles, no sustituyen la baja de cada paciente. El servidor exige que exista un canal de notificación utilizable al crear citas nuevas. Si administración pausa el único canal, recibe advertencia explícita de citas sin vía de aviso, y monitorización conserva la incidencia; no se falsea el envío.

### 4.2 Citas y auditoría

| Tabla | Campos y restricciones finales |
|---|---|
| `appointments` | Campos del brief + `version integer >=1`, `booking_channels` array único de canales activos de v1, `notification_exception_reason?`, snapshot de nombre/contactos necesarios para la comunicación y trazabilidad. Array no vacío salvo excepción administrativa con razón obligatoria. `ends_at > starts_at`; CHECK de `ends_at = starts_at + duration_minutes * interval '1 minute'`. `patient_notes` máx. 2000 y `admin_notes` máx. 4000, nunca intercambiables. UUID `rescheduled_from` único cuando no sea nulo; FK sin cascada. Estado cancelado exige fecha/actor o actor de sistema y razón de evento. |
| `appointment_events` | ID incremental, cita, tipo restringido (`created`, `rescheduled`, `cancelled`, `completed`, `no_show`, `notification_failed`, `patient_confirmed`), actor/actor de sistema, metadatos versionados y redactados, `created_at`. Índice `(appointment_id,id)`. Append-only. |
| `audit_events` | Actor, acción, entidad/ID, fecha, `request_id`, cambios permitidos sin secretos ni notas clínicas; registra también cambios de rol, ajustes, contactos, bloqueos y accesos administrativos relevantes. Append-only. |
| `api_idempotency_keys` | `(actor_scope, route_scope, key)` único; hash de solicitud canónica, estado, recurso creado, respuesta/HTTP status, fecha y caducidad. Inserción/resultado dentro de la transacción de negocio. Scope liga actor y operación/ID de cita, nunca solo IP. |

**Restricción imprescindible:** `EXCLUDE USING gist (resource_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE status='confirmed'`, con `btree_gist`. Esta sigue siendo la última protección contra sobreventa incluso ante una ruta que accidentalmente omita la precomprobación.

Índices: paciente/inicio/id; recurso/inicio; estado/inicio; rango GiST; sucesor único por `rescheduled_from`. Un recurso desactivado mantiene FKs y citas. `citas_app` carece de DELETE sobre históricos y de UPDATE sobre eventos, aunque tenga DML sobre otras tablas. `updated_at` genérico; incremento de versión controlado y consistente.

La exclusión no puede comprobar otra tabla (`time_off`); la protección contra esa carrera es el protocolo obligatorio de lock compartido por todos los escritores Next. Las tareas de administración SQL fuera de la aplicación también deben seguirlo o ejecutarse en mantenimiento. No se ofrece acceso SQL de escritura a n8n.

### 4.3 Outbox, intentos y entrega

Se sustituye el enum ambiguo de notificaciones por dos dimensiones:

- `notification_status`: `pending`, `sending`, `accepted`, `failed`, `unknown`, `cancelled`, `skipped`.
- `delivery_status`: `untracked`, `pending`, `delivered`, `read`, `bounced`, `failed`, `unknown`.
- En la UI: **pendiente**, **en curso**, **aceptado por proveedor**, **entregado**, **leído**, **fallido**, **resultado desconocido**, **cancelado**, **omitido**. No etiquetar aceptación como entrega.
- La palabra `sent` en un sistema externo se mapea a `accepted` solo si su documentación afirma aceptación; nunca por coincidencia del nombre. Correo SMTP aceptado tiene entrega `untracked` salvo recepción fiable de rebotes/eventos.

| Tabla | Campos y restricciones finales |
|---|---|
| `notifications` | UUID; `appointment_id?` sin cascada; `event_id?`; `kind`; canal; destinatario normalizado/snapshot; `patient_id?` o `clinic_contact_id?`; `template`, `template_version?`, payload de variables permitidas; `scheduled_for`; estado y entrega; `claims_count >=0`, `attempts >=0` (permisos de envío al proveedor), `max_attempts=5`; `next_attempt_at?`; `lease_expires_at?`, `lock_token?`, `current_attempt_id?`; `accepted_at?`, `delivered_at?`, `read_at?`, `external_message_id?`; `cancel_requested_at?`, `terminal_at?`, `terminal_reason?`, `last_error_code?`; `dedupe_key` única; timestamps. `kind` añade `daily_digest` y `system_alert`; `push` reservado pero rechazado en v1. |
| `notification_attempts` | UUID `id` estable por ejecución; notificación, `attempt_no` (secuencia de claims, nunca se reutiliza), `provider_attempt_no?` asignado al autorizar, `lock_token` obligatorio, `started_at`, `authorized_at?`, `finished_at?`, `outcome` (`claimed`, `authorized`, `accepted`, `rejected`, `skipped`, `unknown`), código/error limitado y saneado, proveedor/message ID, versión de plantilla. Único `(notification_id,attempt_no)`, único token, único `(notification_id,provider_attempt_no)` no nulo. Se crea al reclamar, no al recibir el callback. |
| `notification_attempt_events` | Historial append-only: ID, intento, tipo, fecha, `callback_event_id?` único, hash del cuerpo, datos permitidos. El registro-resumen del intento puede avanzar; sus eventos nunca se sobrescriben. Evita usar payloads brutos con tokens o datos clínicos. |
| `integration_inbox` | `(source,event_id)` único, hash cuerpo, tipo, correlación, resultado/HTTP status y fecha. Deduplica callbacks, inbound, ACK y respuestas legítimas repetidas. Conflicto de mismo ID con cuerpo diferente: `409 EVENT_ID_CONFLICT`. |
| `recipient_dispatch_state` | `(channel,recipient_key)` único, `next_allowed_at`, `active_attempt_id?`, `lease_expires_at?`; key HMAC de destinatario para serializar permisos sin mostrar teléfonos. Garantiza no iniciar dos envíos simultáneos al mismo número desde varias instancias. |
| `dispatcher_runs` | ID, inicio/fin, estado, cantidades y error no sensible. Salud y alertas de falta de progreso. |

`dedupe_key` incluye evento estable, cita, tipo, canal, destinatario normalizado y offset o `now`. Para cita: `appointment:{id}:event:{event_id}:{kind}:{channel}:{recipient_hash}:{offset|now}`. Para digest: `digest:{clinic_local_date}:{contact_id}:{channel}`. El hash no es anonimización; se trata igualmente como dato personal.

El evento evita colisionar alertas de distinta causa. Reprogramar tiene cita nueva; cancelar/crear se identifican por eventos distintos. La restricción única y `ON CONFLICT DO NOTHING` hacen repetible el encolado del mismo evento. No insertar más avisos en cada lectura ni después del commit.

Índice de reclamación: `(next_attempt_at, scheduled_for, id)` parcial para `pending/failed` sin `terminal_at`; consultas filtran también `attempts < max_attempts`. Índices por cita/estado, proveedor/message ID y lease para barrido. Los `request` y `response` completos del ejemplo se sustituyen por campos permitidos redactados; retención separada de la cita.

### 4.4 Migraciones e inicialización

1. Extensiones provisionadas con credencial autorizada; si `citas_migrator` no puede instalarlas, preflight claro y acción de DBA, no elevar privilegios de la aplicación.
2. Runner propio usa advisory lock de migraciones, tabla `schema_migrations` con versión/checksum/fecha, una transacción por archivo y rechazo de checksum cambiado. Índices normales dentro de transacción; un futuro índice `CONCURRENTLY` necesita migración explícita no transaccional.
3. Orden: auth y ajustes → recursos/reglas → citas/exclusión/eventos → outbox/intentos/inbox → índices/triggers/privilegios.
4. Seeds repetibles: singleton, un recurso estable `Sillón 1` y reglas indicadas. Contactos reales solo por configuración explícita. Sin credenciales, usuarios administradores ficticios ni mensajes automáticos al sembrar.
5. `citas_migrator` propietario; `citas_app` DML mínimo y secuencias necesarias, sin DDL, sin superusuario ni `BYPASSRLS`. n8n no tiene `DATABASE_URL`.
6. Antes de exponer reserva: migraciones, canales reales configurados, contacto de clínica y SMTP Auth comprobados con pruebas autorizadas. La interfaz distingue “configuración incompleta”, no confirma mensajes inexistentes.


## 6. Outbox y protocolo de entrega sin promesas imposibles

### 6.1 Encolado y selección

- En commit de reserva: confirmación por cada canal elegido; recordatorios cuyo instante aún no ha pasado; aviso por cada contacto activo; un evento de negocio compartido como origen. La confirmación tiene `scheduled_for=instante de commit aproximado`, no una fecha de ejemplo arbitraria.
- Si `scheduled_for == instante de evaluación`, se crea y queda vencida para envío inmediato. Offsets pasados no se insertan y se registra el resumen del motivo; para un recordatorio 2 h ya imposible por alta manual se registra explícitamente `two_hour_reminder_unavailable`.
- Cancelar/reprogramar invalida pendientes y fallidas; una fila ya en curso recibe `cancel_requested_at` y se revoca su autorización si aún no se concedió. Nunca borrar intentos históricos.
- Dispatcher reclama hasta 25 filas vencidas con `FOR UPDATE SKIP LOCKED`, filtrando terminales, canal habilitado, `attempts < max_attempts`, `scheduled_for` y `next_attempt_at`. Claim y creación de intento con token nuevo ocurren en una transacción corta.
- Después del commit envía a n8n fuera de transacción. No mantener locks de DB durante llamadas HTTP.
- Payload incluye `notificationId`, `attemptId`, `attemptNo`, `lockToken`, `dedupeKey`, `expiresAt`, canal/destinatario normalizado, template y variables permitidas. Nunca motivo de consulta, seguro, admin_notes ni razón libre de cancelación.
- Variables de fecha incluyen zona explícita; por defecto se muestra hora de clínica y, si difiere, equivalencia del paciente. Nada de “hoy” sin controlar zona.

### 6.2 Qué hace n8n

1. Validar firma; reintentos automáticos de nodos y workflows deshabilitados para el envío. Una invocación equivale a un intento de negocio.
2. Pedir autorización al endpoint Next inmediatamente antes de llamar al proveedor. Dos ejecuciones con el mismo intento no reciben dos permisos. Si obtiene `wait`, finaliza esa invocación sin enviar; Next vuelve a ponerla elegible sin consumir presupuesto de proveedor.
3. Serialización por destinatario en Next: como mínimo 1 s entre autorizaciones WhatsApp, también entre procesos. Al concluir un envío se actualiza la siguiente autorización conservadoramente; un intento activo bloquea otro al mismo destinatario hasta resultado o resolución de lease.
4. Si obtiene `send`, hacer una única llamada con timeout 15 s y reportar aceptación/rechazo/desconocido. Si la autorización se pierde en tránsito, no repetir ciegamente el envío.
5. Si el resultado al proveedor es conocido pero falla el callback, repetir **el callback firmado**, no la llamada al proveedor. Guardar la evidencia de ejecución en n8n con retención limitada y acceso restringido.
6. Sin idempotencia soportada por proveedor, no reejecutar desde el nodo de envío una ejecución detenida; el runbook permite reenviar resultados o resolver manualmente.

El permiso reduce la ventana cancelación/envío, no la elimina: si la cancelación ocurre después de autorizar, el proveedor puede aceptar un recordatorio antiguo. No hay transacción distribuida con WhatsApp/SMTP. Se registra `accepted_after_cancellation`, no se oculta ni se reintenta ese recordatorio. El paciente recibe el aviso posterior de cancelación; las plantillas no garantizan orden de llegada de redes externas.

### 6.3 Resultados e intentos obsoletos

- Resultado normal: bloquear notificación, comprobar `attemptId`, `attemptNo`, token y estado. Registrar evento único y avanzar el resumen.
- `accepted`: fijar `accepted_at` una sola vez, guardar ID externo y detener cualquier reintento. Entrega `pending` si se esperan ACK, o `untracked` si no.
- `rejected` definitivo: `failed` con `terminal_at`. `invalid_chat_id`, baja o bloqueado: `skipped` con razón normalizada. Credenciales inválidas: fallo terminal y alerta operativa.
- Rechazo inequívoco y transitorio: `failed` no terminal con `next_attempt_at`. Se respeta `Retry-After` acotado por política operativa. Un timeout de una llamada de envío **no prueba rechazo**: `unknown`.
- Callback duplicado idéntico: 200, sin cambiar timestamps ni duplicar historial. Dos resultados contradictorios del mismo intento: evento de incidencia; `accepted` con evidencia gana sobre rechazo para impedir reenvío, pero no se pierde la anomalía.
- Callback tardío de un intento antiguo: se autentica y archiva asociado al intento original. Un fallo antiguo no degrada el actual. Una aceptación tardía es evidencia de posible envío: impide posteriores reintentos y fija aceptación, sin sobrescribir el intento actual ni borrar un estado de cancelación. Si existe otro intento ya autorizado, se marca riesgo de duplicado y se alerta.
- ACK se correlaciona por proveedor/instancia/message ID. No inferir la cita por teléfono y hora. Entrega progresa a `delivered/read`, nunca vuelve atrás por un ACK retrasado. Rebotes/fallos posteriores a aceptación se registran sin reenviar automáticamente un mensaje que ya pudo verse.

### 6.4 Backoff, leases y límites

- Presupuesto inicial **5 intentos totales**, no 5 reintentos. Esperas antes de intentos 2–5: 1, 5, 15 y 60 minutos, con jitter acotado e inyectable para pruebas. El tramo de 6 h del brief solo tendría sentido con un sexto intento y no se usa por defecto.
- Un claim fallido antes de conceder permiso de proveedor se puede reencolar con seguridad; incrementa `claims_count` y genera un `attempt_no` nuevo, pero no consume `attempts`. Solo `/authorize` incrementa atómicamente `attempts` y asigna `provider_attempt_no`. Así una caída de n8n no agota todos los envíos sin haberlos autorizado. Los callbacks siempre identifican el claim con `attemptId/attemptNo/token`, no solo el contador de proveedor.
- Claim lease inicial 60 s, permiso con validez corta y plazo máximo acorde al timeout; barrido de recuperación cada minuto, con alerta si persiste más de 15 min. Nunca soltar filas solamente porque pasó un reloj.
- Si el lease caduca y **nunca se autorizó** la llamada externa: volver a pendiente. Si se autorizó y se perdió el resultado: `unknown`, sin reenvío automático. Consultar estado por ID/idempotency key si el proveedor lo permite y se ha comprobado; en otro caso intervención explícita.
- Con idempotencia del proveedor probada, la clave externa debe ser estable por notificación, no por intento. Solo entonces se puede reintentar automáticamente un resultado ambiguo con esa misma clave.
- No reintentar recordatorios una vez iniciada la cita; marcarlos `skipped/expired`. Confirmaciones retrasadas de una cita cancelada se omiten. Alertas y cancelaciones llevan una caducidad operativa explícita, no viven eternamente en una cola sin revisión.
- Reintento manual de una notificación aceptada no está permitido; “enviar de nuevo” sería otro evento explícito fuera del reintento de fallos. El resultado desconocido siempre muestra la advertencia de duplicación.

### 6.5 Workflows y proveedor

Se diseñan los cuatro workflows del brief con esta corrección: n8n transporta; Next decide, encola, contabiliza e impone idempotencia. El digest de las 08:00 pide a Next que encole un evento diario; no hace envíos al margen de la outbox. El workflow de alertas comunica incidentes a Next y debe tener monitorización del host independiente si Next o n8n están caídos.

La documentación pública confirma `POST https://api.wawp.net/v2/send/text` con `instance_id`, `access_token`, `chatId`, `message`, y opcionales `message_type` y `respect_opt_out`. El JID individual usa el E.164 sin `+` seguido de `@c.us`; límite publicado 4096 caracteres y límite propio de plantillas inferior a 1000. No se documenta clave idempotente ni ID de cliente. Por ello un timeout ambiguo produce `unknown` y revisión/reconciliación, no retry automático. Los ejemplos de respuesta son inconsistentes: el parser definitivo necesita un fixture real autorizado, no un campo `message_id` supuesto.

Wawp documenta `message.ack` con ID de evento separado del ID de mensaje y ACK 1/2/3 para enviado/entregado/leído. Su guía dice que el webhook de origen no lleva HMAC: la firma n8n→Next no acredita por sí sola que Wawp originó el evento. Antes de exponer inbound/ACK, verificar la protección Wawp→n8n, con secreto de ruta fuera de logs y allowlist solo si hay IPs acreditadas; sin origen autenticado no se aplican bajas/altas ni ACK. No se acredita condición de proveedor oficial de Meta. La URL base no se concatena con otro `/v2`. Evidencia y fuentes completas: `UPSTREAM.md`.

`BAJA/ALTA`: registrar evento y actualizar preferencia del canal, respetando estado del proveedor. `CONFIRMO`: evento informativo en la cita inequívoca, sin cambiar `confirmed` a otro estado inventado. `CANCELAR`: por defecto devolver enlace de gestión autenticado, no cancelar ciegamente una cita por un texto recibido desde un número compartido o con varias citas. Ningún inbound cambia salud, rol o identidad.


## 7. Agenda en tiempo real

- Trigger `pg_notify` tras cambios de citas, recursos, reglas y bloqueos; solo IDs/tipo, sin notas, teléfono ni email. NOTIFY se entrega después del commit.
- Cada instancia persistente tiene un `pg.Client` dedicado para LISTEN; no ocupa un cliente prestado del pool indefinidamente. Pool 10–20 **por instancia**, dimensionando suma total más listeners y migraciones.
- SSE transmite `agenda-invalidated` y heartbeat; cada mensaje hace reconsultar el rango visible. Al abrir/reconectar y al recuperar foco se reconsulta aunque no haya evento.
- LISTEN/NOTIFY no es un registro durable. Al reconectar el listener se invalida toda agenda; no anunciar recuperación por `Last-Event-ID` si no se ha implementado un log durable.
- Cambios en cualquier instancia invalidan las otras por Postgres. Cerrar listeners de cliente al abortar, limitar conexiones SSE por usuario/IP, proxy sin buffering y con timeouts apropiados.
- Sesiones SSE tienen vida máxima y revalidación periódica del rol; logout, revocación o promoción inversa no dejan una conexión administrativa abierta para siempre.
- Polling de respaldo cada 15 s; objetivo <2 s se mide solo con SSE sano. En modo respaldo se informa de actualización reducida; no fingir el mismo SLA.

