# Fase 0: versiones verificadas; Wawp no acredita envío idempotente

Next.js estable es 16.5.1; Auth.js v5 sigue en beta; Wawp no documenta una garantía que impida duplicados tras timeout.

Se puede avanzar con el diseño, aislando el transporte y conservando los resultados ambiguos sin reenvío automático.

- [x] Fuentes primarias de versiones, PostgreSQL adapter y Nodemailer consultadas.
- [x] Contrato público de Wawp contrastado, sin ejecutar envíos.
- [ ] Pendiente: acreditar idempotencia del proveedor antes de garantizar at-least-once sin duplicados.

## Decisiones de Fase 0

| Componente | Evidencia actual | Consecuencia |
|---|---|---|
| Next.js | `latest = 16.5.1` | Fijar versión exacta estable; no canary, preview, rc ni beta |
| Auth.js para Next.js | `next-auth@5.0.0-beta.32` | v5 es prerelease; documentar riesgo y fijar versión |
| Adaptador PostgreSQL | `@auth/pg-adapter@1.11.3` | Adaptador oficial, `pg` sin ORM |
| Wawp | Sin clave de idempotencia publicada en el envío consultado | No reintentar automáticamente un resultado ambiguo |

La restricción «no betas» se aplica a Next.js según la aclaración del coordinador; no bloquea la selección explícita de Auth.js v5. Si se extendiese a todas las dependencias, sí sería incompatible hoy.

```mermaid
flowchart LR
  A[Outbox única] --> B[Intento Wawp]
  B --> C[Respuesta e ID persistidos]
  B --> D[Timeout o caída]
  C --> E[ACK actualiza estado]
  D --> F[UNKNOWN: no reenviar]
```

## Pruebas y contratos

**Fecha de consulta: 2026-12-08, 20:12–20:14 UTC.** Las URLs de documentación y registro indicadas se recuperaron directamente con HTTP 200; las búsquedas web sirvieron para descubrir y contrastar fuentes. No se usaron credenciales, ni se llamaron endpoints operativos de Wawp. No se instaló ni probó producto.

### 1. Next.js estable

