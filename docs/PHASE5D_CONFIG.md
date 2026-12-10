# Fase 5d — Ajustes y destinatarios del centro — NO PROBADO

Base `origin/main 775955e`. Código, docs y migración nueva 015.
**TODO NO PROBADO** por orden de Juan: sin tests, lint, tipos, build, E2E,
migración aplicada, arranque de la app, servidor, secretos ni envíos reales.

## Configuración

- Se retira el campo permanente «Zona IANA de clínica». La zona por defecto
  es **Europe/Madrid**. Un toggle «Personalizar zona horaria» muestra el input
  solo al activarlo. Desactivado, tanto UI como servidor usan Europe/Madrid.
  Una zona personalizada previamente guardada se muestra activada al cargar
  para no perderla silenciosamente. Se mantiene la validación de zonas y la
  regla existente que impide cambiarlas con citas futuras pendientes.
- Los campos usan una rejilla propia de Configuración: **1 columna** hasta
  639px, **2 columnas** desde 640px, **3 columnas** desde 1024px. No se cambia
  el diseño de formularios de otras pantallas.
- Recordatorios: un selector de **1–8 horas** y otro de **1–7 días**.
  La selección horaria por defecto es **2 horas**; la diaria, **1 día**.
  El servidor guarda la unión ordenada y sin duplicados de
  `[120, horas×60, días×1440]` minutos.
- Así se mantiene el recordatorio **obligatorio de 2 horas** del brief.
  Elegir 1 hora añade el de 1h, no elimina el de 2h; elegir 2 horas no lo
  duplica. La migración inmutable `015_config_reminder_hours.sql` baja solo
  el mínimo de la restricción original de 120 a 60 minutos. Conserva el check
  de 120 obligatorio, orden/unicidad y ausencia de nulos. No cambia 001–014.
- Para ajustes antiguos con varios offsets, la UI muestra la primera opción
  horaria adicional compatible (o 2h) y el primer día compatible (o 1 día).
  **Al guardar**, la lista se sustituye por esas dos selecciones más las 2h
  obligatorias. Los avisos ya encolados no se reprograman retrospectivamente.

## Centro, sin contactos de recepción

Se elimina la sección de contactos, sus acciones y campos de la API de Ajustes.
`clinic_contacts` deja de usarse en TODO el flujo de la aplicación:
solicitud de cambio, creación/reprogramación/cancelación, disponibilidad de
reservas, resumen diario e incidencias. No se crean nuevos avisos a contactos
extra; los pendientes antiguos con `clinic_contact_id` no se autorizan
(`reception_contacts_retired`) ni se redirigen. Se conservan tabla, referencias
y datos históricos para no romper trazabilidad.

Una función común obtiene siempre los destinatarios del centro:

- **WhatsApp:** teléfono internacional del centro ya configurado en Ajustes
  (`app_settings.clinic_phone`). Se mantiene su campo editable.
- **Email:** `CLINIC_NOTICE_EMAIL` del entorno del servidor, opcional,
  validado y normalizado a minúsculas. Se documenta vacío en `.env.example`.
  El correo de centro deja de mostrarse/editarse en Ajustes; `clinic_email`
  introducido en 014 permanece en BD por compatibilidad histórica, pero
  **no se usa ni se copia automáticamente al entorno**.

**WAWP_INSTANCE_ID no es un teléfono destinatario:** identifica la instancia
emisora del proveedor, es opaco y no permite inferir el número conectado.
No se transforma ese ID en chat ni se llama a Wawp para adivinarlo. Para recibir
en el número de esa misma instancia, configurar ese número internacional como
teléfono del centro. Sus credenciales no se muestran en Ajustes.

Los avisos nuevos llevan un marcador de destinatario del centro. Antes del
permiso de envío se vuelve a comparar contra teléfono actual/email del entorno;
si cambian o se retiran, no se autoriza el destino antiguo. No se recrean avisos
previos al añadir destinos nuevos. Cambiar el entorno requiere reiniciar la app
por el cache habitual de configuración.

## Seguridad y entrega

No se activan flags/canales/workflows, no se modifican allowlists ni se
sustituyen destinos. Con `NOTIFICATIONS_ENABLED=false`, **no sale email**;
WhatsApp solo sale a coincidencias exactas de `TEST_PHONE_ALLOWLIST`.
Se conservan outbox, dedupe, locks, permiso de un uso, presupuestos y
consentimiento del paciente. Los mensajes no añaden datos clínicos.
Se mantiene el transporte email n8n y WhatsApp directo Wawp de fase 5.

Para desplegar: aplicar 015 con el migrador, actualizar código y, si se desea
correo del centro, configurar de forma privada `CLINIC_NOTICE_EMAIL` y reiniciar.
No se ha tocado ningún `.env` real. Los requisitos del workflow y SMTP de 5c
siguen vigentes; este cambio no necesita otro export de n8n.

**Límites:** solo lectura/edición y revisión estática del diff. Sin capturas
Before/After, porque no se ha iniciado ni ejercitado la aplicación. Pendiente
de comprobación autorizada: layout en anchos reales, toggle/guardado/zonas,
migración, selector 1h+2h, destinatarios y revocación del outbox, n8n/Wawp.
