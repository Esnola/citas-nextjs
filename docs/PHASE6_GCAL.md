# Fase 6 — Google Calendar como espejo — NO PROBADO

**Solo código y export inactivo.** No se ha conectado Google, importado/activado
n8n, aplicado la migración, arrancado la app ni realizado un efecto externo.
Sin tests, lint, tipos, build ni E2E por orden de Juan. Tampoco capturas.

## Alcance y privacidad

La aplicación sigue siendo la única fuente de verdad y la única escritora
de sus tablas de negocio. Google es un espejo **app → Google**; editar o borrar
allí no modifica citas, disponibilidad ni bloqueos en la app. Google → app queda
fuera de alcance.

Por decisión expresa de Juan, **el nombre del paciente sí sale a Google**.
Evento privado, sin invitados, reuniones ni recordatorios de Google:
`Cita – Nombre Apellido`, inicio y fin. El identificador completo, opaco,
se representa también como ID técnico de Google: `a` + UUID sin guiones
(33 caracteres base32hex compatibles). Sin teléfono, email del paciente,
notas, seguro, dirección, enlaces de gestión ni datos clínicos.
No se consulta Wawp para construir este payload. El nombre procede del snapshot
`appointments.patient_name`, limitado a 255 caracteres y normalizado a una línea;
un registro heredado sin nombre usa «Paciente». El paciente no accede al
calendario: no se añade como asistente ni se mandan invitaciones (`sendUpdates=none`,
sin `attendees`). Las citas se guardan siempre en nuestra BD aunque Google esté
apagado o falle: ninguna llamada a Google forma parte de la transacción de reserva.

## Configuración y puertas

Nueva migración **016_calendar_mirror.sql**, sin modificar las anteriores:
ajustes no secretos, canal/kind de outbox, tabla `appointment_calendar_events`
y trigger transaccional. No activa nada ni encola histórico al migrar.

En Administración → Configuración:

- **Activar espejo app → Google Calendar**.
- **ID del calendario de Google**, no URL ni credencial. Se obtiene en Google
  Calendar → Configuración del calendario → Integrar calendario → ID.
  Usar un calendario específico de la clínica, privado y sin invitados.
- Al activar/reanudar se encolan las citas confirmadas futuras; dedupe evita
  repetir las ya encoladas. Tras la primera fila de calendario, cambiar/borrar
  el ID se rechaza con `CALENDAR_ID_CHANGE_REQUIRES_REVIEW`: migrar el destino
  requiere revisión y limpieza explícita para no dejar eventos huérfanos.
- Desactivar **pausa**, no elimina eventos de Google. Si el ID está configurado,
  las modificaciones y cancelaciones siguen entrando al outbox durante la pausa.
  Se procesan al reanudar; los snapshots pendientes superados se omiten.

Puertas **todas obligatorias**:

| Capa | Configuración |
|---|---|
| Next, global existente | `NOTIFICATIONS_ENABLED=true` |
| Next, nueva explícita | `GCAL_MIRROR_ENABLED=true` |
| Next, destino separado | `N8N_GCAL_WEBHOOK_URL=https://<n8n>/webhook/citas-gcal` |
| Ajustes, BD | `calendar_mirror_enabled=true` e ID válido |
| n8n, nueva explícita | `CITAS_GCAL_MIRROR_ENABLED=true` |
| n8n, operación | workflow activado y credencial Google seleccionada |

Los nuevos flags vienen cerrados. `NOTIFICATIONS_ENABLED=false` **bloquea
calendario aunque haya TEST_PHONE_ALLOWLIST**; la excepción existente sigue
siendo exclusivamente WhatsApp a los números exactos permitidos. No hay
destinatario telefónico que aplicar a Calendar. Tampoco depende de los switches
email/WhatsApp de Ajustes. Los seeds por defecto no configuran ni habilitan
el espejo; no se ha modificado ningún seed.

**Importante:** abrir `NOTIFICATIONS_ENABLED` también habilita otros canales
según sus puertas existentes. Revisar el outbox de mensajes y sus flags antes
de hacerlo; esta fase no cambia valores reales ni autoriza envíos.

## Outbox, versión e idempotencia

El trigger observa INSERT y cambios en inicio/fin/estado/nombre de `appointments`.
En la misma transacción escribe un snapshot mínimo `calendar_mirror`, canal
`calendar`, sin FK de destinatario paciente/contacto/conversación; el payload
incluye únicamente el nombre como dato personal autorizado. Se usa
`calendar:<calendarId>:<appointmentId>:v<version>` como `dedupe_key`.
Cambios administrativos que no afectan horario/estado no generan otro evento.
No se usa una escritura de callback en appointments para evitar bucles.

