# Fase 5b — Botones de Crear cita — NO PROBADO

Base solicitada: `main 58ce588`. Código y migración nueva `013_wawp_create_buttons.sql`.
**NO PROBADO**: sin tests, lint, tipos, build, E2E, ejecución de migraciones ni
envíos reales, por orden de Juan. Sin acceso al servidor ni lectura de secretos.
No se ha hecho push, abierto PR ni desplegado.

## Comportamiento

- Crear cita · WhatsApp pasa a lista nativa Wawp con **Cambiar cita** (`cambiar`)
  y **Anular cita** (`anular`), sin Confirmar. Son las dos opciones de la lista
  bajo «Responder», no botones rápidos (se conserva el contrato Wawp de fase 5).
- 013 solo cambia la asignación de Crear en WhatsApp. Conserva cuerpo, asunto y
  configuración visual. Si compartía plantilla con otro evento, crea una copia
  para Crear; Modificar, Cancelar y correo no cambian sus opciones. Los snapshots
  ya encolados/enviados no se reescriben ni se reenvían.
- `{{manageUrl}}` de futuros avisos Crear/Modificar apunta directamente a
  `/mis-citas/[id]/reprogramar`, la pantalla existente con calendario. Cambiar
  responde al paciente con exactamente esa misma ruta absoluta, generada por la
  misma función, no con el texto estático configurable de la opción.
- La ruta existente **ya requiere sesión** (`requirePatient`). Se conserva esa
  protección y la propiedad de cita; no se añade login, token público ni bypass.
  Si no hay sesión, sigue siendo necesario el acceso habitual. Esta entrega no
  incorpora acceso público sin sesión.
- Al montarse la pantalla de reprogramación, un componente hace POST autenticado
  a `/api/v1/appointments/[id]/change-request`. No se escribe ni se avisa en GET
  ni por prefetch de Next. Se comprueba origen, identidad, propiedad, estado,
  plazo de cambios y cuota; si falla se muestra un aviso y se permite reintentar.
- Link y Cambiar registran la solicitud mediante la misma operación transaccional.
  `appointment_change_requests` tiene PK por cita: **una sola solicitud y aviso
  por cita**, incluso con recargas, varias pestañas, dos vías o reentregas.
  El aviso no reserva, cancela ni cambia fecha; la reserva actual se conserva.
- Cada contacto activo de clínica con canal WhatsApp y destino normalizado se
  encola como `clinic_notice` en el outbox, con `dedupe_key` por cita y teléfono.
  Mensaje administrativo: solicitud de cambio, nombre del paciente, fecha y hora
  actuales en zona de clínica (formato español), teléfono. Sin datos clínicos.
- Anular usa el mismo núcleo transaccional del servicio de cancelación HTTP:
  paciente propietario, estado, plazo configurado, invalidación de avisos,
  evento/auditoría y encolado normal de cancelación. No se abre otra transacción.
  La clínica recibe el aviso normal de cancelación; su WhatsApp incorpora nombre,
  fecha/hora y teléfono. Además se encola la respuesta conversacional al paciente;
  puede coexistir con la plantilla habitual de cancelación según sus canales.
- Rechazo por plazo u otra regla: no se modifica la cita ni se avisa de éxito;
  se contesta al paciente con el rechazo administrativo si sus gates lo permiten.
  El prompt queda consumido, sin repetir efectos por reentrega.
- Se conservan snapshot exacto/rowId, identidad inequívoca, consentimiento,
  ventana inbound y dedupe de fase 5. El editor ya admite `anular`.
- Todos los mensajes nuevos se validan a **999 caracteres máximo**. No se incluyen
  notas, tratamiento, seguro, historial ni otros datos clínicos.

## Seguridad y entrega

No cambia `NOTIFICATIONS_ENABLED`, `TEST_PHONE_ALLOWLIST`, permisos de canal,
consentimiento, presupuestos, locks, outbox ni autorización de envío. En modo
`NOTIFICATIONS_ENABLED=false`, solo salen WhatsApp a coincidencias exactas de la
allowlist, incluidos clínica y respuestas: nunca se sustituye un destino por un
teléfono de pruebas. Los demás destinos permanecen sujetos al dispatcher existente.
Los gates `CONVERSATION_REPLIES_ENABLED` y los de plantillas siguen vigentes.
Encolar un aviso no significa que haya sido entregado.

Juan aplica 013 con el migrador habitual y hace push/despliegue. No modificar
001–012. No habilitar envíos globales ni ampliar la allowlist para comprobarlo.

## Pendiente de comprobación autorizada — TODO NO PROBADO

Migración real (incluida asignación compartida), formulario/calendario y sesión,
POST y recargas idempotentes, webhook real de selección `anular`, reglas de plazo,
cancelación/avisos/rechazos, límites de longitud con plantillas personalizadas,
Wawp y la separación de destinos clínica/paciente bajo allowlist.
Sin capturas Before/After: no se ha iniciado ni ejercitado la aplicación.
