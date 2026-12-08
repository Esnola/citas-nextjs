# Fase2 — decisiones y módulos

## Base y alcance

Base: Fase1 final congelada, sin Git ni remoto. No PR y no despliegue. Delta de seguridad
del harness integrado, conservando helper y tests de preflight exactos de la base final.
Las migraciones001–004 no cambian. Se añade005, con citas/EXCLUDE, bloqueos, preferencias,
consentimiento, eventos, idempotencia y esquema de outbox/intentos/inbox/leases.
Los `PHASE1_*` de la entrega final se incorporan sin reescribir su contenido.

No se implementa CRUD administrativo completo, SSE ni n8n. Hay seams internos mínimos
probados para bloqueo multi-recurso, cambio de duración/desactivación/zona y alta manual
de un paciente existente verificado. Esa alta no implementa todavía alta de identidad nueva,
excepción sin canales ni elección explícita de recurso: corresponden a la fase administrativa.
`force` administrativo omite solo antelación, nunca pasado/horario/rejilla/horizonte/bloqueo/EXCLUDE.

## Módulos profundos

- `services/scheduling.ts`: disponibilidad, reserva, cancelación, sucesora, configuración,
  mutex y TTL idempotencia. `repositories/scheduling.ts` concentra lectura SQL/Zod.
- `services/time.ts`: expansión de reglas, instante UTC, etiquetas IANA y resolución DST.
- `services/notifications.ts`: snapshot mínimo, offsets canónicos, dedupe e invalidación.
- `services/profile.ts`: nombre/E.164/zona, preferencias y ledger append-only de aceptación.
- `services/api.ts`: manejo de errores saneado, tamaño máximo8192, Origin, DTO y cuotas DB.
  Route Handlers son adaptadores finos; no contienen lógica transaccional.

Todos los escritores de agenda adquieren `pg_advisory_xact_lock(731042,1)` en READ COMMITTED.
El reloj DB se obtiene después de adquirirlo. SQL EXCLUDE protege cita contra cita aunque
un escritor omita la precomprobación; bloqueo contra cita depende del protocolo único de Next.
Operación SQL de DBA fuera de aplicación debe respetar el mismo lock o mantenimiento.
Se evalúan todos los candidatos, equilibrados por carga del día local y UUID.
`23P01` revierte todo y reintenta en nueva transacción hasta3; timeout no se traduce a SLOT_TAKEN.

Reprogramar cancela la original/avisos y crea la sucesora/avisos en un único commit.
Misma hora es no-op; sucesor único. Una cancelación repetida no duplica eventos ni outbox.
Razón libre de cancelación se valida, pero no se conserva ni propaga en esta fase para no
crear un depósito clínico incidental. Notas de paciente y seguro solo en DTO del titular;
nunca ICS, payload de avisos, logs ni auditoría.

## Dependencias nuevas, exactas en lock

| Dependencia | Versión | Motivo |
|---|---|---|
| date-fns |4.4.0|Sumas de minutos/horas transcurridos, sin aritmética de offsets manual|
| @date-fns/tz |1.5.0|Presentación/instantes zonificados conservando IANA|
| libphonenumber-js |1.13.18|Validación internacional real y normalización E.164, metadata max|
| @js-temporal/polyfill |0.5.1|Adaptador explícito para gaps/folds y horizonte por días naturales|

Temporal **no es nativo ni se declara como tal**. date-fns/tz no ofrece una interface
de posibles instantes inequívoca para aceptar ambas ocurrencias y rechazar inexistentes.
El adaptador aislado usa disambiguation earlier/later + round-trip y transiciones de zona;
no calcula UTC offsets a mano. Apertura ambigua primera, cierre último; límite inexistente
resuelve al instante de transición posterior. Inicio inexistente se omite.
Duración transcurrida snapshot:30min por defecto; cambios posteriores no reinterpretan citas.

Sin cambios de versión a Next16.5.1/Auth5beta32/pgadapter1.11.3 ni al override Nodemailer.
No ORM, Redis, proveedor de DB externo, servicios, profesionales públicos ni buffers.

## Reserva y seguridad

- Mutaciones estrictas rechazan campos internos; DTO allowlist nunca spread de fila.
- Perfil exige email ya verificado; no cambia email/rol por payload.
- `/login` solo admite destinos locales concretos y conserva selección en sessionStorage,
  sin incluir datos clínicos. `/acceso` y `/cuenta` siguen como rutas seguras de compatibilidad.
- Canales de negocio disponibles por settings+preferencia+aceptación versionada;
  baja de proveedor no puede reactivarse desde PATCH perfil.
- Aviso booking-v1 es texto de preparación, **no privacidad aprobada ni validación legal**.
- Cuotas DB:disponibilidad60/min por IP; creación10/min usuario e IP. Sin proxy confiable,
  IP es cubo conservador compartido. Origin exacto, cookie Auth.js y no CORS abierto.
- Listado cursor HMAC ligado a paciente/filtros, límite1–100 y orden(inicio,id).
- ICS privado, UID estable, UTC, sin nombre/contacto/notas/seguro.

El gate `booking_enabled` es deliberadamente false en005 y los seeds no lo encienden.
Fase3 debe implementar dispatcher antes de abrirlo en real. Contactos fixture solo en tests.
El esquema de outbox está completo para Fase3; los permisos del dispatcher no constituyen
por sí solos un dispatcher ni una garantía exactly-once externa.


## Correcciones sobre el primer freeze

- H1/H2: lifecycle de fixtures cerrado por defecto sobre openTestDatabases F1.
  No pools/fixtures/cleanup escritos antes de validar ambas identidades reales.
  El launcher hijo también prueba ambos nombres antes de arrancar Next.
- H3: reprogramación conserva solo canales del snapshot aún autorizados bajo lock;
  ninguno conserva cita/outbox originales con422. No reactiva bajas ni avisos.
- Rutas canónicas `/reservar`, `/reservar/confirmacion/[id]` con guardas heredadas;
  calendario privado y login conservan titularidad. Alias históricos seguros.
- Frontera date-only del navegador aislada en `lib/calendar-date.ts` con Temporal
  polyfill ya declarado; sin nueva dependencia ni Date.setUTCDate manual.
