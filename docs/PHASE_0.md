# Fase 0 — Diseño implementable del sistema de citas

**Estado:** propuesta técnica para implementar; no contiene código de producto.  
**Ámbito:** una clínica, Next.js persistente, PostgreSQL autoalojado, n8n y Wawp.  
**Destino de la documentación:** `docs/` dentro de la carpeta indicada por Juan.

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

## 2. Supuestos y decisiones para `docs/DECISIONS.md`

| ID | Decisión |
|---|---|
| D01 | Clínica única; recursos = plazas que pueden atender en paralelo. Valor inicial: un recurso. No se inventa un profesional compartido. |
| D02 | Zona de clínica `Europe/Madrid`; interfaz es-ES y 24 h; UTC para instantes. La zona del paciente solo cambia presentación, nunca el significado de un horario reservado. |
| D03 | Duración inicial 30 min, configurable 5–480; sin buffers ni servicios. Las citas existentes conservan el intervalo y duración originales. |
| D04 | Horario inicial lun–vie 09:00–13:00 y 15:00–19:00; sáb 09:00–13:00; domingo cerrado. Reglas con intervalos locales, sin cruzar medianoche. |
| D05 | Horizonte: instante de evaluación más 60 días naturales conservando la hora local en la zona de clínica, sin extender al final del día. Antelación mínima 120 minutos transcurridos. Intervalos de ocupación siempre `[inicio, fin)`. |
| D06 | Cancelar y reprogramar hasta el instante `starts_at - 24 horas transcurridas`, inclusive. Administración puede omitir esa ventana; no puede solapar citas. |
| D07 | Reserva exige sesión de enlace mágico por correo y al menos un canal de negocio habilitado y autorizado. Nombre y teléfono se completan antes de confirmar. No se reserva antes del login ni se mantiene un hueco bloqueado mientras llega el correo. |
| D08 | El objetivo de 60 s excluye latencia del proveedor de correo; el sistema no garantiza una primera autenticación completa en ese tiempo. La selección de hueco se conserva al volver del enlace y se revalida. |
| D09 | `force` administrativo solo omite antelación mínima. No permite inicio pasado ni omite horario, rejilla, recurso activo, horizonte, bloqueos, intervalo válido ni exclusión. La ventana de cancelación se omite por rol, no por `force`. |
| D10 | Cambios de horarios, duración y desactivación de un recurso no alteran citas confirmadas. Se muestran advertencias y recepción resuelve las excepciones. Un bloqueo puntual nuevo, en cambio, se rechaza si pisa citas confirmadas. |
| D11 | Reprogramar crea una cita nueva y cancela la anterior en una única transacción. Solo una sucesora por cita. Si el destino falla, la cita original sigue intacta. |
| D12 | Recordatorios por defecto: 10080, 1440 y 120 minutos transcurridos; se deduplican, ordenan y fuerzan a contener 120. De 120 a 20160 minutos. |
| D13 | Cambiar offsets afecta a reservas futuras, no reescribe automáticamente el pasado. Bajas y desactivaciones de canal sí bloquean envíos pendientes. No se reactiva automáticamente lo previamente cancelado por una baja. |
| D14 | Una pausa global de canal suspende sus envíos y muestra advertencia operativa; no permite “colar” envíos ya prohibidos. Reservas nuevas exigen al menos otro canal utilizable. Una baja individual marca lo afectado `skipped`, no un fallo a reintentar. |
| D15 | Ningún destinatario ficticio habilitado: contactos de recepción inicialmente vacíos o inactivos. Antes de producción se exige configurar al menos un contacto real validado. No se envían pruebas sin aprobación y número de prueba. |
| D16 | Formulario conserva primera visita y seguro opcionales del brief. Motivo es opcional y limitado; nunca pasa al payload de mensajería, a SSE, a enlaces, al `.ics` ni a logs. |
| D17 | Enlaces de gestión abren la aplicación y requieren sesión del titular. No son secretos que otorguen acceso por sí mismos. El `.ics` también exige autorización y no publica URL privada de calendario. |
| D18 | Plantillas de negocio viven en n8n, con versión identificable registrada por intento; solo variables permitidas. Auth usa su plantilla SMTP separada. |
| D19 | No borrado físico de recursos, pacientes o citas mediante CRUD ordinario. Retención, supresión y anonimización requieren procedimiento aprobado; no se ejecuta borrado automático de datos de salud por una cifra inventada. |
| D20 | Cuentas de administración nominales. `ADMIN_EMAILS` solo puede promover al verificar el correo; nunca confiar en un email declarado sin verificar. Las guardas consultan el rol vigente en base de datos, no una copia obsoleta del navegador. |

