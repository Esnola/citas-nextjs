# Wawp v2: investigación pública y contrato utilizable

**Consulta:** 10 de diciembre de 2026, aproximadamente 01:07 UTC.  
**Alcance:** documentación pública, sin iniciar sesión, sin consultar la cuenta, sin leer credenciales y sin enviar mensajes ni configurar webhooks. Solo se hicieron GET de páginas y exportaciones públicas de documentación y búsquedas web. **Los ejemplos siguientes son ilustrativos y no se ejecutaron.**

## 1. Conclusión ejecutiva

1. **Sí hay interacción nativa documentada:** `POST /v2/send/list` envía una lista de WhatsApp con un botón que abre un menú y filas identificadas mediante `rowId`. También existe `POST /v2/send/poll` para encuestas.
2. **No se encontró un contrato público de botones de respuesta rápida independientes** —por ejemplo, tres botones directamente debajo de un mensaje— ni un endpoint `/v2/send/buttons` en el índice y la exportación pública revisados. No debe inventarse un payload `buttons` ni reutilizarse el contrato de Meta Cloud API. Esto no demuestra imposibilidad técnica absoluta; demuestra ausencia de un contrato acreditado en las fuentes revisadas.
3. **Alternativa conservadora implementable:** continuar con `POST /v2/send/text` y un menú «Responde 1, 2 o 3». Es una composición propia sobre texto documentado, **no una función de botones ni un endpoint especial de respuestas numéricas de Wawp**. La lista nativa puede ser una mejora posterior: la documentación menciona `list_response` y devolución de `rowId`, pero no fija su estructura JSON ni lo incluye como evento suscribible en la tabla de `webhook/set`.
4. **Entrantes:** se documenta el evento `message`, entregado mediante POST a nuestra URL HTTPS. `POST /v2/webhook/set` permite registrar URL/eventos; requiere cuenta de pago según la documentación. Para reflejar también mensajes propios/manuales, se documenta `message.any`; `message.ack` aporta estados de entrega.
5. **Sincronización histórica:** existen `GET /v2/chats`, `GET /v2/chats/overview`, `GET /v2/chats/messages` y `POST /v2/messages/get`. Los parámetros están acreditados; **las respuestas de listados no tienen un esquema público suficientemente concreto**: sus ejemplos 200 son genéricos y no contienen chats/mensajes. No prometer un parser de producción cerrado sin fixtures autorizados posteriores.
6. Hay contradicciones relevantes: HMAC/firma, defaults de reintentos, colocación de parámetros en el OpenAPI y ejemplos de respuesta reutilizados. Se detallan abajo. **La documentación acredita capacidad y nombres de parámetros, no una verificación operativa de la instancia del usuario.**

## 2. Fuentes primarias y nivel de evidencia

Base operativa documentada: `https://api.wawp.net`.

| Ref. | Fuente pública |
|---|---|
| S1 | Índice: https://api.wawp.net/en/docs |
| S2 | Mensajería: https://api.wawp.net/en/docs/category/messaging |
| S3 | Lista interactiva: https://api.wawp.net/en/docs/v2/send/list |
| S4 | Texto: https://api.wawp.net/en/docs/v2/send/text |
| S5 | Encuesta: https://api.wawp.net/en/docs/v2/send/poll |
| S6 | Webhooks: https://api.wawp.net/en/docs/v2/webhooks-overview |
| S7 | Alta de webhook: https://api.wawp.net/en/docs/v2/webhook/set |
| S8 | Actualización de webhook: https://api.wawp.net/en/docs/v2/webhook/update |
| S9 | Mensaje entrante: https://api.wawp.net/en/docs/message |
| S10 | Todos los mensajes: https://api.wawp.net/en/docs/message.any |
| S11 | ACK: https://api.wawp.net/en/docs/message.ack |
| S12 | Chats: https://api.wawp.net/en/docs/v2/chats |
| S13 | Resumen: https://api.wawp.net/en/docs/v2/chats/overview |
| S14 | Mensajes de chat: https://api.wawp.net/en/docs/v2/chats/messages |
| S15 | Mensaje por ID: https://api.wawp.net/en/docs/v2/messages/get |
| S16 | Exportaciones oficiales: https://api.wawp.net/en/docs/export |
| S17 | Datos estructurados: https://api.wawp.net/api/docs/export?format=json |
| S18 | OpenAPI: https://api.wawp.net/api/docs/export?format=openapi |
| S19 | Markdown: https://api.wawp.net/api/docs/export?format=markdown |
| S20 | Guía de mensajería: https://api.wawp.net/en/docs/v2/messaging-overview |

