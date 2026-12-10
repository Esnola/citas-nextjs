# Fase 5 — WhatsApp directo con Wawp — NO PROBADO

Base: `main a18780b75927d8ff97e05ca992a9bbe7cef00b10`. Sin despliegue,
migración aplicada, envío real, tests, lint, tipos, build ni E2E por orden de Juan.

## Arquitectura

- Next.js envía WhatsApp directamente a `https://api.wawp.net/v2/send/text`
  o `/v2/send/list`, según el snapshot del catálogo `message_templates`.
- La lista es nativa: botón **Responder**, sección con **Confirmar cita** y
  **Cambiar cita**. No son dos botones rápidos bajo el texto.
- Se conservan outbox, dedupe, locks, permiso de un solo uso, presupuesto,
  consentimiento, invalidación por cambios de cita y límites por destinatario.
  `NOTIFICATIONS_ENABLED=false` solo permite WhatsApp a coincidencias exactas
  en `TEST_PHONE_ALLOWLIST`; no habilita email.
- Email sigue con el dispatch n8n existente. Next nunca manda un WhatsApp al
  webhook de dispatch n8n. Sus endpoints authorize/result rechazan WhatsApp
  aunque quede publicado un workflow antiguo.
- El export `citas-dispatch.json` y `build.mjs` incorporan
  `CITAS_WHATSAPP_DISPATCH_ENABLED`: ausente o distinto de `true` bloquea antes
  de autorizar. Mantener **false**. El servidor Next lo rechaza igualmente.
  No se ha modificado el SMTP ni sus credenciales/gates.
- El sync WhatsApp antiguo por n8n queda retirado/cerrado (incluido su botón).
  Su configuración permanece por compatibilidad, no activa ninguna llamada.
  El puente inbound antiguo responde 410. n8n no sustituye al webhook directo.

## Secretos, solo servidor

Configurar de forma privada en el entorno del servidor:

| Variable | Uso |
| --- | --- |
| `WAWP_INSTANCE_ID` | Instancia Wawp |
| `WAWP_ACCESS_TOKEN` | Credencial Wawp, solo en cuerpo de llamada servidor→Wawp |
| `WAWP_WEBHOOK_SECRET` | Secreto aleatorio largo, mínimo **48 caracteres** |

No usar `NEXT_PUBLIC_`, guardar valores en Git, pegarlos en informes ni
registrar cuerpos de proveedor/webhook. Se usa un host Wawp fijo sin redirecciones.
Faltar cualquiera cierra el envío con `WAWP_NOT_CONFIGURED`: el intento
pre-efecto queda fallido, con `wawp_not_configured` visible en historial, sin
llamar al proveedor. Tras corregir el entorno, usar el reintento administrativo.
El webhook también cierra con 503 si no está configurado.

El modo allowlist-only no necesita URL/secretos n8n. Sí conserva
`RECIPIENT_HASH_SECRET` y `CRON_SECRET`. Habilitar notificaciones globales
mantiene los requisitos n8n para email.

## Registro del webhook en Wawp — lo hace Juan

**Este cambio no registra el webhook automáticamente.** Después de desplegar
y migrar, entrar en la configuración de webhooks de la instancia Wawp y registrar:

```text
POST https://citas.xade.es/api/webhooks/wawp?secret=…
```

Sustituir `…` por el valor privado de `WAWP_WEBHOOK_SECRET`, codificado para URL.
Seleccionar eventos `message` y `message.ack`; `message.any` también se admite,
pero no es necesario suscribir ambos tipos de mensaje. Guardar y activar el
webhook para la instancia de `WAWP_INSTANCE_ID`.

Si Wawp permite cabeceras personalizadas, preferir URL sin query y cabecera
`X-Wawp-Webhook-Secret: <valor privado>` para reducir exposición en access logs.
Si se usa query, configurar proxy/proveedor/observabilidad para **no registrar
el parámetro secret**, ocultar la URL en capturas y restringir acceso al panel
Wawp. No se ha tocado el proxy ni el servidor. Wawp no firma: este secreto
compartido sobre HTTPS autentica el acceso; no es HMAC ni prueba criptográfica
de autoría del proveedor. Rotarlo requiere actualizar ambos extremos.