### Configuración temporal y cambios de hora

- Una regla semanal guarda `weekday` de 0 a 6 y horas locales sin zona. Se expande para cada fecha usando la zona IANA de la clínica.
- La rejilla se ancla al comienzo de cada tramo semanal. Para duración 45 min y tramo 09:00–13:00: 09:00, 09:45, 10:30, 11:15, 12:00; no se ofrece 12:45.
- Un inicio local inexistente durante el salto de primavera se omite; no se desplaza silenciosamente a otra hora. Si el límite local del tramo no existe, se toma el primer instante válido posterior, se registra la resolución y se siguen descartando los inicios nominales inexistentes.
- Un inicio local ambiguo en otoño puede producir dos instantes distintos. Se ofrecen ambos si su duración real cabe en el tramo. Etiquetas con zona/offset distinguen las dos ocurrencias de la misma hora.
- Para límites ambiguos del tramo: apertura usa la primera ocurrencia y cierre la última. Para cada inicio válido, el fin se obtiene añadiendo la duración en minutos **transcurridos**. Nunca se crea una cita cuya duración real difiera del snapshot.
- Se deduplica por instante UTC, no por texto local. Dos etiquetas locales iguales en un cambio de hora no implican el mismo hueco.
- La implementación elegirá primitivas de la librería que permitan detectar ambigüedad explícitamente; no confiar en la conversión silenciosa por defecto. Si `date-fns` + `@date-fns/tz` no ofrecen esa detección de forma segura en las versiones fijadas, se justificará un adaptador de zona compatible antes de codificar, no aritmética manual.
- Horizonte por días naturales en la zona de clínica; ventanas de 2/24 h y offsets por duración transcurrida. Las pruebas documentarán esta diferencia en días de 23 y 25 horas.
- Cambiar la zona horaria de clínica se permite solo sin citas futuras confirmadas. Si las hay, `409 TIMEZONE_CHANGE_REQUIRES_REVIEW`: no reinterpretar masivamente reglas, bloqueos ni citas.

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

## 8. Plan de PR y dependencias

Antes de cada PR se revisan `docs/DECISIONS.md` y los requisitos efectivos. No abrir PR sin Git/remoto configurados; hasta entonces, preparar cambios locales solo en la carpeta autorizada y comunicar el límite. Los números describen el orden, no afirman PR creados.