Las páginas y las tres exportaciones se pudieron leer públicamente. El JSON revisado contiene **195 entradas**, incluidas guías; el índice de mensajería, **18 operaciones**. El OpenAPI se declara **3.1.0**, API **2.1.0**. Se dio prioridad a las tablas de parámetros y ejemplos explícitos de cada operación frente a inferencias del generador OpenAPI.

**Clasificación usada:** «documentado» significa publicado por Wawp; «propuesta» significa diseño recomendado aquí; «pendiente» significa que las fuentes no permiten asegurar el contrato exacto sin una validación posterior y expresamente autorizada.

## 3. Autenticación y formato

- Las operaciones relevantes declaran `instance_id` y `access_token`, ambos obligatorios. No se consultaron sus valores.
- Para conservar el envío actual, mantener `POST /v2/send/text`, JSON y las credenciales exclusivamente dentro de la credencial/configuración protegida de n8n. Los ejemplos usan `YOUR_INSTANCE_ID` y `YOUR_ACCESS_TOKEN`, nunca valores reales.
- Para listas, la tabla de S3 sitúa `instance_id`, `access_token`, `chatId` y `message` en **body**. S7 incluye un ejemplo cURL explícito con las credenciales en JSON.
- **No extrapolar body a todos los endpoints.** En los GET de chats/mensajes, OpenAPI y ejemplos de petición usan **query string**. No se ha acreditado que admitan GET con body, ni un POST equivalente para `/v2/chats/messages`.
- Por tanto, si existe una restricción estricta de no poner nunca credenciales en URL, la lectura histórica mediante esos GET necesita aclaración del proveedor sobre un mecanismo alternativo compatible. No inventar un POST o header que la documentación específica no confirme. Si se autoriza en el futuro su uso documentado, hacerlo solo en servidor/n8n y redactar URLs, trazas y logs.
- El generador de ejemplos de algunas páginas mueve credenciales a query aunque la tabla indique body; el OpenAPI define además seguridad global `access-token` en header. **No es evidencia suficiente para migrar la autenticación actual**: el propio OpenAPI y sus ubicaciones son inconsistentes.

## 4. Botones y respuestas interactivas

### 4.1 Lista nativa acreditada

**Documentación:** S3.  
**Método recomendado:** `POST https://api.wawp.net/v2/send/list`. También anuncia GET, pero no es apropiado para este JSON anidado ni para evitar credenciales en URL.

| Campo | Tipo | Obligatorio | Observación |
|---|---|---:|---|
| `instance_id` | string | Sí | Identificador de instancia |
| `access_token` | string | Sí | Token API |
| `chatId` | string | Sí | Destinatario; el ejemplo público de esta operación usa número internacional sin sufijo |
| `message` | object | Sí | Estructura anidada |
| `message.title` | string | Sí | Cabecera |
| `message.description` | string | Sí | Texto |
| `message.footer` | string | Sí | Pie; incluirlo, pues está marcado obligatorio |
| `message.button` | string | Sí | Texto del botón que abre la lista |
| `message.sections` | array | Sí | Secciones con `title` y `rows` |
| `reply_to` | string | No | ID del mensaje al que responde |
| `session_name` | string | No | Alternativa declarada a `instance_id`; no necesaria para el flujo actual |
| `message_type` | string | No | Por defecto `notification` |
| `respect_opt_out` | boolean | No | Por defecto `true`; mantenerlo |

Cada fila utiliza `title`, `rowId` y opcionalmente `description`.

**Ejemplo adaptado del objeto público `message` de S3; solo ilustrativo:**

```http
POST https://api.wawp.net/v2/send/list
Content-Type: application/json
```

