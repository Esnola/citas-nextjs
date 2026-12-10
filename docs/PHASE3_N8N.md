# Fase 3 — Transporte n8n seguro, sin activar

> Extensión de código posterior, también cerrada y **NO PROBADA**: [Fase 4, plantillas y conversaciones](PHASE4_MESSAGES.md). Añade el quinto export `citas-conversations-sync.json`; no se ha importado ni activado. Esta sección conserva el contexto original de Fase 3.

## Alcance y estado real

Los cuatro JSON en `automation/n8n/` son exports para revisión/importación manual:

| Archivo | Función | Puertas de seguridad |
|---|---|---|
| `citas-dispatch.json` | Verificar Next → n8n, autorizar una vez, enviar por nodo email nativo o HTTP Wawp y registrar resultado | Inactivo en el export; Wawp preparado para aprobación puntual; SMTP cerrado hasta acreditar plazo de 15 s |
| `citas-inbound.json` | Entrada reservada para Wawp inbound + ACK | **Totalmente cerrado**: el guard siempre lanza error; no reenvía nada a Next |
| `citas-daily-digest.json` | Solicitar a Next la outbox diaria a las 08:00 Europe/Madrid | Inactivo; no calcula destinatarios ni envía directamente |
| `citas-alerts.json` | Error Trigger → incidente mínimo en Next | Inactivo; excluye su propia ejecución, Next deduplica y limita alertas |

Los exports son inactivos por defecto. La instancia de Oracle ya tiene los cuatro workflows importados; la activación de dispatch y su credencial se gestionan operativamente. No se ha enviado ningún mensaje real desde este trabajo. Las pruebas locales interpretan los Code nodes y expresiones con proveedores falsos: no sustituyen una importación en la versión real de n8n ni una prueba autorizada. Los tipos de nodo exportados son Webhook 2, Code 2, HTTP Request 4.2, IF 2.2, Email Send 2.1, Respond to Webhook 1.4, Schedule Trigger 1.2 y Error Trigger 1. La compatibilidad efectiva con la instalación queda pendiente.

`build.mjs` genera los exports originales y el de Fase 4 de forma determinista; `protocol.js.txt` es la implementación compartida incorporada literalmente en cada Code node. Editar fuente y regenerar, no modificar JSON a mano:

```sh
node automation/n8n/build.mjs
pnpm test tests/unit/n8n-contract.test.ts
```

## Contrato Next ↔ n8n

Ruta de producción del webhook dispatch: `/webhook/citas-dispatch`. **No** usar `/webhook-test/`, prefijos de proxy ni query: el path firmado debe coincidir exactamente; adaptar ambos extremos si la instalación publica otro prefijo.

Cabeceras, en ambas direcciones:

```text
X-Citas-Key-Id: primary
X-Citas-Timestamp: <epoch segundos>
X-Citas-Event-Id: <identificador estable del evento>
X-Citas-Signature: sha256=<hex minúscula>
```

Cadena canónica UTF-8, sin salto final:

```text
v1\n{timestamp}\n{eventId}\nPOST\n{path}\n{sha256(bytesBrutosDelCuerpo)}
```

Secretos distintos por dirección, mínimo 32 bytes; tolerancia ±300 segundos; comparación constante; cuerpo máximo 32 KiB. No reconstruir el cuerpo con `JSON.stringify` para verificar. El webhook solicita `rawBody`; el Code node admite binario `data`, Buffer, Buffer serializado o string bruto. Si la versión de n8n entrega exclusivamente un objeto JSON parseado, **rechaza** con `RAW_BODY_REQUIRED`: corregir captura raw antes de habilitar. Limitar también el tamaño en proxy/n8n antes de que llegue a memoria del Code node.

Payload dispatch:

```text
{
  eventId,notificationId,attemptId,attemptNo,lockToken,dedupeKey,kind,
  expiresAt,channel:"email"|"whatsapp",recipient,template,variables
}
```

`template` y `kind`: `confirmation`, `reminder`, `cancellation`, `reschedule`, `clinic_notice`, `daily_digest`, `system_alert`. Deben coincidir con `variables.eventKind`. Variables permitidas exactas:
`appointmentId?`, `patientName?`, `clinicName`, `clinicAddress`, `dateLabel?`, `timeLabel?`, `timezone`, `manageUrl?`, `eventKind`, `eventAction?`, `count?`. `eventAction` solo admite `created|cancelled|rescheduled` y es obligatorio para `clinic_notice`: genera un aviso específico de creación/cancelación/cambio, sin causa libre. `count` solo entero no negativo en digest. No se renderizan ID de cita ni nombre de paciente. No hay HTML ni texto libre de cancelación/consulta; ni `summary`, notas, seguro o teléfonos en plantillas. Fechas/horas de clínica deben llegar ya formateadas desde Next con zona explícita. El texto propio queda limitado a 1000 caracteres.