| PR | Alcance, ficheros previstos y dependencia | Prueba de salida |
|---|---|---|
| 00 — documentación de Fase 0 | `docs/ARCHITECTURE.md`, `DECISIONS.md`, `API.md`, `TEST_PLAN.md`, `PR_PLAN.md`, esqueleto `RUNBOOK.md`; sin producto. Registrar versiones fijadas de Auth y contratos verificados de proveedor. | Revisión cruzada brief→decisión→contrato→prueba; Markdown/enlaces. No inventar resultados de lint de una app inexistente. |
| 01 — fundamento reproducible | pnpm/Next estable/TS estricto/Tailwind/shadcn, env validation, Docker local Postgres, `db/migrate.ts`, migraciones, seeds seguros, privilegios, CI y health. | Base vacía y segundo arranque reproducibles; checksums; extensión faltante; permisos negativos; sin secretos. |
| 02 — identidad y acceso | Auth decidido, adapter contrastado, SMTP mágico, perfiles, roles, guardas y promoción explícita. | Link único/caducado, sesión DB, A≠B, CSRF, escalada de rol y rate limits. SMTP solo contra destino autorizado. |
| 03 — núcleo transaccional | Scheduling, lock común, exclusión, disponibilidad, reserva/cancelación/reprogramación, idempotencia. Migraciones de outbox y escritura transaccional ya presentes, aunque el transporte se entregue después. | Concurrencia real 1/2/4 recursos, bloqueo/reserva, reprogramación atómica y DST; caída de proceso tras commit conserva outbox. |
| 04 — reserva pública | Dos pasos, login preservando selección, perfil, confirmación, mis citas y `.ics`. No expone reserva pública hasta que exista un canal operativo; no mostrar éxito de envío en modo desarrollo. | Playwright móvil 375 px, teclado, sin datos internos en JSON/HTML, conflicto de hueco con otra pestaña. |
| 05 — outbox y seguridad de integración | Dispatcher, inbox, HMAC, authorize/result, intentos, leases, unknown, callback retry y observabilidad. | Dispatcher concurrente; firma, replay/duplicado legítimo; caída antes/después de permiso; callback obsoleto; cancelación en vuelo. |
| 06 — workflows reales | JSON n8n importables sin secretos, Wawp/email, inbound, ACK, digest y alertas, fixtures de contrato contrastados. | Un envío autorizado real por canal y destinatario de prueba, aceptación vs entrega, rechazo vs timeout; sin reintento automático ambiguo. |
| 07 — operaciones de agenda | Admin agenda/listado, SSE/polling, pacientes, recursos, horarios, bloqueos, alta manual y estados finales. | Agenda <2 s con SSE; dos recursos reales del modelo; bloqueos atómicos; pérdida/reconexión de listener; permisos. |
| 08 — configuración e historial | Ajustes, contactos reales, preferencias, retención configurable, notificaciones/reintento y auditoría. | 120 obligatorio, versión obsoleta, canal sin destinatario, baja/alta, retries terminales y advertencia unknown. |
| 09 — endurecimiento y operación | E2E, a11y, backups/restore, despliegue Node persistente, monitorización, runbook, README y revisión clínica/legal. | `pnpm lint && pnpm typecheck && pnpm test`, suite integración/E2E, restore aislado y demo autorizada. |

La división respeta las fases funcionales, pero adelanta el esquema/outbox al núcleo: no dejar una fase que confirme citas sin registrar duraderamente sus avisos. No hace falta construir el panel para que el módulo de bloqueos/recursos tenga sus reglas y pruebas desde el PR 03.

### Despliegue y reversión

- Entornos separados: local/CI con Postgres real y adapters de prueba que se identifican como tales; preproducción con credenciales de prueba autorizadas; producción con destinos reales. Nunca simular un envío como real.
- Aplicar migraciones compatibles antes del código y ejecutar preflight. Desplegar con reserva pública cerrada hasta SMTP Auth, dispatcher, contacto real y flujo de prueba estén listos.
- Habilitar reserva y transporte por configuración operativa; monitorizar cola/latencia/errores. Retirar tráfico o pausar dispatcher ante incidente, sin descartar outbox.
- Rollback de código solo si compatible con el esquema; migraciones aplicadas son inmutables y la corrección se hace hacia delante. No restaurar un backup antiguo para arreglar un bug sin plan de pérdida de reservas.
- Backup diario cifrado y restore aislado documentado; objetivo provisional RPO ≤24 h con dumps, RTO a medir en ensayo. Con necesidad inferior, diseñar WAL/PITR antes de prometerlo.
- TLS con verificación de CA/hostname en conexiones remotas, además de la red privada; `sslmode=require` por sí solo cifra pero puede no autenticar al servidor según configuración.