```json
{
  "instance_id": "YOUR_INSTANCE_ID",
  "access_token": "YOUR_ACCESS_TOKEN",
  "chatId": "201234567890",
  "message": {
    "title": "Menú",
    "description": "Selecciona una opción",
    "footer": "Atención",
    "button": "Ver opciones",
    "sections": [
      {
        "title": "Opciones",
        "rows": [
          {"title": "Consultar estado", "rowId": "consultar_estado"},
          {"title": "Hablar con una persona", "rowId": "hablar_persona"}
        ]
      }
    ]
  },
  "message_type": "notification",
  "respect_opt_out": true
}
```

No añadir claves literales `"message.title"` junto con el objeto anidado: son rutas de campos en la tabla. El generador público las duplica en su muestra, y el OpenAPI llega a tipar `message` como string, pese a que la definición estructurada lo declara object. El ejemplo anterior expresa la estructura anidada de la definición, no una prueba de envío.

**Límites publicados en S3:**

- Máximo **10 filas en total**, sumando todas las secciones.
- Texto del botón: máximo **20 caracteres**.
- Cada sección debe tener al menos una fila.
- `rowId` único dentro de la lista; usarlo en la lógica, no el texto visible.

**Respuesta del usuario: certeza incompleta.** S3 afirma que una selección devuelve el `rowId` mediante webhooks `list_response`, pero:

- No aparece una ficha pública con el JSON de esa respuesta.
- La tabla de eventos de S7 no incluye `list_response`.
- No está acreditado si es el valor de `payload.type`, un subobjeto o un evento suscribible independiente.

Por tanto, **no registrar un evento `list_response` ni codificar una ruta como `payload.selectedRowId` como si estuviera confirmada**. Conservar la recepción genérica y un adaptador extensible; el mapeo de selección nativa queda pendiente de evidencia adicional.

### 4.2 Encuestas

**Documentación:** S5.  
**Endpoint:** `POST https://api.wawp.net/v2/send/poll` —también anuncia GET—.

Obligatorios: `instance_id`, `access_token`, `chatId`, `poll` (object). El objeto público incluye:

```json
{
  "name": "¿Cómo prefieres continuar?",
  "options": ["Consultar estado", "Hablar con una persona"],
  "multipleAnswers": false
}
```

Opcionales: `reply_to`, `session_name`, `message_type`, `respect_opt_out`.

S5 publica entre **2 y 12 opciones**, textos de opción de menos de **255 caracteres**, opciones únicas y modo de respuesta múltiple mediante `multipleAnswers`. S7 permite suscribirse a **`poll.vote`** y `poll.vote.failed`; S5 menciona también `poll_vote` en la narrativa. No se encontró en las fichas revisadas un esquema preciso del voto exitoso. No usar encuestas como sustituto de una acción transaccional sin resolver ese contrato.

### 4.3 Alternativa robusta: respuesta numérica por texto

**Documentación del transporte:** S4.  
**Endpoint conservado:** `POST https://api.wawp.net/v2/send/text`.

Obligatorios: `instance_id`, `access_token`, `chatId`, `message` (string). Opcionales: `reply_to`, `session_name`, `message_type`, `respect_opt_out`.

```json
{
  "instance_id": "YOUR_INSTANCE_ID",
  "access_token": "YOUR_ACCESS_TOKEN",
  "chatId": "201234567890@c.us",
  "message": "¿Qué necesitas?\n1. Consultar estado\n2. Hablar con una persona\nResponde 1 o 2.",
  "message_type": "notification",
  "respect_opt_out": true
}
```

**Propuesta propia de lógica:** guardar el menú pendiente por conversación, aceptar únicamente el texto normalizado `1` o `2` en ese contexto y pedir aclaración para otros textos. No interpretar números fuera de contexto, documentos ni eventos salientes como decisiones.

Texto: máximo publicado **4096 caracteres**; las recomendaciones de longitud menor y pausas son consejos operativos, no una cuota contractual de peticiones. Un **200** acredita aceptación/encolado, no entrega al destinatario; observar `message.ack` si se necesita entrega.

**Decisión recomendada:** menú numérico como modo inicial seguro; lista nativa como capacidad documentada pero condicionada a confirmar la selección entrante. Esto evita afirmar incorrectamente que Wawp carece de toda interacción nativa.

## 5. Webhook de mensajes entrantes

### 5.1 Registro: contrato publicado, NO ejecutado