- [Registro npm: dist-tags de next](https://registry.npmjs.org/-/package/next/dist-tags): `latest: "16.5.1"`, frente a `canary: "16.6.0-canary.9"`, `beta: "16.0.0-beta.0"` y `rc: "16.5.0-rc.6"`.
- [Metadata de next 16.5.1](https://registry.npmjs.org/next/16.5.1): `version: "16.5.1"`, `engines.node: ">=20.9.0"`.
- [Web oficial](https://nextjs.org/) y [anuncio Next.js 16.5 del 2 de diciembre](https://nextjs.org/blog/next-16-5): corroboran la línea estable. La existencia de funciones experimentales dentro de una versión estable no obliga a utilizarlas.

**Decisión recomendada:** fijar `next` a `16.5.1` en manifiesto y lockfile; comprobar de nuevo avisos de seguridad antes de instalar/desplegar. Esto verifica upstream, no la versión instalada en ningún equipo.

### 2. Auth.js v5, pg y Nodemailer

- [Registro npm: next-auth dist-tags](https://registry.npmjs.org/-/package/next-auth/dist-tags): `latest: "4.24.15"`, `beta: "5.0.0-beta.32"`. No hay un v5 estable seleccionado por `latest`.
- [Guía oficial de migración a v5](https://authjs.dev/getting-started/migrating-to-v5): todavía prescribe `npm install next-auth@beta`. La marca Auth.js no cambia el nombre del paquete Next.js: es `next-auth`.
- [Metadata exacta v5 beta.32](https://registry.npmjs.org/next-auth/5.0.0-beta.32): dependencia `@auth/core: "0.41.3"`; peers incluyen Next.js `^14.0.0-0 || ^15.0.0 || ^16.0.0`, React `^18.2.0 || ^19.0.0` y Nodemailer `^7.0.7 || ^8.0.5`. Es compatibilidad declarada, no prueba de integración.
- [Registro del adaptador](https://registry.npmjs.org/-/package/@auth%2fpg-adapter/dist-tags): `latest: "1.11.3"`. Su [metadata exacta](https://registry.npmjs.org/@auth%2fpg-adapter/1.11.3) declara peer `pg: "^8"` y la misma dependencia `@auth/core: "0.41.3"`.
- [Configuración oficial PostgreSQL](https://authjs.dev/getting-started/adapters/pg) y [referencia del adaptador](https://authjs.dev/reference/pg-adapter): `PostgresAdapter(pool)`, con `Pool` importado de `pg`. Publica SQL para `users`, `accounts`, `sessions`, `verification_token`. No requiere ORM.
- [Proveedor oficial Nodemailer](https://authjs.dev/getting-started/providers/nodemailer): importación `next-auth/providers/nodemailer`; hay que instalar `nodemailer` por separado y configurar SMTP. Los magic links requieren base de datos incluso usando sesiones JWT. El token dura 24 horas por defecto: no confundir este valor con una decisión de seguridad para la clínica.

**Decisión recomendada:** fijar `next-auth@5.0.0-beta.32` y `@auth/pg-adapter@1.11.3`, registrar explícitamente el riesgo prerelease y aislar la configuración de autenticación. Elegir versiones estables de `pg` y Nodemailer dentro de los rangos declarados al preparar el lockfile. La compatibilidad efectiva con PostgreSQL 15+, concurrencia, sesiones y consumo único de tokens queda por probar.

### 3. Wawp: envío real publicado

[Índice solicitado](https://api.wawp.net/en/docs) · [Send Text Message](https://api.wawp.net/en/docs/v2/send/text).

| Aspecto | Contrato documentado |
|---|---|
| Endpoint | `https://api.wawp.net/v2/send/text` |
| Métodos publicados | `POST`, `GET`; preferir POST para un efecto lateral |
| Obligatorios | `instance_id`, `access_token`, `chatId`, `message` |
| Destinatario | JID; individuos `@c.us`, grupos `@g.us`, canales `@newsletter` |
| Opcionales | `session_name` como alternativa de instancia; `reply_to`, `message_type`, `respect_opt_out` |
| `message_type` | `notification`, `otp`, `auth`, `transactional`, `marketing`, `alert`; default `notification` |
| `respect_opt_out` | Booleano; default `true` para notificaciones |
| Límite de texto publicado | 4.096 caracteres |

**Autenticación:** la tabla exige `access_token` e `instance_id`. Los ejemplos oficiales ponen esas credenciales en query y el contenido en JSON. La tabla indica soporte en query o JSON body; no se verificó en ejecución que ambos modos funcionen. No asumir `Authorization: Bearer` por la mera existencia de una pestaña «Authorization». Para POST, preferir credenciales en body cuando la prueba contractual lo confirme y redactar logs, errores y ejecuciones n8n; no registrar URLs con tokens.

**Opt-out:** la descripción enlaza la lista de bajas de [contactos Wawp](https://app.wawp.net/contacts). Explica que `respect_opt_out=false` o `message_type='otp'` permiten saltarla para verificación crítica. Un recordatorio de cita no debe disfrazarse de OTP: usar `notification` y `respect_opt_out=true`. Si la baja bloquea el WhatsApp obligatorio, registrar el bloqueo y resolver la política; no puentearla.

**Respuesta y discrepancias documentales:** la prosa habla de un `message_id`, pero el ejemplo 200 contiene objetos `id` con `id` y `_serialized`, ACK inicial `0`, e incluso cuerpo/tipo de imagen pese a tratarse del endpoint de texto. El tester también muestra «No query parameters required» aunque la tabla y los ejemplos sí los incluyen. Por tanto, no fijar un parser a un supuesto campo superior `message_id` ni copiar tipos string para booleanos de los ejemplos. Hace falta fixture real autorizado y validación por motor.

Un 200 significa aceptación/encolado según la propia página; no acredita entrega al teléfono.

### 4. Callback message.ack

[Message Acknowledgement](https://api.wawp.net/en/docs/message.ack) · [Webhooks Overview](https://api.wawp.net/en/docs/v2/webhooks-overview).

El proveedor hace POST a nuestra URL HTTPS configurada. La ruta `/message.ack` que etiqueta la documentación es el evento documentado, no una razón para hacer nosotros POST a Wawp esperando un callback.

El ejemplo incluye:

```json
{
  "id": "evt_01...",
  "timestamp": 1634567890123,
  "session": "default",
  "engine": "WEBJS",
  "event": "message.ack",
  "payload": {
    "id": "true_11111111111@c.us_...",
    "ack": 3,
    "ackName": "READ",
    "chatId": "11111111111@c.us"
  }
}
```

- `id` superior identifica el evento para deduplicación; `payload.id` identifica el mensaje. Separarlos.
- ACK `1 = sent`, `2 = delivered`, `3 = read`. Pueden llegar desordenados: actualizar de forma monótona, sin degradar un 3 a un 2.
- La ausencia de lectura no implica fallo; el usuario puede desactivar recibos.
- La guía dice que **no firma con HMAC actualmente**. Recomienda IP allowlist y secreto en URL. No inventar cabeceras de firma; falta confirmar IPs y configuración real. Redactar también ese secreto en logs.
- Publica reintentos de webhooks: cinco, separados cinco segundos; backoff opcional 5/10/20/40/80 segundos. No es una promesa de retención indefinida ni de entrega eventual.
- Guardar evento e intención de procesamiento duraderamente antes del 200 rápido; deduplicar en PostgreSQL, no en un `Set` en memoria del ejemplo.

### 5. Idempotencia de salida y consultas

**Hallazgo acotado:** el contrato de `/v2/send/text` consultado no publica `Idempotency-Key`, `idempotency_key`, ID de solicitud elegido por el cliente, ventana de deduplicación ni operación atómica de consulta/creación. Esto no prueba que Wawp carezca internamente de esa función: prueba que no podemos prometerla basándonos en estas fuentes.

Sí hay consultas oficiales:

| Consulta | Requisitos y límite |
|---|---|
| [GET /v2/chats/messages](https://api.wawp.net/en/docs/v2/chats/messages) | `instance_id`, `access_token`, `chatId`; `limit`, `offset`, `downloadMedia` opcionales |
| [POST /v2/messages/get](https://api.wawp.net/en/docs/v2/messages/get) | `instance_id`, `access_token`, `chatId`, **`messageId`**; `downloadMedia` opcional |

La ruta confirmada es plural `/v2/messages/get`; la prosa del historial menciona también una variante singular, inconsistencia que no debe copiarse. Los ejemplos de éxito de ambas consultas son genéricos (`success: true`, `message: "Operation completed successfully"`), insuficientes para cerrar el esquema del resultado.

**Por qué no resuelven el timeout:** si Wawp acepta el envío pero se pierde la respuesta, el cliente puede no conocer `messageId`. El historial puede ayudar a investigación, pero buscar por texto/destinatario/hora no es identidad única, ni su ausencia demuestra que el mensaje no esté en vuelo. No hay garantía publicada de consistencia inmediata, búsqueda por ID del cliente ni ausencia definitiva.

**Imposibilidad del compromiso fuerte sin contrato adicional:** después de un resultado ambiguo, reenviar puede duplicar; no reenviar puede perder el mensaje. Una outbox local o una clave única en n8n evita ejecuciones locales repetidas, pero no hace atómica la transacción PostgreSQL con el efecto remoto.

**Diseño recomendado:** outbox transaccional con clave única de intención, claim exclusivo y ledger persistente de intentos; estados `PENDING`, `IN_FLIGHT`, `ACCEPTED`, `DELIVERED`, `READ`, `FAILED`, `UNKNOWN`. Caída tras envío o timeout pasa a `UNKNOWN`, nunca vuelve por sí sola a `PENDING`. Un lock vencido tampoco autoriza reenviar. Desactivar reintentos automáticos del nodo HTTP n8n en casos ambiguos, y no tratar un 5xx o falta de ACK como prueba de no envío.

**Puerta pendiente para producción:** acreditar con Wawp una clave idempotente estable, ámbito y retención suficientes, comportamiento ante concurrencia/timeouts y consulta por esa misma clave, o acordar otro proveedor/compromiso explícito. Probar luego respuesta perdida tras aceptación, caída antes de guardar ID, dos workers, redelivery n8n y ACK duplicado/desordenado. Mientras tanto, el diseño puede avanzar, pero no se declara cumplido «at-least-once sin duplicados».