Antes del efecto, una sola petición:

```text
POST /api/internal/notifications/{notificationId}/authorize
{eventId:"{attemptId}:authorize",attemptId,attemptNo,lockToken}
```

Solo HTTP 200 y `decision:"send"` habilitan exactamente un nodo proveedor. `skip` (incluido duplicado), `wait`, error, timeout o respuesta no interpretable terminan la invocación sin enviar. No se reintenta authorize. Next conserva inbox/ledger, consume permiso atómicamente y resuelve leases; n8n no sustituye esa deduplicación con memoria de proceso.

Resultado:

```text
POST /api/internal/notifications/{notificationId}/result
{
  eventId:"{attemptId}:result",attemptId,attemptNo,lockToken,
  provider:"smtp"|"wawp",outcome:"accepted"|"unknown",
  externalMessageId?,errorCode?,templateVersion:"phase3-v1"
}
```

El protocolo del servidor admite también `rejected`/`skipped`; este adapter no inventa evidencia para emitirlos. SMTP solo declara `accepted` si la salida nativa contiene el destinatario en `accepted`, `rejected:[]` y `messageId` ASCII imprimible sin espacios de 1–256 caracteres. Un ID inválido queda `unknown`: no se trunca la identidad del proveedor. Los códigos de resultado son `wawp_unverified_response`/`smtp_ambiguous_result` (lower snake case conforme al servidor). No significa entregado/leído. Toda salida ambigua es `unknown`. No se envía `retryable:true` ni `noEffect:true`: ni HTTP 429/5xx ni errores SMTP prueban ausencia de efecto. Si se acredita en el futuro un rechazo inequívoco previo al envío, se incorporará fixture real y allowlist acordada (`rate_limited_before_send`/`service_unavailable_before_send`), nunca heurística por status.

## Configuración, credenciales y puertas pendientes

Variables de la instancia n8n (no incluir valores en exports o control de versiones):

| Variable | Finalidad |
|---|---|
| `CITAS_NEXT_TO_N8N_HMAC_SECRET` | Verificar Next → n8n |
| `CITAS_N8N_TO_NEXT_HMAC_SECRET` | Firmar callbacks hacia Next; distinto del anterior |
| `CITAS_INTERNAL_BASE_URL` | Origen HTTPS de Next sin path/query ni slash final |
| `CITAS_SMTP_FROM` | Remitente email autorizado sin nombre/cabeceras |
| `CITAS_SMTP_15S_VERIFIED` | Ausente/false por defecto; solo `true` tras acreditar plazo SMTP |