- Confirmada/nueva/modificada: upsert. Cancelada: delete.
- Reprogramar hoy cancela la cita vieja y crea una sucesora con otro UUID:
  se elimina el evento viejo y se crea el nuevo. No se promete conservar el ID
  externo entre esos dos UUID.
- Si una solicitud de cambio incrementa `version` pero no cambia el horario,
  el snapshot pendiente sigue siendo válido: authorize compara las propiedades
  espejadas, no ese contador para ediciones ajenas al calendario.
- Snapshots pendientes superados se cierran como `calendar_superseded`.
  Authorize revalida los ajustes y el estado/horario actuales con el mutex de
  agenda existente. Una cita cancelada antes del permiso no crea evento.
- La invalidación de mensajes no cancela las filas de calendario recién
  encoladas por el trigger.
- Misma infraestructura de claims/leases, HMAC, inbox persistente, permiso
  atómico de un solo uso y callbacks correlacionados que email
  ([Fase 3](PHASE3_N8N.md)). Webhook exclusivo de Calendar; nunca se enruta
  al workflow email ni al transporte directo Wawp.
- Por cita, otra fila `sending` o `unknown` bloquea nuevas operaciones de
  calendario. De las filas pendientes se reclama primero la versión más
  reciente, también tras recuperar una lease anterior al permiso.
  Las citas distintas pueden progresar en paralelo.

Payload nuevo `calendar`:

```text
{ appointmentId, version, calendarId, googleEventId, patientName,
  operation:"upsert"|"delete", startsAt:<UTC ISO>, endsAt:<UTC ISO> }
```

El envelope conserva `eventId,notificationId,attemptId,attemptNo,lockToken,
expiresAt,dedupeKey,channel,recipient,kind,template`. Sin variables de mensaje.
`recipient` es el ID del calendario, no un teléfono/email del paciente.

## Workflow n8n y callback

`automation/n8n/citas-gcal.json` está **inactivo y sin credenciales**. Reutiliza
las funciones HMAC de `protocol.js.txt` y validaciones estrictas de
`gcal.js.txt`. Fuente estática del export: `export-gcal.py`, independiente del
generador anterior; para futuras ediciones regenerar solo este archivo:

```sh
python3 automation/n8n/export-gcal.py
```

En este trabajo solo se ha serializado el artefacto JSON con Python; no se ha
ejecutado código de la app, JavaScript del workflow ni el build del repositorio.

Secuencia:

1. Webhook POST `/webhook/citas-gcal`, raw body exacto, HMAC y ventana de 5 min.
   Gate explícito de n8n y origen HTTPS interno sin credenciales.
2. POST authorize existente, **sin retry**. Solo HTTP200 y `decision:"send"`
   permiten llegar a Google. Replays/skip/wait/error terminan sin proveedor.
3. Lookup HTTPS fijo a Google por calendario e ID determinista, OAuth2,
   sin redirects ni retry, timeout 15 s.
4. Nodos nativos **Google Calendar create/update/delete**, sin retry.
   Create especifica el ID determinista; update conserva el mismo ID.
   Una ausencia 404/410 o tombstone permite create para upsert o éxito
   idempotente para delete. Otros errores/lookup ambiguo ⇒ unknown, sin efecto.
   Los códigos de ausencia son los de la API de Google; un calendario
   mal configurado/no accesible debe revisarse, no tomarse como prueba de
   sincronización global.
5. Respuesta mínima normalizada. Create/update solo accepted con ID exacto,
   estado confirmado, título y horarios esperados; delete con `success:true`
   del nodo nativo. No se adivinan resultados de error/timeout.
6. Callback firmado a `/api/internal/notifications/{id}/result` existente:
   `provider:"google_calendar"`, outcome accepted/unknown,
   `externalMessageId` si accepted y `templateVersion:"calendar-v1"`.
   Solo callback tiene hasta tres intentos, mismos bytes/eventId.
7. Next guarda el ID en `notifications`, `notification_attempts` y
   `appointment_calendar_events` junto a calendario, última versión y fecha
   de borrado. Un callback de versión anterior no retrocede el mapping.
   n8n no tiene acceso SQL.

El permiso es de una ejecución; el ID determinista impide crear dos eventos
por repetir una creación accidental. Un 409 no genera otro ID: queda unknown
para revisar. No se promete exactly-once ante cortes de red.

## Conectar la cuenta de Juan — pasos manuales, NO ejecutados

1. Aplicar migración con el migrador habitual y desplegar el commit. Mantener
   los flags cerrados. No ejecutar seeds demo sobre producción.
2. Crear un calendario **privado y dedicado**, anotar su ID. No añadir pacientes
   como invitados ni compartirlo públicamente. Revisar acceso y retención
   tanto en Google como en n8n.