## 9. Matriz de prueba y criterios demostrables

### Concurrencia y transacciones — Postgres real

1. Un recurso, diez peticiones al mismo instante con claves distintas: exactamente 1 creación y 9 conflictos; dos recursos: 2 y 8; cuatro recursos libres: 4 y 6, sin límite artificial de tres.
2. Diez solicitudes con una misma idempotency key: una cita, un evento de creación, mismo resultado y ningún duplicado de outbox. Misma key y cuerpo distinto: conflicto.
3. Citas adyacentes aceptadas; solapadas rechazadas por `23P01`, incluso vía SQL de prueba que evita la precomprobación.
4. Barreras de concurrencia entre reserva/bloqueo, reserva/desactivación, reserva/cambio de duración y dos reprogramaciones. Afirmar estado final e historial, no solo HTTP.
5. Fallo al insertar un recordatorio o una auditoría revierte la reserva; fallo después del commit antes de responder se recupera con idempotencia.
6. Destino ocupado al reprogramar: original confirmada y recordatorios originales intactos. Un sucesor máximo; ningún bloqueo liberado a medias.
7. Cambio de reglas deja existente pero no permite nueva reserva fuera de ellas. Estado completed/no_show no puede liberar una cita futura.

### Tiempo y disponibilidad

- Tramos partidos, 30/45/90 min, fin exacto de tramo, medianoche, años bisiestos, horizonte y mínimo en los límites.
- Madrid: 29/03/2026 y 25/10/2026; Nueva York: 08/03/2026 y 01/11/2026. Probar rangos que crucen la transición, no solo fechas con horario ordinario 09:00.
- Hora inexistente omitida, hora ambigua con dos UTC y etiquetas distinguibles, duración real correcta. Comparar resultados con instantes de referencia independientes.
- Cita exactamente a 2 h, a menos de 2 h con force, offsets pasados, baja antes de dispatch, cambios de preferencias y duración original inmutable.
- Catálogo de huecos con `includeTaken`: ningún recurso, cantidad de plazas, nota ni detalle del bloqueo.
- Rendimiento <300 ms para mes completo en dataset y hardware documentados (por ejemplo 10 recursos y 24 meses de historial), midiendo percentiles calientes y fríos; no declarar cumplimiento por intuición.

### Integración de notificaciones

- Dos dispatchers reclaman a la vez: un intento por fila; dos permisos para el mismo intento: solo uno autoriza envío.
- Timeout antes de permiso se recupera; timeout después de posible envío produce unknown, no reenvío silencioso.
- `accepted` dos veces no cambia `accepted_at`; callback firmado y reintentado después de 5 min con firma nueva devuelve mismo resultado; replay antiguo se rechaza.
- Token/attempt ausente, ajeno o obsoleto nunca finaliza el intento actual; evidencia tardía aceptada se conserva e impide otro envío.
- Cancelación antes de permiso impide envío; después de permiso deja incidente trazable y no promete abortar el proveedor.
- ACK delivered/read antes o después del callback se reconcilia por ID externo y nunca regresa de leído a pendiente.
- 429 inequívoco respeta Retry-After; credencial inválida terminal; chat inválido skipped; cinco intentos máximos; primer rechazo no genera seis intentos por error de interpretación.
- BAJA detiene pendiente, ALTA no resucita una notificación antigua, digest duplicado no duplica mensajes, contacto desactivado deja de recibir.
- Contratos usan solo variables permitidas, sin datos clínicos. Un error de alerta no genera un bucle ilimitado de alertas.

### Seguridad, UX y operación