Activar `WHATSAPP_INBOUND_ENABLED=true` para procesar mensaje/ACK. Los envíos
y respuestas automáticas siguen sujetos a sus gates independientes
(`MESSAGE_TEMPLATES_ENABLED`, `CONVERSATION_REPLIES_ENABLED`, canal y consentimiento).
No cambiar `NOTIFICATIONS_ENABLED=false` ni la allowlist de pruebas al registrar.

## Recepción y enlace

- Se autentica antes de leer JSON, con comparación constante, límite de 32 KiB
  y cuota autenticada. No usa cookies/login de paciente. POST únicamente.
- Contrato admitido: evento `message`/`message.any`/`message.ack`, datos de mensaje
  en `payload` o `data`, identidad WEBJS serializada coherente con chat y dirección.
  Una instancia explícita discordante, selección contradictoria o sobre desconocido
  se rechaza; no se adivina. El contrato real de esta instalación queda sin probar.
- Se reutiliza `importConversations`: dedupe por identidad externa + inbox,
  guarda conversaciones sin medios ni payload bruto,
  y usa la selección exacta contra el snapshot persistente. El texto visible
  «Confirmar» por sí solo no ejecuta ninguna acción.
- No se incorporan campos clínicos ni se envían datos clínicos. Se conserva el
  control de contenido administrativo del catálogo/respuestas; como antes,
  no garantiza impedir que un paciente escriba información clínica por su cuenta.
- Confirmar marca asistencia. Cambiar marca **pendiente de reprogramar**;
  no cambia fecha, no cancela ni crea una nueva reserva. Mantiene ventanas,
  propiedad de cita, identidad inequívoca y consentimiento vigentes.
- ACK `-1..4`: error, pendiente, entregado (`>=2`), leído (`>=3`); no confirma
  asistencia. Los recibos se guardan por identidad exacta y progresan sin
  retroceder. Si llegan antes del resultado de envío, se enlazan al persistirlo.
  No se enlaza nunca por teléfono/hora/texto aproximados.
- Aceptación significa encolado en proveedor, **no** entrega. Respuesta
  desconocida, timeout o error HTTP deja `unknown` terminal sin reenvío automático
  ni fallback lista→texto. Se conserva la política de reintentos existentes:
  solo rechazo acreditado sin efecto puede reintentarse; un código HTTP no basta.

## Catálogo y migración 012

Aplicar `012_wawp_direct.sql` mediante el mecanismo existente y rol migrador.
No editar 001–011. Añade almacenamiento de ACK y configura listas en plantillas
WhatsApp asignadas a Crear/Modificar que aún están sin opciones/interacción.
Conserva cuerpo, título, configuración de lista y personalizaciones con opciones.
El catálogo ya permite editar modo lista/texto, etiquetas, descripciones,
acciones y respuestas administrativas.

Cancelar sigue configurable, pero no se preconfiguran Confirmar/Cambiar para una
cita cancelada: no son acciones válidas. Si una plantilla se comparte con Cancelar,
no se siembra como lista. Los avisos ya encolados conservan su snapshot: esta
migración solo cambia futuros avisos, nunca reenvía el WhatsApp anterior.

## Límites de entrega

**NO PROBADO.** Solo lectura y edición estática. Sin ejecución de generador n8n,
sin importar workflows, sin consultar BD/credenciales ni modificar flags reales.
No hay capturas Before/After porque no se ha arrancado ni ejercitado la app.
La respuesta real de `/send/list`, los sobres webhook/ACK de esta instancia,
la migración y la experiencia en WhatsApp necesitan comprobación autorizada.
No declarar este cambio desplegado, registrado en Wawp ni verificado.

Lectura de referencia realizada en el Mac, sin modificaciones ni `.env`:
`app/Http/Controllers/Webhooks/WawpWebhookController.php` (1–330) y
`app/Services/WhatsApp/WhatsAppSender.php` (198–350). Confirman `event` + `payload`,
`id` / `id._serialized`, ACK 1/2/3 y POST `/v2/send/list`. No se copian sus
heurísticas inseguras por teléfono/sufijo ni su registro de payloads/credenciales.
