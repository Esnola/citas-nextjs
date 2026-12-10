# Fase 4 — Plantillas y conversaciones (NO PROBADO)

> Histórico de la fase 4. La [fase 4b](PHASE4B_TEMPLATES_WAWP.md) sustituye las secciones de seis plantillas fijas, opciones solo numéricas y falta de contrato de lista: añade catálogo/asignaciones, lista nativa acreditada por el código de citaswawp y resolución por `selectedRowId`. Los gates siguen cerrados.

**Código para revisión, no activado ni desplegado.** No se ha llamado a una API de cuenta Wawp, enviado mensajes, configurado webhooks, importado workflows ni aplicado la migración. No se han ejecutado tests, lint, tipos, build de Next, auditorías o E2E, por orden expresa. Solo se ha ejecutado el generador local de exports `node automation/n8n/build.mjs`, que escribe JSON y no conecta a n8n ni a proveedores.

## Qué existía y qué cambia

Base leída: `main` en `d11fc6f43b9a18b579b012ac5de7c04c5426c257`, 10/12/2026. Los eventos `confirmation`, `reschedule` y `cancellation` ya se encolaban en `notifications`, por los canales aprobados de cada paciente. El texto estaba fijado en `protocol.js.txt` y no era editable. Ya existían outbox, permisos de envío de un uso, HMAC, inbox persistente y clasificación conservadora `accepted/unknown`. Los endpoints inbound/ACK y el workflow inbound estaban cerrados.

Ahora se añaden seis plantillas editables y versionadas en BD, su editor/preview y una bandeja de conversaciones WhatsApp. No se sustituyen los recordatorios: los offsets configurados (por defecto 7 días, 24 h y 2 h) siguen en su circuito; `canonicalOffsets` y la restricción SQL siguen imponiendo 120 minutos. Las puertas de plantillas se filtran antes del LIMIT de reclamación para no dejar recordatorios detrás de filas bloqueadas.

## Plantillas

- `/admin/plantillas`: crear/modificar/cancelar × WhatsApp/email. Solo admin, guardas de servidor y API, origen same-origin, cuota y respuestas no-store.
- `message_templates`: exactamente las seis combinaciones, `subject`, `body`, `buttons`, versión y autor/fecha. Actualización optimista: otra versión devuelve 412, sin pisar el borrador.
- Variables exactas: `{{patientName}}`, `{{clinicName}}`, `{{clinicAddress}}`, `{{dateLabel}}`, `{{timeLabel}}`, `{{manageUrl}}`. No se admite `reason`, notas, seguro, diagnóstico, teléfono ni campos arbitrarios.
- Menos de 1.000 caracteres en el mensaje renderizado, incluidas opciones; asunto hasta 120, sin saltos de línea. Se rechazan HTML, controles, variables desconocidas, URLs no HTTPS, credenciales embebidas y más de un enlace/CTA de navegación.
- El bloqueo de vocabulario clínico es preventivo, **no un clasificador semántico ni garantía de ausencia de información clínica redactada por un administrador**. Las plantillas y respuestas deben contener exclusivamente comunicaciones administrativas. No se insertan campos clínicos de la cita. El operador es responsable de la redacción.
- Confirmación y cancelación tienen el cuerpo del Anexo A, tanto en WhatsApp como en email. El Anexo A **no contiene plantilla de modificación ni asuntos de email**: se asume una adaptación administrativa («hemos modificado tu cita…») y asuntos «Cita confirmada/modificada/cancelada». Opciones vacías por defecto para no añadir al Anexo acciones no solicitadas.
- La outbox conserva una instantánea de texto/opciones/versión en la misma transacción del evento de cita; editar una plantilla afecta a nuevas notificaciones, no reescribe el pasado ni intentos inciertos.
- Si los valores expandidos son inválidos o demasiado largos, el aviso queda fallido con `template_render_invalid`; no impide la reserva ni provoca envío alternativo. Un `AUTH_URL` HTTP de desarrollo no se convierte ficticiamente en HTTPS: los avisos con enlace inválido fallan cerrados.

## Interacción Wawp: capacidad documentada y alternativa elegida

Fuentes públicas consultadas el 10/12/2026:

- [Texto](https://api.wawp.net/en/docs/v2/send/text): `POST /v2/send/text`; se conserva `respect_opt_out:true`, sin retries del efecto.
- [Lista interactiva](https://api.wawp.net/en/docs/v2/send/list): **sí existe interacción nativa**, con botón que abre lista, hasta **10 filas** y botón de **20 caracteres**. No se ha encontrado contrato público de quick-reply buttons independientes. La documentación menciona `list_response`/`rowId` pero no acredita su JSON de recepción ni su suscripción.
- Por esa falta de contrato entrante, esta fase usa texto «Responde con un número», con **hasta 3 opciones como convención de la app, no como límite nativo de Wawp**. Cada etiqueta admite 40 caracteres, cada respuesta asociada 300, sin enlaces en opciones/respuestas. No se envía un campo `buttons` inventado a Wawp.
- La selección solo encola la respuesta administrativa configurada. Nunca cancela/reprograma/confirma una cita ni deduce la cita por teléfono u hora. Solo acepta `1`, `2` o `3` ante una única pregunta aceptada en las últimas 24 h, sin salida posterior, y una vez por pregunta. Un evento histórico o ambiguo no dispara respuesta. No se aplica ALTA/BAJA ni ACK automáticamente en esta fase.

## Conversaciones y seguridad

Migración nueva e inmutable `010_message_templates_conversations.sql`; `001`–`009` intactas. Solo el migrador realiza DDL. `citas_app` recibe SELECT/INSERT/UPDATE en las nuevas tablas de historial/cola y DELETE limitado a mensajes para reconciliar por ID exacto dos registros del mismo envío; nunca CREATE, ownership ni privilegios generales.

Tablas: `conversations`, `conversation_messages`, `conversation_sync_requests`. Se deduplica por evento firmado+hash y por ID externo de mensaje; un mismo ID con otro cuerpo/conversación/dirección produce conflicto. La normalización entrante distingue `fromMe`; solo admite chats individuales `@c.us` y no inventa equivalencias para `@lid`, grupos o broadcasts. Los adjuntos se representan mediante un aviso, sin descargarlos.

`/admin/conversaciones` permite listado/búsqueda local, carga paginada de conversaciones y mensajes anteriores, hilo en hora de la clínica y borrador de respuesta. El contenido se presenta como texto escapado. Solo admin puede leerlo; la lectura de cada hilo queda auditada sin copiar contenido. No hay polling ni sincronización al abrir la pantalla, ni datos personales en localStorage.

Las respuestas se encolan como `conversation_reply` en **la outbox existente**; n8n continúa siendo el único que llama al proveedor y Next el único que escribe en PostgreSQL. Se exige cuenta activa verificada asociada de forma inequívoca al teléfono, preferencia WhatsApp vigente, teléfono actual coincidente y mensaje entrante dentro de las últimas 24 h. Se vuelve a comprobar al autorizar el efecto. No equivale a una garantía de cumplimiento contractual/legal de WhatsApp: requiere aprobación expresa de Juan.

La aceptación del proveedor no se presenta como entrega/lectura. El ACK sigue cerrado; no se cambian sus rutas ni se infieren estados a partir de respuestas HTTP.

## Entrada y sincronización

- [Webhooks](https://api.wawp.net/en/docs/v2/webhooks-overview), [registro](https://api.wawp.net/en/docs/v2/webhook/set), [message](https://api.wawp.net/en/docs/message), [message.any](https://api.wawp.net/en/docs/message.any).
- Wawp publica versiones contradictorias de la seguridad: overview dice que no firma HMAC; set/update hablan de `hmac` pero describen un secreto estático en `X-Wawp-Signature`, sin fórmula verificable. **No se inventa una firma Wawp.**
- El guard incondicional `Origin guard CLOSED` permanece en el export inbound. Detrás se deja el normalizador de la forma WEBJS documentada y el callback HMAC n8n→Next. El HMAC interno acredita n8n, no el origen Wawp. Abrir entrada exige resolver protección de origen, sesión/motor reales, contrato de selección y fixtures con autorización separada.
- `POST /api/internal/whatsapp/inbound`: HMAC actual, bytes originales, antirreplay, tamaño y gate de entrada antes de cualquier escritura. El `source` tiene que ser `webhook`.
- [Chats](https://api.wawp.net/en/docs/v2/chats), [mensajes](https://api.wawp.net/en/docs/v2/chats/messages), [resumen](https://api.wawp.net/en/docs/v2/chats/overview), [detalle](https://api.wawp.net/en/docs/v2/messages/get). Se implementan las peticiones GET documentadas de chats/mensajes con `limit/offset`, sin media.
- **Límite documental:** los ejemplos públicos de respuesta de listados son genéricos (`{success:true,message:...}`), sin esquema de arrays. No se afirma que el adaptador esté validado con la cuenta. Los paths `CITAS_WAWP_CHATS_ARRAY_PATH` y `CITAS_WAWP_MESSAGES_ARRAY_PATH` se deben fijar tras aprobar fixtures (`$` para array raíz, o ruta de campos explícita). Envoltorio desconocido falla, no se interpreta como lista vacía.
- El export nuevo `citas-conversations-sync.json` está inactivo y gated. Consume solicitudes duraderas de la app y reconcilia **una página de hasta 20 chats y 20 mensajes por chat**; no promete histórico completo ni orden reciente no acreditado. La API admite `chatOffset`/`messageOffset` para páginas posteriores; el botón UI solicita la primera página. No borra registros si el proveedor devuelve vacío. El transporte de callbacks divide por bytes y rechaza un mensaje individual que exceda 13 KB de JSON normalizado; no trunca texto silenciosamente.
- La app encola `POST /api/admin/conversations/sync`, con UUID idempotente. `POST /api/cron/conversations-sync` (secreto interno) reclama una solicitud pendiente y firma la llamada al webhook de n8n. **No se ha instalado ninguna rutina ni activado ese endpoint.** n8n devuelve recepción rápida, lee Wawp y firma `/api/internal/conversations/sync`; solo Next persiste. Los históricos nunca disparan respuestas automáticas ni cambios de consentimiento.
- Los GET Wawp documentan token en query. La credencial de lectura n8n es independiente, con query auth; no se inventa GET body ni POST para mensajes. Requiere acreditar redacción de URLs/logs antes de abrir. La credencial existente de envío sigue inyectando token en JSON body. **Ningún token Wawp entra en la app, BD o repo.**
- Un timeout/resultado desconocido queda para revisión; una solicitud sin completar pasa a `unknown` tras 15 min al siguiente dispatch. No hay reintento automático de solicitudes inciertas. La paginación por offset sobre datos cambiantes no garantiza snapshot consistente. El historial recuperable depende del proveedor.

## Puertas: todas cerradas por defecto

App:

```dotenv
NOTIFICATIONS_ENABLED=false
TEST_PHONE_ALLOWLIST=
MESSAGE_TEMPLATES_ENABLED=false
CONVERSATION_REPLIES_ENABLED=false
WHATSAPP_INBOUND_ENABLED=false
WHATSAPP_SYNC_ENABLED=false
N8N_CONVERSATIONS_SYNC_WEBHOOK_URL=
```

La excepción [TEST_PHONE_ALLOWLIST](PHASE4D_TEST_ALLOWLIST.md) solo abre el transporte WhatsApp hacia números exactos con el flag global falso. **No abre** `MESSAGE_TEMPLATES_ENABLED`, las respuestas ni sus gates de n8n.

n8n, ausentes/false:

```dotenv
CITAS_MESSAGE_TEMPLATES_ENABLED=false
CITAS_CONVERSATION_REPLIES_ENABLED=false
CITAS_CONVERSATIONS_SYNC_ENABLED=false
CITAS_WAWP_SYNC_SCHEMA_VERIFIED=false
CITAS_WAWP_READ_QUERY_REDACTION_VERIFIED=false
```

También faltan los paths de arrays acreditados y la sesión esperada `CITAS_WAWP_EXPECTED_SESSION`. El gate SMTP anterior y el guard de origen incondicional permanecen. Todos los exports se generan `active:false`, sin guardar ejecuciones completas ni manuales. Nada de lo anterior se ha aplicado al servidor o a n8n.

## Decisiones de Juan antes de habilitar

1. Aprobar los textos definitivos, la adaptación de modificación y las opciones/respuestas; elegir mantener menú numérico o acreditar selección de listas nativas.
2. Confirmar consentimiento/base legal, vinculación de teléfonos compartidos y uso de respuestas libres solo dentro de la ventana de 24 h, conforme al servicio/contrato real de Wawp y WhatsApp.
3. Fijar retención, purga, acceso y tratamiento de mensajes con datos personales o clínicos que un paciente pudiera escribir espontáneamente. **No se ha supuesto una retención legal ni activado borrado automático.**
4. Autorizar por separado fixtures/pruebas y apertura de inbound; acreditar origen Wawp real. ALTA/BAJA/ACK y acciones sobre citas no se abren implícitamente.
5. Aprobar acceso histórico por GET con secretos confinados a n8n y redacción de logs; acreditar arrays, variante de IDs/motor, sesión, paginado y cobertura antes de anunciar sincronización operativa.
6. Autorizar migración/despliegue/importación y, después, cada apertura de gate y cualquier envío real. Esta PR **no autoriza ninguno**.

## Evidencia y límites

Fuente y exports disponibles para revisión. **NO PROBADO**: no comprobación de compilación, SQL aplicado, integración, accesibilidad/interacción, navegación autenticada ni entrega. Before/After visual **no capturado**, porque arrancar la app/navegador para probar la UI contradiría la orden vigente. No se presenta un mock como captura ni se atribuye una sincronización real a documentación pública.