Los Code nodes requieren el built-in `crypto` permitido en el runner (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`, según versión/despliegue n8n) y acceso controlado a estas variables. No ampliar a todos los módulos. Aplicar las variables en el task runner correcto y verificar su política real; un bloqueo de acceso falla cerrado. Sin `DATABASE_URL` en n8n. Rotación por key ID futura requiere actualizar ambos extremos; este delta solo acepta `primary`.

**SMTP nativo:** seleccionar Credentials SMTP en `Email native` solo cuando se acredite su gate. El nodo queda **desactivado y sin credencial**: n8n 2.49.5 valida todas las credenciales al publicar, incluso en ramas cerradas. Para usar email en el futuro habrá que configurar SMTP, acreditar sus gates y habilitar explícitamente `Email native`; este cambio no hace nada de eso. TLS validado, sin ignorar certificados, sin CC/BCC ni adjuntos. La implementación upstream EmailSend v2 devuelve `info` de Nodemailer, pero **no expone timeout de transporte de 15 s en sus opciones**. No se inventa una opción que n8n ignoraría. Por eso el gate `SMTP_15S_GATE_CLOSED` falla antes de authorize mientras `CITAS_SMTP_15S_VERIFIED` no sea `true`. Ese indicador es una acreditación operativa, no implementa un timeout por sí solo. Antes de abrirlo hay que verificar en la versión instalada un transporte/relay controlado con deadline completo de 15 s (incluyendo conexión, TLS y respuesta perdida), o adaptar el nodo nativo manteniendo el contrato y las pruebas. Un timeout global de ejecución no cancela de forma fiable el efecto remoto. No declarar SMTP listo hasta esa evidencia.

**Wawp:** endpoint fijo `POST https://api.wawp.net/v2/send/text`, timeout HTTP 15000 ms, sin redirects, sin retry. Usa Credentials n8n de tipo **Custom Auth** (`httpCustomAuth`) para inyectar en **body** `instance_id` y `access_token`; nunca variables Wawp, query ni Bearer supuesto. Seleccionar la credencial reemplazando `CONFIGURE_WAWP_CREDENTIAL`. El contenido de la credencial se configura únicamente en UI/Credentials:

```text
body: { instance_id: <valor guardado en Credentials>, access_token: <valor guardado en Credentials> }
```

El export no contiene esos valores. El nodo usa `contentType:json`, `specifyBody:json` y `jsonBody`: n8n 2.49.5 interpreta primero el JSON como objeto y después fusiona `Custom Auth.body`. Inspeccionado en el código instalado de `HttpRequestV3` sin leer secretos. **No usar raw/string**: el spread de n8n convertiría el string en claves de caracteres. El endpoint documenta `instance_id` y `access_token` en body. La estructura real de la credencial y la aceptación real del proveedor siguen sin comprobarse: no se han leído valores ni se ha enviado nada.

Body no secreto: `chatId = E.164 sin "+" + "@c.us"`, `message`, `respect_opt_out:true`. `message_type:"transactional"` para `confirmation`, `cancellation`, `reschedule`; `"notification"` para `reminder`, `clinic_notice`, `daily_digest`, `system_alert`. Nunca usar OTP para esquivar bajas.

**Wawp preparado, no enviado:** se retira `WAWP_PRODUCTION_GATE_CLOSED` por petición expresa de Juan, manteniendo el permiso atómico Next → n8n → Next, HMAC, destinatario E.164, variables cerradas, plazo HTTP de 15 s, sin redirects ni retry. Los gates `SMTP_15S_GATE_CLOSED` y `SMTP_FROM_REQUIRED` solo se evalúan para `channel:email`; no se abre SMTP.

El parser se basa en [la documentación v2/send/text](https://api.wawp.net/en/docs/v2/send/text), consultada el 2026-12-09: la respuesta 200 muestra un objeto Message con `id:{fromMe,remote,id,_serialized}` y `to`. Se exige HTTP 200 sin error, `fromMe:true`, `remote` y `to` iguales al JID autorizado y `_serialized === "true_"+JID+"_"+id`, con ID ASCII imprimible de 1–256 caracteres. Solo entonces se registra `accepted` y el ID completo, **nunca delivered/read**. No se adivinan esquemas `message_id`, `success` o Baileys no acreditados. El ejemplo público contiene campos de imagen incluso en send/text: no es fixture real de esta cuenta. Si el motor devuelve otro esquema, queda `unknown`, sin retry. No se infiere rechazo sin efecto ni reintento por HTTP 4xx/5xx, timeout, ACK o falta de ACK.

`NOTIFICATIONS_ENABLED=false` y `TEST_PHONE_ALLOWLIST=` (vacía) conservan el cierre total: `wakeDispatcher` no programa envío, `dispatch` falla antes de reclamar y `authorize` rechaza con `TRANSPORT_DISABLED`. Con una lista no vacía se permite exclusivamente WhatsApp a esos E.164 exactos; se filtra antes de reclamar y se vuelve a validar en `authorize` (ver [excepción de pruebas](PHASE4D_TEST_ALLOWLIST.md)). El nodo proveedor solo sigue a authorize 200 con `decision:"send"`. Por eso se puede activar **solo dispatch** sin enviar mientras el flag siga falso, la lista vacía y no haya permisos en vuelo. Antes de cualquier prueba real hace falta aprobación de destino/texto, una única fila elegible y procedimiento de apagado. Digest, alerts e inbound permanecen inactivos; inbound conserva además su guard incondicional.

No se han ejecutado tests, lint, typecheck ni auditorías por orden de Juan. No hay fixture real autorizado ni evidencia de entrega. La primera llamada autorizada comprobará credencial y esquema del motor; un resultado ambiguo exige resolución manual y nunca reejecución automática.

**Inbound/ACK:** el export está deliberadamente incompleto para producción y completamente cerrado. Wawp no firma HMAC de origen; una firma n8n → Next no acredita origen Wawp. No abrirlo solo añadiendo un header configurable o confiando en `X-Forwarded-For`. Antes de sustituir el guard se necesitan protección de origen real (secreto de ruta fuera de logs y allowlist solo con IPs acreditadas y proxy que no permita bypass, u otro mecanismo probado), fixtures y normalización mínima. Next recibirá después `/api/internal/whatsapp/events` o `/api/internal/whatsapp/inbound` firmados; **este export no llama esos endpoints aún**. Preservar ID de evento separado de ID de mensaje, mapear ACK 1/2/3 sin regresiones y no inferir cita por número/hora. Sin origen acreditado no aplicar BAJA/ALTA/CONFIRMO ni ACK; CANCELAR nunca cancela ciegamente.

## Importación y configuración

1. Revisar JSON y ejecutar pruebas locales. Confirmar versión instalada, body raw, crypto y expresiones de nodos.
2. Importar primero `citas-alerts.json`; anotar ID efectivo. Importar los otros tres, dejándolos inactivos.
3. Cada export tiene `settings.errorWorkflow:"citas-phase3-alerts"`. n8n puede reasignar IDs al importar: actualizar manualmente esa referencia **en los cuatro** al ID real. El workflow alerts también mantiene la referencia por requisito; su Code node corta si el origen es él mismo. Si su ID cambia, actualizar igualmente la comparación de ID en `Prepare minimal incident`, regenerar o revisar el nodo antes de activar.
4. Credenciales y HTTPS internos, variables separadas por dirección, acceso restringido, backups cifrados y retención limitada. No habilitar guardar ejecuciones completas: exports usan `saveDataSuccessExecution:none`, `saveDataErrorExecution:none`, `saveManualExecutions:false`. Revisar también configuración global n8n, proxy, tracing, retención y snapshots de UI para no filtrar tokens, enlaces, destinatarios o cuerpos.
5. Mantener `NOTIFICATIONS_ENABLED=false` y `TEST_PHONE_ALLOWLIST=` vacía en Next para cierre total; solo dispatch puede activarse en preparación mientras el permiso de Next esté cerrado y no haya envíos en vuelo. Se requiere autorización separada antes de cualquier envío real.
6. Ejecutar en instancia aislada con HTTP/SMTP de prueba sin salida externa: raw/HMAC, send una vez, replay skip, callback perdido, timeout y caída antes/después del permiso. Probar renovación de firma después de cinco minutos.

Digest firma `{eventId:"digest:YYYY-MM-DD",clinicLocalDate}` y llama solo `/api/internal/digest`; Next decide contactos y dedupe. Alerts firma exclusivamente `{eventId:"n8n-workflow-error:{executionId}",incidentCode:"workflow_failed"}` hacia `/api/internal/system-alerts`. Sin stack, error bruto ni URL de ejecución. Next limita/deduplica las alertas; monitorización independiente del host es obligatoria si Next/n8n fallan.

## Recuperación sin duplicar efecto

- Proveedores y authorize: `retryOnFail:false`; no reejecutar workflow completo ni desde nodo proveedor, ni usar «Retry failed execution» para envíos ambiguos.
- Solo HTTP callback (`result`, digest, incidente) usa tres intentos separados 1000 ms. Se reutilizan cuerpo/event ID/firma, válidos dentro de la ventana. Las llamadas HTTP tienen timeout15 s y redirects deshabilitados.
- Si falla result tras un efecto, conservar **solo** el resultado normalizado mínimo y su `eventId`, `attemptId`, `attemptNo`, `lockToken`, proveedor y evidencia no sensible en un almacén operativo restringido/cifrado. Los exports no guardan automáticamente esta evidencia: si se pierde, Next resolverá el permiso vencido como UNKNOWN, no reenvío.
- Para repetir un callback más tarde, usar exactamente el mismo string JSON (`raw`) guardado y el mismo event ID, recalculando `p.sign(raw,eventId,path,secret,Date.now())`. `protocol.js.txt` incluye `sign/request`; las pruebas demuestran firma nueva y bytes/evento estables. Nunca volver a ejecutar authorize/proveedor para recuperar el callback.
- Next aplica dedupe persistente, conflicto mismo ID/cuerpo distinto, callback obsoleto y resultado contradictorio. La ausencia de ACK o lease vencido no habilita reenvío. UNKNOWN requiere resolución explícita con advertencia de duplicado.
- La cancelación posterior a authorize no puede evitar siempre un efecto externo: documentar `accepted_after_cancellation`; no ocultar la carrera ni volver a enviar.

## Evidencia y límites

Las pruebas cubren HMAC byte exacto, mutación/secret equivocado/path/timestamp/key ID, límite de cuerpo, renovación de firma, IDs obligatorios, variables/plantillas, clasificación conservadora, estructura de cuatro exports, Credentials sin valores, gates, no retries de efectos, y ejecución local de Code/IF con authorize/send/skip/wait/timeout falsos.

No prueban la instalación real de n8n, el proxy, su almacenamiento binario, Credential Custom Auth, SMTP relay, proveedor Wawp, ni entrega externa. Fuentes normativas: Fase 0 `architecture.md` §§5–6 y `upstream-verification.md`. Referencia adicional inspeccionada, no versión runtime fijada: [n8n EmailSend v2 send.operation.ts](https://github.com/n8n-io/n8n/blob/master/packages/nodes-base/nodes/EmailSend/v2/send.operation.ts) (2026-12-08).
