# Fase 4b — Gestión de plantillas y listas Wawp — NO PROBADA

Base: `main` `9f06a267e5436db6df25dc6d07b75eaef93f10c3`, PR #9 fusionada. Lectura del código de `~/Webs/citaswawp` en el Mac de Juan, exclusivamente de los archivos de plantillas, ajustes, sender y respuestas. Sin leer `.env` ni credenciales.

## Diferencia y adaptación

| citaswawp (Laravel) | citas-nextjs antes | Esta fase |
| --- | --- | --- |
| Catálogo `MessageTemplate` con crear/editar/eliminar y nombre | Seis combinaciones fijas; solo editar | Catálogo con UUID, nombre y versión; CRUD; no se elimina una plantilla asignada |
| Asignación a crear/modificar/recordatorio | La combinación evento/canal era la propia plantilla | Asignaciones independientes a crear/modificar/cancelar/recordatorio × WhatsApp/correo, con control optimista |
| `is_interactive` | Solo texto y números | Interruptor por plantilla: lista nativa o texto con opciones numéricas |
| `buildWawpListMessage` + POST `/v2/send/list` | POST `/v2/send/text` | Misma estructura nativa; encabezado, pie, botón, sección y filas editables |
| Dos filas fijas `confirm` y `cambiar` | Opciones con etiqueta/respuesta de texto, sin acción | Hasta tres opciones de esta app, cada una con etiqueta, descripción, acción y respuesta administrativa |
| `accion:clave:citaId` y extracción de `selectedRowId` | Entrada tratada como texto o mensaje no textual | `accion:notificacionUuid.indice:citaUuid`, snapshot persistente y selección por igualdad exacta |
| Confirma asistencia o marca pendiente de reprogramar | Respuesta automática numérica sin efecto sobre la cita | Marcas de asistencia/cambio en BD y visibles en agenda; solicitar cambio **no cambia la fecha ni cancela** |
| Marcadores `[NOMBRE]`, apellidos/teléfono y fechas anterior/nueva | Seis variables administrativas con llaves | Se conserva la lista permitida de seis variables: no se infieren apellidos ni se añade teléfono o información clínica |

No se copia Laravel, ORM, su acceso directo al proveedor desde la app ni sus credenciales. Se adapta su gestión y contrato de lista a los propietarios existentes de cada función.

## Catálogo y persistencia

- Migración **011**, sin editar 001–010 ni borrar contenido existente. Los seis textos y versiones existentes se conservan; se añaden dos plantillas de recordatorio. La lista nativa queda desactivada por defecto y no se añaden opciones a los textos existentes.
- Los recordatorios mantienen `canonicalOffsets`, sus deduplicaciones y los 120 minutos obligatorios. Los nuevos recordatorios se renderizan desde la plantilla asignada al encolarlos; los ya encolados no se reescriben.
- `message_template_assignments` permite reutilizar una plantilla del mismo canal en varios eventos. «Uso de referencia» no cambia las asignaciones. Guardar/asignar solo afecta a futuros avisos encolados.
- CRUD y asignaciones requieren admin, origen mismo sitio, cuotas y respuestas no-store. Edición/asignación usa versión, con 412 si otra persona la ha cambiado. Eliminación con confirmación y FK restrictiva.
- La vista previa usa datos ficticios y no envía. Menos de 1.000 caracteres tanto para el texto expandido con menú como para los textos visibles de la lista (incluye encabezado, pie, botón, sección y filas). Las respuestas son administrativas, hasta 300 caracteres y sin enlaces.
- No se incorporan campos clínicos. El filtro preventivo de vocabulario no es una garantía semántica: el administrador debe redactar solo información administrativa.

## Transporte n8n

- Next.js sigue siendo el único escritor de BD y el único que renderiza, asigna acciones y genera identificadores. n8n valida HMAC y el snapshot, obtiene el permiso de envío de un solo uso y hace **una** llamada al proveedor.
- Lista: POST `https://api.wawp.net/v2/send/list` con `chatId` y `message: {title,description,footer,button,sections:[{title,rows:[{title,rowId,description}]}]}`. `instance_id` y `access_token` siguen exclusivamente en la credencial Custom Auth de n8n, inyectados en el cuerpo.
- Texto: conserva `/v2/send/text`. Desactivar lista conserva las opciones/acciones en el menú numérico; una plantilla sin opciones es solo texto. La lista muestra el texto principal y las filas; se conserva además el texto numérico de respaldo en el snapshot/vista previa.
- Un error, timeout o esquema de respuesta no reconocido **no** dispara un segundo envío de texto: podría duplicar el mensaje. Se mantiene `unknown` sin reintento. El clasificador conservador solo acepta el objeto Message con la identidad exacta conocida; la respuesta real de `/send/list` no se ha probado.
- Fuentes y cinco exports JSON actualizados mediante edición/serialización estática. **No se ha ejecutado `build.mjs`**, ni importado/exportado nada desde n8n real.

## Ingestión y acciones

- El adaptador conserva `selectedRowId` y el título visible de `listResponse.singleSelectReply`, variantes `selectedRowID`, rutas directas y rutas `_data` observadas en el controlador Laravel. Se rechazan identificadores contradictorios.
- El título es solo presentación: nunca se interpreta «Confirmar» o «1» como acción de una lista sin identificador. No se copian las rutas que leen una fila del mensaje citado: una fila citada no acredita la selección del paciente.
- La ingestión HMAC solo actúa sobre webhooks nuevos, no sobre sync histórico. Identificador externo + inbox + tabla de respuesta única por prompt evitan repetir acciones/ACK.
- Se exige snapshot aceptado, no invalidado, recibido después de la aceptación, dentro de 24 horas; webhook reciente (cinco minutos); paciente activo/verificado e inequívoco, propietario de la cita, teléfono actual y consentimiento vigentes. Para confirmar/cambiar: cita futura y activa, y `rowId` coincide con acción, notificación, índice y cita guardados.
- El menú numérico funciona solo con un único prompt aceptado no contestado e inequívoco; no adivina la cita. Los identificadores desconocidos se conservan en la conversación sin ejecutar acciones.
- `confirm` marca asistencia y limpia solicitud de cambio; `cambiar` marca solicitud y limpia confirmación. Las marcas son distintas del estado de reserva `confirmed`. Se registra metadata administrativa, nunca texto clínico.
- Las respuestas automáticas se encolan por el outbox existente únicamente si sus gates lo permiten. Registrar una selección autenticada no habilita envíos.

## Estado y límites

**NO PROBADA.** Por orden de Juan no se han ejecutado tests, lint, comprobación de tipos, build, E2E, auditorías ni capturas de una app arrancada. No hay Before/After: producirlo exigiría arrancar/ejercitar la UI, que no se ha hecho. No se han aplicado migraciones ni conectado a una BD.

Sin SSH, despliegue, conexión al n8n real, envío WhatsApp/correo ni modificación de secrets, gates o `NOTIFICATIONS_ENABLED`. El guard de origen Wawp sigue cerrado incondicionalmente. El sobre global del webhook y el objeto real de respuesta de lista siguen pendientes de verificación autorizada; tener los paths de selección no acredita la autenticación del origen.

Antes de una futura activación: autorización explícita de Juan, migración 011, revisión del contrato real del webhook/respuesta y de destinos/textos. Esta PR no hace ninguna de esas acciones.
