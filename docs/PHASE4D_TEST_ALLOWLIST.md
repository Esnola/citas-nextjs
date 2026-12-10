# Excepción de transporte para teléfonos de prueba — NO PROBADO

`TEST_PHONE_ALLOWLIST` es una lista de destinos WhatsApp E.164 separados por coma.
Por defecto está vacía. Se recortan espacios alrededor de cada entrada; no se
normalizan prefijos ni se aceptan comodines, números sin `+`, espacios internos,
entradas vacías entre comas o formatos inválidos. La comparación es exacta, con
el formato `+` seguido de 8–15 dígitos (primer dígito distinto de cero), igual
que el contrato de dispatch. Una configuración inválida impide arrancar.

| NOTIFICATIONS_ENABLED | TEST_PHONE_ALLOWLIST | Transporte permitido |
| --- | --- | --- |
| `false` | vacía/ausente | Ninguno; comportamiento anterior |
| `false` | no vacía | Solo WhatsApp a destinos exactos de la lista |
| `true` | cualquiera | Comportamiento habitual; la lista no restringe el modo global |

Con el flag falso no se envía correo ni a otros teléfonos, aunque haya avisos
pendientes, fallidos o reintentados manualmente. El filtro SQL se aplica **antes
del límite de 25 y antes de reclamar**: los demás avisos permanecen en la cola,
sin consumir intentos ni impedir que un destino permitido avance.
`wakeDispatcher` permite despertar la cola si hay una lista; `dispatch` usa ese
filtro y `authorize` vuelve a contrastar canal y destinatario de la fila de BD,
no un número recibido de n8n. Se conserva HMAC, consentimiento, canal habilitado,
vigencia de cita, deduplicación, leases y coordinación por destinatario.

## Configuración de ejemplo (no aplicada)

```dotenv
NOTIFICATIONS_ENABLED=false
TEST_PHONE_ALLOWLIST=+34618287914
```

Es el número corregido indicado por Juan, **no** `+3461828714`. No se incluye
por defecto en `.env.example` ni se codifica en la aplicación.
Una lista no vacía exige la misma URL de dispatch y secretos de integración que
el modo global: secretos de al menos 32 caracteres y diferentes por dirección.
Configurar estos valores solo en el entorno privado y reiniciar la app para
cargar el cambio; la configuración se conserva en memoria por proceso.

## Crear cita, plantillas y cola

- Crear cita manualmente usa `adminBook → enqueue → wakeDispatcher → dispatch`.
  Confirmación y recordatorios dirigidos al número permitido pasan por la misma
  cola que el resto; los avisos a otros contactos no quedan autorizados.
- En esta base no existe una ruta de envío real «probar plantilla»:
  `/api/admin/message-templates/preview` solo renderiza datos de ejemplo, no
  encola ni envía. La prueba mediante Crear cita y cualquier fila elegible de
  outbox quedan cubiertas por el transporte común.
- **Sin cambio de semántica:** para confirmación («Crear cita»), modificación,
  cancelación y recordatorios renderizados sigue haciendo falta
  `MESSAGE_TEMPLATES_ENABLED=true` en Next. La lista no lo activa.
- En el código de n8n, `Prepare dispatch` sigue exigiendo
  `CITAS_MESSAGE_TEMPLATES_ENABLED=true` para mensajes renderizados que no son
  respuestas de conversación. Las respuestas conservan sus gates independientes
  en Next y n8n. La lista no abre inbound, sync ni respuestas.
- El flujo dispatch debe estar operativo y sus credenciales configuradas; antes
  del proveedor sigue siendo obligatorio `authorize` 200 con `decision:"send"`.
  No se ha cambiado, importado ni activado ningún workflow de n8n.

La excepción no da garantías de entrega si cualquiera de esos gates permanece
cerrado. La cola normal y la creación manual comparten los mismos permisos.

## Apagado y límites

Vaciar `TEST_PHONE_ALLOWLIST`, mantener `NOTIFICATIONS_ENABLED=false` y reiniciar
todos los procesos vuelve a cerrar nuevos envíos. No revoca una llamada ya
autorizada/en vuelo; no reejecutar flujos o llamadas al proveedor ambiguas.
Al habilitar después el modo global, los avisos retenidos que sigan siendo
elegibles pueden salir: revisar la cola antes de abrirlo.

**NO PROBADO** por instrucción de Juan: sin tests, lint, tipos, build ni E2E.
La revisión es solo de código y documentación; no acredita compilación,
funcionamiento con PostgreSQL ni entrega real. No se ha modificado el servidor,
ningún `.env` privado o n8n, ni se ha enviado WhatsApp/correo.