**Documentación:** S7.  
**Endpoint:** `POST https://api.wawp.net/v2/webhook/set`.  
**Precondiciones documentadas:** instancia existente; URL pública HTTPS; cuenta de pago —la narrativa concreta indica Unlimited—. Free devuelve **403 `subscription_required`**, según la narrativa aunque falte en la tabla de respuestas.

| Campo | Tipo | Obligatorio | Observación |
|---|---|---:|---|
| `instance_id` | string | Sí | La tabla lo describe como ID de 12 caracteres; no asumirlo como validador universal de datos existentes |
| `access_token` | string | Sí | Token |
| `url` | string | Sí | URL exacta pública HTTPS |
| `events` | array de strings | Sí | Suscripciones |
| `name` | string | No | Nombre visible |
| `is_active` | number | No | `1` habilita; `0` deshabilita; defecto `1` |
| `retries` | object | No | `delay` en segundos y `attempts` |
| `hmac` | string | No | Seguridad ambigua; véase §5.4 |

**Ejemplo adaptado del cURL público; no es una instrucción ejecutada:**

```http
POST https://api.wawp.net/v2/webhook/set
Content-Type: application/json
```

```json
{
  "instance_id": "YOUR_INSTANCE_ID",
  "access_token": "YOUR_ACCESS_TOKEN",
  "url": "https://example.invalid/webhooks/wawp",
  "name": "Recepción",
  "events": [
    "message",
    "message.any",
    "message.ack",
    "message.edited",
    "message.revoked"
  ],
  "is_active": 1,
  "retries": {"delay": 2, "attempts": 15}
}
```

Se muestran `message` y `message.any` juntos para distinguir funciones; se solapan y exigen deduplicación. Si solo se necesita el bot entrante, `message` basta conceptualmente; para sincronizar conversación completa, `message.any` es relevante.

S7 dice que si la URL existe se actualiza en su sitio; si no, se añade al listado de webhooks, sin reemplazar los demás. No debe invocarse sin inspección y autorización posteriores, porque sí modifica estado real. Si coincide con el webhook de sistema, puede sincronizar su filtro de eventos con el panel.

**Actualización:** `PATCH https://api.wawp.net/v2/webhook/update` (S8), obligatorios `instance_id`, `access_token`, `url` existente exacta. Opcionales `events`, `name`, `is_active`, `retries`, `hmac`.

**Respuesta 200 de registro, publicada en S7:**

```json
{
  "status": "success",
  "message": "Webhook set successfully.",
  "webhook": {
    "url": "https://my-app.com/webhook",
    "events": ["message", "message.ack", "message.edited"],
    "is_active": 1,
    "enabled": true,
    "retries": {"delay": 2, "attempts": 15}
  }
}
```

### 5.2 Recepción: dirección correcta y envoltorio

**No hacer POST a `https://api.wawp.net/message` para recibir mensajes.** Las fichas `/message`, `/message.any` y `/message.ack` describen **eventos**. Wawp hace POST a **nuestra URL configurada**.

Envoltorio acreditado por S6 y la muestra JSON visible de S9:

- `id`: ID de evento para deduplicación.
- `timestamp`: tiempo del evento, en **milisegundos** en el ejemplo/guía.
- `session`: identificador/nombre de sesión. La muestra usa `default`; no asumir que siempre coincide literalmente con `instance_id`.
- `engine`: por ejemplo `WEBJS`; puede afectar a la estructura.
- `event`: `message`, `message.any`, etc.
- `payload`: datos del mensaje.
- `me`: identidad de la instancia.
- `metadata`: metadatos adicionales, opcionales para nuestra lógica.

**Fragmento de la muestra pública de S9, reducido sin cambiar sus valores:**

```json
{
  "id": "evt_01aaaaaaaaaaaaaaaaaaaaaaaa",
  "timestamp": 1634567890123,
  "session": "default",
  "engine": "WEBJS",
  "event": "message",
  "payload": {
    "id": "false_11111111111@c.us_AAAAAAAAAAAAAAAAAAAA",
    "timestamp": 1666943582,
    "from": "11111111111@c.us",
    "fromMe": true,
    "source": "api",
    "to": "11111111111@c.us",
    "body": "Hello, world!",
    "hasMedia": true,
    "ack": -1,
    "ackName": "PENDING"
  },
  "me": {
    "id": "11111111111@c.us",
    "lid": "123123@lid",
    "pushName": "Wawp Instance"
  }
}
```

