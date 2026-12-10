# Fase 5e — Sin teléfono en Ajustes y acceso admin — NO PROBADO

Base `origin/main cbdbe63`. Entrega local sin push ni despliegue.
**TODO NO PROBADO** por orden de Juan: sin tests, lint, tipos, build, E2E,
arranque de app, servidor, secretos, consulta autenticada a Wawp ni envíos.
No hace falta migración: no se cambia el esquema ni se modifican 001–015.

## WhatsApp del centro desde Wawp

Se han consultado únicamente las páginas públicas:

- https://api.wawp.net/en/docs/v2/session/info
- https://api.wawp.net/en/docs/v2/session/me

La documentación de info declara **POST `/v2/session/info`**, credenciales
`instance_id`/`access_token` admitidas en JSON y respuesta de éxito con
`status: "WORKING"` y `me.id: "<número>@c.us"`. También existe GET
`/v2/session/me`, pero no hace falta usar ambos.

Se implementa el resolver de info en servidor:

- Host/ruta fijos, sin redirecciones, timeout 3 segundos y respuesta máxima
  de 32 KiB. Credenciales en cuerpo JSON, **no en query/URL**.
- Solo acepta `WORKING` y `me.id` con número internacional numérico y sufijo
  exacto `@c.us`; convierte ese JID a E.164. No infiere de display name,
  instancia, números de paciente, `@lid` ni respuestas ambiguas.
- Sin logs de errores/payload/URL con tokens, sin cache persistente ni escritura
  del perfil o número en Ajustes/BD de configuración. No se expone en el admin.
- Si la instancia no está configurada, falla, no está conectada o no cumple el
  contrato, usa únicamente el respaldo explícito **`CLINIC_NOTICE_WHATSAPP`**
  del entorno, opcional y validado E.164. Si ambos faltan, no se inventa destino.
  El número de Wawp válido tiene prioridad sobre el respaldo.
- La resolución es de solo lectura: no arranca, reinicia ni cambia la sesión.
  No se ha hecho ninguna llamada real a este endpoint autenticado.

Se retira el teléfono de la UI y API de Ajustes; `clinic_phone` histórico ya
no decide destinos de avisos ni se actualiza desde esa pantalla. No se borra
el dato histórico ni el campo del DTO de detalle de cita que ya lo mostraba.
El email sigue siendo `CLINIC_NOTICE_EMAIL`, sin cambios.

**Persistencia técnica:** como exige el outbox existente, cada aviso conserva
su destinatario en `notifications.recipient` para dedupe, locks, allowlist,
auditoría y envío. No se guarda una segunda copia como configuración de
instancia. «Sin guardarlo» aquí significa no almacenar el perfil/número como
ajuste o caché persistente; no eliminar la trazabilidad necesaria del outbox.

Se vuelve a resolver antes de autorizar WhatsApp del centro: si no coincide
con el destinatario encolado, no se autoriza ni se redirige. Esto añade una
dependencia de lectura de Wawp (hasta 3s por resolución) a los flujos que
necesitan conocer el destino, incluidos disponibilidad/reserva y dispatch.
No hay polling ni resolución en el navegador.

Gates intactos: `NOTIFICATIONS_ENABLED=false` bloquea email y solo permite
WhatsApp a coincidencias exactas de `TEST_PHONE_ALLOWLIST`; resolver la propia
identidad **no habilita envíos**. Se conservan consentimiento, canal, outbox,
dedupe, presupuestos y permiso de un uso. No se añade ningún dato clínico.

## Ayudas de los cuatro campos

Se han leído `catalog`, `validateTiming`, `create`, `window` y `dto` en
`src/server/services/scheduling.ts`, además del guardado de Ajustes:

- **Duración global:** minutos que ocupa cada cita nueva; se persiste una copia
  al crear y las citas ya guardadas conservan su duración.
- **Antelación mínima:** minutos entre ahora y el inicio al reservar/reprogramar;
  `force` de alta manual permite omitir esa antelación, no reservar en el pasado.
- **Horizonte:** máximo de días desde ahora según la zona de clínica; también
  se controla en creación manual y reprogramación.
- **Ventana de cancelación:** horas de antelación exigidas al paciente para
  cancelar o reprogramar; el administrador no está sujeto a esa ventana.

Cada ayuda aparece justo bajo su input y enlazada mediante `aria-describedby`.

## Navegación pública

La cabecera incluye **Administración → `/admin`** solo cuando
`currentIdentity()` confirma en servidor sesión vigente de administrador activo
y verificado. No se decide el rol en cliente ni a partir de datos de cookie
obsoletos. Invitados y pacientes no ven el enlace. Los guards de `/admin`
siguen siendo necesarios y no cambian.

## Límites

Solo edición y revisión estática de código/diff, más lectura de docs públicas.
Sin capturas Before/After: no se ha iniciado ni ejercitado la aplicación.
Pendiente de comprobación autorizada: respuesta real de info con JSON en esta
instancia, número propio/respaldo, latencia, allowlist, navegación con cada rol,
accesibilidad y guardado de Ajustes. No afirmar entrega o despliegue verificados.
