# Fase 5c — Avisos de cambio al centro — NO PROBADO

Base: `main df83321`. Entrega local: código, migración 014 y export de dispatch.
**NO PROBADO** por orden de Juan. Sin tests, lint, tipos, build, E2E, migraciones,
servidor, lectura de secretos, importación n8n ni envíos reales.

## Destinatarios

- La solicitud de cambio (botón Cambiar o apertura del calendario) se encola al
  **WhatsApp del centro** configurado en `app_settings.clinic_phone`.
  Este campo y su edición ya existían; se explicita su uso en el admin.
- Si hay **Correo del centro** configurado, también se encola un email a
  `app_settings.clinic_email`. La nueva migración inmutable
  `014_clinic_notice_email.sql` añade ese campo nullable, inicialmente vacío.
  El admin lo permite editar y vaciar; valida formato/longitud y normaliza
  a minúsculas. No se infiere de correo de login, SMTP, reply-to ni contactos.
- No depende de que exista un registro `clinic_contacts` para el centro.
  Los contactos WhatsApp activos que ya usa el flujo de fase 5b se conservan
  como destinatarios adicionales. Si coinciden con el WhatsApp del centro,
  solo se encola un aviso a ese destino.
- Los correos de `clinic_contacts` no se añaden a este flujo: el email de
  solicitud de cambio es únicamente el correo configurado del centro.
- Un centro sin WhatsApp ni email puede seguir generando la solicitud
  administrativa, pero no se inventa destinatario ni se usa el del paciente.

## Outbox y seguridad

Se mantiene un evento por cita entre botón y enlace, con dedupe por
`change-request:<cita>:<canal>:<hash del destino>`. Los avisos tienen snapshot
administrativo idéntico en ambos canales: solicitud de cambio, nombre,
fecha y hora actuales en zona de clínica y teléfono. Máximo 999 caracteres;
sin datos clínicos.

Los avisos al centro se identifican en el payload persistido y el dispatcher
comprueba de nuevo el destino contra los ajustes actuales antes del permiso de
envío. Si se retira o cambia el teléfono/email, el aviso antiguo no se autoriza
(`clinic_contact_changed`); no se redirige ni se recrea automáticamente.
Los extras siguen sujetos a su registro de contacto activo.

No se cambian flags, cuotas, presupuestos, permisos, locks ni allowlist:
**con `NOTIFICATIONS_ENABLED=false`, TODO email permanece bloqueado**;
WhatsApp solo sale al destino exacto de `TEST_PHONE_ALLOWLIST`. Configurar el
correo o el teléfono no activa un canal ni habilita notificaciones globales.
Se siguen respetando `email_enabled`, `whatsapp_enabled`, consentimiento del
paciente para la acción inbound y los gates existentes del transporte.
No se rellenan configuraciones reales ni se envía nada desde la migración.

La idempotencia de fase 5b no se reinicia: solicitudes ya registradas antes de
configurar los destinos no se reenvían ni se completan retrospectivamente.
Esta entrega afecta a los avisos de **solicitud de cambio**; otros eventos
(alta, cancelación, incidencias, resumen) mantienen sus destinatarios previos.

## Email: actualizar el workflow existente al desplegar

Email sigue por n8n; WhatsApp sigue directo Next → Wawp. El protocolo anterior
rechazaba `change_requested` y snapshots `clinic_notice`, por lo que se ajustan:

- `automation/n8n/protocol.js.txt`;
- su copia embebida en `automation/n8n/citas-dispatch.json`.

El export se ha actualizado por sustitución estática del texto compartido,
sin ejecutar JS, el generador ni un build. Al desplegar, actualizar/importar
**citas-dispatch.json** conservando la configuración real/credenciales de n8n.
No se cambia su estado inactivo ni se habilita el nodo SMTP del export:
la configuración y autorización operativa de correo siguen siendo necesarias,
incluidos `CITAS_SMTP_15S_VERIFIED`, `CITAS_MESSAGE_TEMPLATES_ENABLED` y SMTP.
No habilitar correo real para comprobar este cambio sin autorización.

## Límites de entrega

Todo **NO PROBADO**: migración 014, edición y persistencia del admin, encolado
por ambos canales, revocación al cambiar ajustes, dedupe y entrega n8n/Wawp.
Solo revisión estática de código y diff. Sin capturas Before/After porque no se
ha arrancado ni ejercitado la app. Juan hace push, migración y despliegue.