La muestra completa también contiene `participant`, `author`, `media` (`url`, `mimetype`, `filename`, etc.), `location`, `vCards`, `_data` y `replyTo`.

**Advertencia:** aunque S9 se titula «Incoming Message», su propia muestra tiene `fromMe: true`, `source: "api"` y un ID que empieza por `false_`. Es una inconsistencia del ejemplo, no un mensaje entrante fiable para un fixture de negocio. La narrativa sí prescribe filtrar **`payload.fromMe === false`** para activar respuestas del bot. No inferir dirección únicamente del prefijo del ID.

El timestamp de `payload` tiene formato de segundos en esta muestra, frente a milisegundos en el envoltorio. Conservar ambos originales y normalizar explícitamente; no multiplicar todos los campos de tiempo por 1000 sin distinguirlos.

### 5.3 Mensajes propios, ACK e idempotencia

- **`message`** (S9): entrantes; para contestar, exigir `fromMe === false`. Validar sesión, origen, tipo y texto antes de enrutar.
- **`message.any`** (S10): captura entrantes, salientes de API y manuales del teléfono. Es el evento relevante para reflejar la conversación bidireccional. No activar una respuesta automática para todo lo que llegue.
- **`source`** se documenta como `api` o `phone`; puede servir para detectar intervención humana. Que exista en la narrativa no garantiza que todos los ejemplos/todos los motores lo incluyan.
- **`message.ack`** (S11): ejemplo público de payload:

```json
{
  "id": "true_11111111111@c.us_...",
  "ack": 3,
  "ackName": "READ",
  "chatId": "11111111111@c.us"
}
```

Valores publicados: **1 enviado, 2 entregado, 3 leído**. No degradar un estado posterior por reintentos antiguos. No confundir `event.id` del envoltorio con `payload.id` del mensaje.

**Propuesta de procesamiento:**

1. Validar protección de acceso y estructura; guardar/encolar de forma duradera.
2. Responder **200 inmediatamente**, antes del trabajo lento. La guía advierte reintentos si se tarda más de unos **5 segundos**.
3. Deduplicar entregas por instancia/sesión validada + `event.id`.
4. Hacer upsert del mensaje por instancia + chat + ID de mensaje para que `message` y `message.any` no lo dupliquen. Para lógica de bot, registrar además que esa decisión ya fue procesada, evitando dos respuestas por eventos solapados.
5. Procesar `message.edited`/`message.revoked` como cambios, no como nuevos mensajes del bot; conservar esos eventos aunque compartan ID de mensaje.
6. Conservar JID completo: `@c.us` individual, `@g.us` grupo, y admitir `@lid` sin convertirlo arbitrariamente en un teléfono. En grupos, el chat y el autor son entidades diferentes.

### 5.4 Seguridad y reintentos: contradicciones que bloquean supuestos

**Firma:**

- S6 dice literalmente: **“Wawp does not currently sign webhooks with HMAC.”** Sugiere secreto en query y allowlist de IP.
- S7/S8 declaran `hmac` como secreto para verificación HMAC.
- Sin embargo, la narrativa de S7 describe `hmac` como **“A secret string added to the `X-Wawp-Signature` header for basic verification.”**
- No se encontró algoritmo, canonicalización, codificación, fórmula de firma ni esquema antirreplay que permita implementar un verificador HMAC real acreditado.

**Conclusión:** no afirmar que hay HMAC-SHA256 ni escribir un verificador inventado. Un posible valor estático en header no equivale a una firma criptográfica. Antes de producción, aclarar con Wawp o con evidencia autorizada qué se recibe. Como alternativa publicada existe secreto de alta entropía en la URL HTTPS validado por el receptor; redactarlo de logs, no usar aquí ningún secreto real. La allowlist necesita IPs oficiales concretas, que no se acreditaron en estas fuentes. Validar payload no autentica al emisor.

**Reintentos:**