- Paciente A no puede leer/cancelar/reprogramar/descargar `.ics` de B; tampoco adivinar la existencia por el error. Escanear JSON y HTML para `adminNotes`, `resourceId`, datos de clínica internos y secretos.
- Paciente no accede a admin, SSE ni retry; rol revocado deja de ser válido; protección CSRF, validación de Origin y rate limits compartidos.
- E2E reserva autenticada, login inicial, pérdida del hueco durante login, cancelación, reprogramación, alta manual, segundo recurso, bloqueo y reintento.
- 375 px sin scroll horizontal, teclado/foco, `aria-live`, contraste AA, vacío/carga/error/sin permiso/éxito. Toast no sustituye el error en línea.
- Señales SSE sanas <2 s, fallback 15 s visible, recuperación tras caída de listener sin depender de replay inexistente.
- Bundle `.next/static` sin secretos; logs sin tokens/teléfonos completos; DB no expuesta; restauración de backup validada con conteos y prueba de autenticación/agenda en entorno aislado.

**Estado de ejecución:** son pruebas planificadas, no realizadas. En Fase 0 no existe código de producto que permita declarar verde `pnpm lint`, `pnpm typecheck`, `pnpm test` o Playwright.

## 10. Preguntas que realmente bloquean

**No hay preguntas clínicas necesarias para terminar este diseño.** Se aplican todos los valores por defecto y se avanza con documentación.

### Antes de implementar

No se necesita aprobación adicional para Auth: se respeta v5 explícita, con `5.0.0-beta.32` fijada y el riesgo de prerelease registrado. Next queda en estable `16.5.1`. Se valida compatibilidad con la versión LTS de Node elegida para despliegue antes de instalar; el coordinador ha encontrado Node 26.2.0 y pnpm 12.21.0 en el Mac, que no obligan a adoptar ese runtime en producción. Para ejecutar integración local hace falta arrancar un daemon Docker: existe CLI, pero el socket de OrbStack estaba indisponible en la comprobación. Esto bloquea ejecutar esas pruebas, no el diseño ni la escritura de documentación.

### Antes de activar producción, no antes de diseñar

- Credenciales SMTP, n8n y Wawp; dominio HTTPS, teléfono de prueba autorizado y contactos reales. Sin ellos se implementa y prueba el adapter con error claro, pero no se afirma entrega real.
- Confirmar que los recursos activados representan atención simultánea real. Por defecto solo uno; no activar dos si una sola persona debe atenderlos sin otra restricción de capacidad.
- Aprobar documentos de privacidad, base jurídica, encargados/transferencias, opt-out, retención y tratamiento de notas/seguro. No afirmar que el consentimiento explícito sea la única base posible del artículo 9; corresponde revisar la aplicable con la clínica.
- Si se exige **cero duplicados externos incluso tras timeout**, comprobar idempotencia/consulta del proveedor. Sin soporte verificable, esa garantía bloquea la salida con tal criterio; se propone aceptar cola con estado desconocido y resolución manual.
- Si pacientes sin correo deben reservar en v1, cambia la autenticación; el valor por defecto exige correo. No añadir OTP o enlaces WhatsApp portadores de acceso sin decisión.

Horarios, sábados, textos, ventana de cancelación y volumen no detienen el trabajo: ya tienen supuestos. Nombre/dirección reales y destinatarios se configuran antes de abrir a pacientes, nunca se convierten en seeds enviables inventados.

## 11. Resumen de salida de Fase 0

1. Arquitectura de clínica única con Next como único escritor, agenda serializada y exclusión SQL como última defensa.
2. Modelo completado con preferencias, consentimiento, idempotencia, eventos, intentos e inbox; sin cascadas destructivas ni filtraciones a pacientes.
3. Contratos HTTP con DTO públicos estrictos, operaciones administrativas faltantes y protocolo HMAC que admite duplicados legítimos sin replay.
4. Notificaciones con aceptación/entrega separadas y resultados desconocidos visibles; no se promete exactly-once externo ni cancelación imposible de un envío en vuelo.
5. PRs y pruebas definidos; Auth v5 fijada con prerelease explícita y verificación upstream incorporada antes de codificar adapters. Sin producto, despliegues, envíos reales ni pruebas declaradas como ejecutadas.