3. En Google Cloud de Juan, habilitar **Google Calendar API**.
   Configurar consentimiento OAuth y cliente OAuth web conforme a la
   instalación de n8n. Copiar en Google la redirect URL que muestre la
   credencial de n8n; no usar valores supuestos ni pegar secretos en el repo.
4. En n8n → Credentials → **Google Calendar OAuth2 API**, conectar la cuenta
   autorizada con permiso de lectura/escritura en ese calendario.
   Client ID/secret/tokens, si los solicita n8n, se guardan únicamente allí.
   Revisar los scopes solicitados y restricciones de publicación de Google;
   una app OAuth en modo testing puede requerir renovación de autorización.
5. Importar `citas-gcal.json` como workflow nuevo, **sin activarlo**.
   Seleccionar la misma credencial en **Lookup Google event**
   (HTTP Request → Predefined Credential Type → Google Calendar OAuth2 API)
   y en los tres nodos **Google Calendar create/update/delete**.
   No hay placeholders de credenciales que puedan bloquear la publicación.
6. Revisar compatibilidad de la versión instalada: Webhook2, Code2,
   HTTP Request4.2, IF2.2 y Google Calendar1.3. El ID personalizado de create y
   la salida `success:true` de delete se han leído en el código público n8n,
   **no verificado contra la instancia instalada**. No cambiar las expresiones
   por destinatarios ni incluir datos del paciente distintos de su nombre.
7. Configurar en el runner n8n `CITAS_INTERNAL_BASE_URL` (HTTPS solo origen),
   `CITAS_NEXT_TO_N8N_HMAC_SECRET` y `CITAS_N8N_TO_NEXT_HMAC_SECRET`, iguales
   a sus pares de Next y distintos entre direcciones. Ya son el contrato
   existente: no imprimir/copiar valores en logs o docs.
   Permitir únicamente built-in `crypto` en Code nodes según el despliegue.
   Mantener `CITAS_GCAL_MIRROR_ENABLED=false` hasta aprobación operativa.
8. Revisar `errorWorkflow` al ID real de alerts; mantener su propio gate.
   No guardar ejecuciones completas (el export ya desactiva guardado de éxito,
   error y manual). Revisar también globales, proxy, binarios y retención.
9. Configurar `N8N_GCAL_WEBHOOK_URL` en Next al **webhook de producción**,
   no `/webhook-test/`: la firma exige `/webhook/citas-gcal`.
   Guardar el ID de calendario en Ajustes. Abrir puertas y activar workflow
   solo con autorización expresa y tras revisar las colas de mensajes.
   El cron del dispatcher existente es la recuperación durable del outbox.
10. Validación real pendiente, con permiso separado y calendario aislado:
    crear, modificar/reprogramar, cancelar, repetir callback/entrada, caída
    antes/después del permiso, timeout, desactivar/reanudar y privacy review.
    **No realizada ni autorizada por esta entrega.**

## Incertidumbre y operación

- Un efecto autorizado puede completarse justo después de que la app cambie o
  se pause. La operación siguiente corrige el espejo; unknown la bloquea hasta
  revisar. Apagar gates no revoca llamadas ya en vuelo.
- Nada reintenta un efecto ambiguo automáticamente. Sweep marca unknown tras
  expirar un permiso; las operaciones posteriores de esa cita esperan.
- Historial de notificaciones añade filtro/etiqueta Calendar. Si hay unknown:
  detener la ejecución antigua y comprobar el evento determinista antes del
  reintento manual existente y su aceptación de riesgo. No usar «Retry failed
  execution» ni ejecutar nodos proveedor sueltos en n8n.
  Un snapshot ya superado se omitirá al reintentar, dejando avanzar el actual.
- Los incidentes de Calendar quedan en auditoría/historial, sin generar avisos
  WhatsApp/email por este espejo.
- Recuperar un callback perdido significa reenviar **solo ese callback** con
  mismo cuerpo/eventId y firma renovada; nunca volver a autorizar/enviar Google.
- El timeout HTTP de lookup/callback es 15 s. Los nodos Google nativos usan su
  transporte de n8n: **no se ha acreditado un deadline de efecto de 15 s**.
  El timeout del workflow no garantiza abortar un efecto remoto.
  Por eso unknown bloquea por cita y no dispara otro efecto automáticamente.
- Google OAuth, importación real, scopes, compatibilidad, latencia, cuotas,
  retries internos del cliente Google/n8n y sincronización efectiva están
  **NO PROBADOS**. La app no interpreta accepted como mensaje entregado;
  es una aceptación del evento/operación Calendar.