- S6 publica defecto de **5 reintentos separados 5 segundos**, con backoff opcional.
- S7 publica defecto **`{"delay": 2, "attempts": 15}`**.
- No dar por cierto ninguno de los defaults como garantía global. Si después se autoriza configurar, especificar la política explícitamente y verificar comportamiento. No asumir entrega exactamente una vez, orden perfecto ni recuperación ilimitada de eventos perdidos.

## 6. Listar chats y mensajes / sincronización

### 6.1 Contratos de petición acreditados

Todos llevan `instance_id` y `access_token` obligatorios.

| Endpoint y método | Parámetros adicionales | Alcance documentado |
|---|---|---|
| `GET https://api.wawp.net/v2/chats` —también anuncia POST— | `sortBy` string opcional (ejemplo `id`), `sortOrder` opcional `ASC`/`DESC`, `limit` number opcional, `offset` number opcional | Descubrimiento paginado de chats individuales y grupos disponibles |
| `GET https://api.wawp.net/v2/chats/overview` | Ninguno más en la tabla | Resumen de conversaciones |
| `GET https://api.wawp.net/v2/chats/messages` | `chatId` string **obligatorio**, `limit` number opcional, `offset` number opcional, `downloadMedia` boolean opcional | Histórico del chat |
| `POST https://api.wawp.net/v2/messages/get` | `chatId` y `messageId` strings **obligatorios**; `downloadMedia` boolean opcional | Recuperar un mensaje concreto y, si procede, su media |

Fuentes: S12–S15, contrastadas con S17/S18. Para GET, parámetros en **query** en OpenAPI y ejemplos públicos. No se ha demostrado que `/v2/chats/messages` acepte body ni otro método.

**Ejemplos de petición GET adaptados de los ejemplos públicos —no ejecutados—:**

```http
GET https://api.wawp.net/v2/chats?instance_id=YOUR_INSTANCE_ID&access_token=YOUR_ACCESS_TOKEN&sortBy=id&sortOrder=ASC&limit=50&offset=0
GET https://api.wawp.net/v2/chats/overview?instance_id=YOUR_INSTANCE_ID&access_token=YOUR_ACCESS_TOKEN
GET https://api.wawp.net/v2/chats/messages?instance_id=YOUR_INSTANCE_ID&access_token=YOUR_ACCESS_TOKEN&chatId=201234567890%40c.us&limit=50&offset=0&downloadMedia=false
```

`50` es un tamaño propuesto y coherente con ejemplos/recomendaciones de la guía, **no el máximo contractual**. No hay un máximo acreditado de `limit`. No se documentaron en estas tablas `since`, `before`, `after`, cursor, `updated_since`, filtro por teléfono, búsqueda ni parámetro de histórico completo.

### 6.2 Qué sabemos de las respuestas y qué NO

S13 describe narrativamente un **array** de conversaciones con:

- `id`, `name`.
- `unreadCount`.
- `lastMessage`, con cuerpo, tiempo e identificador.

S12 describe objetos de chats, sus IDs/nombres y estado; S14 describe tipos de mensaje, marcas de tiempo, media y `author` de grupos.

**Pero el ejemplo 200 real publicado para `/v2/chats`, `/v2/chats/overview`, `/v2/chats/messages` y `/v2/messages/get` es genérico:**

```json
{
  "success": true,
  "message": "Operation completed successfully"
}
```

No es un ejemplo de datos de chat ni un esquema usable para `items`. No permite fijar si los listados reales vienen como array raíz, `data`, `messages`, `chats`, etc.; tampoco confirma el orden del histórico, `total`, `hasMore` o la variante exacta del ID.

**Límite de certeza:** se puede construir el cliente de petición y la interfaz de normalización, pero no cerrar honestamente el parser de listas ni asegurar una sincronización completa con estos ejemplos. No tratar el objeto genérico como «cero chats», ni inventar envoltorios de respuesta como contrato confirmado.

### 6.3 Estrategia recomendada, no garantía del proveedor

1. **Carga inicial:** descubrir chats con `/v2/chats`, paginar con `limit`/`offset`. S12 propone avanzar hasta array vacío, pero ese criterio exige confirmar primero dónde está el array real.
2. **Resumen visual:** `/v2/chats/overview` para bandeja y contadores; ordenar por último mensaje en nuestro backend/UI. No asumir que `sortBy=id` significa «más reciente»; la narrativa mezcla ambas ideas.
3. **Carga de histórico:** por chat, `/v2/chats/messages`, `downloadMedia=false`, paginación y upsert por ID. Confirmar orden real antes de establecer watermarks o corte por antigüedad.
4. **Actualización continua:** webhook `message.any` para entradas/salidas, `message.ack` para entrega, y eventos de edición/revocación. Bot limitado a entradas confirmadas y deduplicadas.
5. **Reconciliación:** volver a consultar ventanas recientes y deduplicar para recuperarse de cortes. La paginación por offset sobre una lista cambiante puede solaparse o saltar elementos; un orden por ID y relecturas reducen el problema, pero no garantizan snapshot consistente.
6. **Media bajo demanda:** S14 recomienda no descargarla en todos los listados. S15 permite obtenerla por mensaje. Su disponibilidad histórica no está garantizada; las propias guías dan TTLs distintos —30–60 y 30–90 días—, por lo que no convertirlos en SLA.
7. **Almacenamiento propio:** guardar mensajes autorizados desde la ingestión y del resultado de envíos. S20 recomienda mantener logs propios y advierte que Wawp no almacena el contenido a largo plazo después de entregarlo a WhatsApp. No asumir que toda la historia del teléfono será recuperable indefinidamente.

S12 menciona que tras reiniciar el motor los chats pueden tardar en poblarse; un vacío inicial no debe provocar borrado masivo local. Algunas guías contienen enlaces erróneos como `/v2/chat/read`, `/v2/message/get` o referencias a `/v2/chats/list`; **usar los paths de las tablas verificadas**, no esos enlaces narrativos.

## 7. Errores y límites operativos

En las tablas revisadas aparecen:

- **400** `missing_param`; en envío también IDs inválidos, bloqueados o bajas.
- **401** `invalid_access_token`.
- **404** `invalid_session`; S15 menciona también mensaje inexistente/eliminado.
- **403** `subscription_required` para configuración de webhook, en su narrativa.
- **429** `rate_limit_exceeded` en envío; ejemplo con `details.retryAfter: 60`.
- **500** `server_error` y **502** `proxy_error`.

No se encontró una cuota global numérica acreditada de requests/segundo ni un máximo fijo de chats/mensajes por página. `retryAfter: 60` es **un ejemplo**, no una cuota universal. Manejar respuestas JSON y también errores no JSON; algunas muestras publican XML/HTML/texto. No reintentar envíos ambiguos a ciegas por riesgo de duplicación.

La muestra 200 de `/v2/send/list` y `/v2/send/poll` está reutilizada de una **imagen** (`type: "image"`, caption de imagen). La narrativa de texto habla de `message_id` pero otras muestras usan `id` como objeto con `_serialized`. **No fijar una única ruta de extracción del ID de envío a partir de estas muestras contradictorias.** Mantener el adaptador actual si ya está validado y obtener fixtures explícitamente autorizados antes de cambiarlo.

## 8. Decisiones que permite tomar esta investigación

| Área | Decisión segura ahora | Lo que sigue pendiente |
|---|---|---|
| Botones rápidos | No inventar endpoint/payload de botones | Confirmación específica del proveedor si se requieren botones separados |
| Interacción | Texto con respuesta numérica sobre `/v2/send/text` | Lista nativa y normalización exacta de su selección |
| Entrantes | Diseñar POST propio para envoltorio `event`/`payload`, `message`, `fromMe`, deduplicación y cola | Suscripción/configuración reales y fixture del motor usado |
| Seguridad webhook | HTTPS, secreto validado y logs redactados; no fingir HMAC | Contrato real de `hmac`/`X-Wawp-Signature` e IPs |
| Chats/histórico | Peticiones documentadas, paginación y arquitectura de sincronización | Esquemas de respuesta reales y alternativa a credenciales en query si se prohíbe |
| Compatibilidad n8n | Conservar envío POST JSON y `respect_opt_out=true`; credenciales solo protegidas en n8n | No extender a GET body ni nuevos headers sin evidencia |

**No se envió ningún mensaje, no se tocó una cuenta real, no se registró ni modificó ningún webhook y no se accedió a credenciales.**
