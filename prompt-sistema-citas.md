# PROMPT MAESTRO — Sistema de citas para clínica dental con recordatorios por WhatsApp

> **Cómo usar este prompt:** pégalo completo como primer mensaje en tu agente de coding (Claude Code, Codex, Cursor, etc.). Al final hay una sección de *Supuestos y preguntas abiertas*: si el agente necesita decidir algo que no está definido, debe asumir el valor por defecto indicado y dejarlo anotado en `docs/DECISIONS.md`, no bloquear el trabajo.

**TL;DR para el agente:** Next.js (App Router, TS) + **PostgreSQL autoalojado** (sin Supabase) + n8n self-hosted + Wawp para WhatsApp + nodos nativos de n8n para correo. El paciente elige **día y hora**, nunca profesional ni servicio. La cantidad de sillones se gestiona desde el panel de administración (`resources`); hoy hay uno, mañana pueden ser dos o más, y el sistema asigna el que esté libre sin preguntarle al paciente. Next.js es el único que escribe en la base de datos; n8n solo ejecuta envíos y reporta resultados mediante webhook firmado. La ausencia de solapamientos la garantiza una restricción `EXCLUDE` de Postgres por recurso, no un `SELECT` previo. Los avisos salen de una tabla outbox (`notifications`) reclamada con `FOR UPDATE SKIP LOCKED` y reintentada con backoff desde el servidor. Hay **una única duración global de cita** (30 min por defecto, configurable), sin catálogo de servicios y sin buffer entre pacientes. Todo en UTC, con la zona horaria de la clínica para calcular huecos. El recordatorio de 2 h es obligatorio. Entrega por fases, con pruebas de concurrencia, cambio de hora e idempotencia.

---

## 1. Rol y objetivo

Actúa como **tech lead full-stack sénior** responsable de llevar esta aplicación de cero a producción.

Tu objetivo es construir un **sistema de citas para una clínica dental**, con:

- reserva pública mobile-first donde el paciente elige **día y hora**,
- panel de administración con agenda diaria y semanal en tiempo real y gestión de sillones,
- capa de servidor que es la **única** que escribe en la base de datos,
- notificaciones desacopladas mediante **n8n self-hosted**, con **WhatsApp por Wawp** y **correo por nodos nativos de n8n**.

No quiero un prototipo desechable ni un mock: quiero código estructurado, tipado, probado y preparado para añadir un segundo sillón sin reescribir el núcleo.

---

## 2. Contexto del producto

### Qué es

Una aplicación web para una clínica dental donde un paciente pide una cita eligiendo **día y hora**, recibe confirmación inmediata por WhatsApp y/o correo electrónico, y recibe recordatorios automáticos antes de la cita (configurables entre varios días antes y **2 horas antes, que es obligatorio**). Puede cancelar o reprogramar sin llamar. La recepción administra la agenda, los horarios, los bloqueos y los sillones, y ve el historial de notificaciones.

### Decisiones de producto ya tomadas

1. **No hay selección de profesional.** El paciente nunca elige con quién ni dónde le atienden.
2. **No hay catálogo de servicios.** La cita es una cita; no se elige tipo de consulta ni duración.
3. **Una única duración global de cita**, configurable en el panel (30 min por defecto). Es un solo campo, no un servicio: el motor necesita saber cuánto ocupa cada cita para generar huecos.
4. **Sin buffer entre pacientes.** Las citas pueden ser consecutivas, una detrás de otra.
5. **Sillones gestionables desde el backend.** `resources` empieza con uno (`Sillón 1`) y el administrador puede añadir, renombrar o desactivar más. Si hay dos, el sistema puede aceptar dos citas a la misma hora y asigna el recurso libre automáticamente. El paciente nunca ve esta asignación.
6. **Avisos a la clínica por WhatsApp y correo**, con destinatarios gestionables desde el backend (`clinic_contacts`).

### Usuarios

| Rol | Necesita |
|---|---|
| **Paciente** (`patient`) | Pedir cita rápido, saber que ha quedado confirmada, ver sus citas, cancelar o reprogramar por su cuenta. |
| **Recepción / administrador** (`admin`) | Ver la agenda del día y de la semana en tiempo real, cargar citas manualmente, bloquear horarios, gestionar sillones y saber qué mensajes se han enviado y cuáles han fallado. |
| **Sistema** | Evitar solapamientos por recurso, calcular recordatorios con zona horaria, reintentar envíos fallidos y dejar trazabilidad. |

### Objetivos del usuario

1. "Quiero pedir mi cita desde el móvil en menos de 60 segundos."
2. "Quiero que al paciente no se le olvide: avísale 7 días, 24 h y 2 h antes."
3. "Si el paciente cancela, quiero enterarme al instante en recepción."
4. "Quiero ver la semana de la clínica de un vistazo y bloquear un festivo en dos clics."
5. "Si WhatsApp falla, que se reintente solo y que yo pueda verlo."
6. "Si sumamos un segundo sillón, quiero configurarlo sin tocar código."

---

## 3. Alcance

### Dentro del alcance (v1)

- Reserva con selección de **día y hora**. Sin servicio, sin profesional.
- Validación de disponibilidad **en tiempo real y sin solapamientos**, incluso con peticiones concurrentes y varios recursos.
- Confirmación inmediata al paciente por el canal elegido (WhatsApp y/o correo).
- Recordatorios configurables (por defecto: 7 días, 24 h y 2 h antes; el de 2 h es obligatorio y no se puede desactivar).
- Cancelación y reprogramación self-service con aviso automático a la clínica.
- Panel de administración con agenda **diaria y semanal en tiempo real**.
- CRUD de sillones y de sus horarios semanales (con corte de mediodía).
- Bloqueos puntuales por recurso (festivos, vacaciones, imprevistos).
- Historial de citas por paciente e historial de notificaciones con estado y reintentos.
- Autenticación mínima con dos roles: `patient` y `admin`.
- Reintentos automáticos con backoff ante fallos de envío.
- Auditoría básica de cambios de estado.

### Fuera del alcance (v1, no lo construyas salvo petición expresa)

- Catálogo de servicios, tipos de consulta o duraciones por servicio.
- Buffer entre pacientes.
- Selección de profesional por parte del paciente.
- Historia clínica, diagnósticos, odontograma, presupuestos o tratamientos.
- Pagos, señal o facturación.
- Validación de seguro dental contra un listado de la aseguradora (solo se guarda el dato si el paciente lo indica).
- App nativa. La PWA instalable queda como mejora posterior; las notificaciones push con FCM son v2.
- Chatbot conversacional con IA.
- Multi-tenant SaaS (varias clínicas con aislamiento total).
- Sincronización con Google Calendar / Outlook.
- Listas de espera o reservas grupales.

---

## 4. Stack obligatorio

| Capa | Tecnología |
|---|---|
| Frontend + Backend | **Next.js, última versión estable** (App Router, React Server Components, TypeScript estricto). No usar canary ni betas. |
| Base de datos | **PostgreSQL 15+ autoalojado** en el servidor del cliente. Acceso con `pg` (pool). Migraciones SQL versionadas. Sin Supabase, sin ORM. |
| Autenticación | **Auth.js v5** con `@auth/pg-adapter` y proveedor **Nodemailer** (enlace mágico por correo). Sesiones en base de datos. |
| Automatización | **n8n self-hosted** como motor de workflows y planificador auxiliar. |
| WhatsApp | **Wawp** (`https://wawp.net`, API `https://api.wawp.net/v2`), mediante el nodo comunitario `@wawp/n8n-nodes-wawp` o un nodo HTTP. |
| Correo de negocio | **Nodos nativos de n8n** (Gmail / SMTP / Send Email). |
| Estilos / UI | Tailwind CSS + shadcn/ui + lucide-react. Mobile-first. |
| Validación | Zod. |
| Fechas | `date-fns` + `@date-fns/tz` (o `Temporal` si está estable en el entorno de ejecución). Nunca aritmética manual de fechas. |
| Pruebas | Vitest (unitarias), Playwright (E2E) y pruebas de integración contra un Postgres local en Docker. |
| Gestor de paquetes | pnpm. |

**Reglas duras:**

- No crear un servicio de mensajería propio; no usar Baileys, `whatsapp-web.js`, scraping ni automatización no oficial de WhatsApp. Wawp envía; n8n orquesta; Next.js dispara y registra.
- No añadir Supabase, Prisma ni un ORM: SQL explícito con `pg` y repositorios tipados con Zod.
- No añadir un catálogo de servicios ni buffers.

### 4.1 Requisitos de PostgreSQL autoalojado

- PostgreSQL **15 o superior**, con `btree_gist` y `pgcrypto` disponibles.
- Base de datos `citas`, usuario de migraciones (`citas_migrator`, propietario del esquema) y usuario de aplicación (`citas_app`, solo DML). La aplicación **nunca** se conecta con superusuario.
- Puerto 5432 **no expuesto a internet**. Acceso por red privada o túnel. Si la aplicación y la base de datos no están en la misma máquina, exigir TLS (`sslmode=require`).
- Zona horaria del servidor configurada; la aplicación, en cualquier caso, guarda y calcula todo en UTC.
- Pool con límites (`max` 10–20, `idleTimeoutMillis`, `connectionTimeoutMillis`, `statement_timeout` de 10 s para las consultas de la aplicación).
- Copias de seguridad: `pg_dump` diario + retención y **prueba de restauración** documentada. Si es posible, WAL archiving para PITR.
- Monitorización de disco, conexiones y consultas lentas (`pg_stat_statements`).
- Actualizaciones planificadas, nunca automáticas en horario de atención.

---

## 5. Arquitectura y principios no negociables

```
┌──────────────────────────────┐          ┌────────────────────────────┐
│  Next.js (App Router)        │  POST    │  n8n (self-hosted)         │
│  UI + API + cron dispatcher  │ ───────▶ │  workflows de envío        │
│  ÚNICA capa que escribe DB   │ ◀─────── │  Wawp + correo + reintentos│
└──────────────┬───────────────┘  callback└──────────────┬─────────────┘
               │ pg Pool                                 │ HTTPS
               ▼                                         ▼
┌──────────────────────────────┐          ┌────────────────────────────┐
│ PostgreSQL autoalojado       │          │ Wawp API / SMTP / Gmail    │
│ restricciones · LISTEN/NOTIFY│          └────────────────────────────┘
└──────────────────────────────┘
```

1. **Next.js es el único que escribe en las tablas de negocio.** n8n nunca hace `INSERT/UPDATE` directo sobre `appointments`, `notifications`, etc. Si n8n necesita reportar un resultado, lo hace por HTTP a un endpoint interno autenticado con HMAC.
2. **Patrón outbox.** Al confirmar, cancelar o reprogramar una cita, el servidor inserta filas en `notifications` dentro de la misma transacción. Un dispatcher las reclama y las envía a n8n. Si n8n está caído, no se pierde nada.
3. **At-least-once con idempotencia.** Cada notificación tiene una `dedupe_key` única. Reintentar nunca debe duplicar un mensaje ya enviado.
4. **La base de datos impone la regla de no solapamiento.** Restricción de exclusión con `tstzrange` por `resource_id`. No confíes solo en un `SELECT` previo: dos peticiones simultáneas pueden pasar la comprobación. La restricción es la garantía final; el servidor traduce la violación a `409 SLOT_TAKEN` o reintenta con otro recurso libre.
5. **Todo en UTC en la base de datos, todo con zona horaria explícita en la UI.** Guardar `timestamptz`; calcular huecos en la zona horaria de la clínica; mostrar en la zona horaria del paciente con aviso claro.
6. **Adaptadores, no acoplamiento.** El canal de notificación es un enum (`whatsapp`, `email`, `push`). Añadir un canal no debe tocar la lógica de citas.
7. **Secretos solo en el servidor.** `DATABASE_URL`, `AUTH_SECRET` y las credenciales de Wawp nunca llegan al cliente. Las credenciales de Wawp viven en n8n, no en Next.js.
8. **Español de España (es-ES) en la UI, inglés en el código.** Fechas en formato local, hora en formato 24 h.
9. **Recursos invisibles para el paciente.** `resources` es una decisión operativa del backend; la UI pública no lo muestra ni lo menciona.
10. **Sin RLS.** La autorización se hace en los servicios del servidor. RLS no aporta nada si el cliente nunca habla directamente con la base de datos. Cada consulta de paciente se filtra por `user.id`; cada ruta de administración verifica el rol.

---

## 6. Modelo de datos

Migraciones SQL puras en `db/migrations/`, aplicadas por un runner propio (`pnpm db:migrate`) que registra versiones en `schema_migrations` y ejecuta cada archivo dentro de una transacción. Sin ORM.

### 6.1 Enums

```sql
create extension if not exists btree_gist;
create extension if not exists pgcrypto;

create type user_role as enum ('patient', 'admin');
create type appointment_status as enum ('confirmed', 'cancelled', 'completed', 'no_show');
create type notification_channel as enum ('whatsapp', 'email', 'push');
create type notification_kind as enum (
  'booking_confirmation', 'reminder', 'cancellation', 'reschedule', 'clinic_alert'
);
create type notification_status as enum (
  'pending', 'sending', 'sent', 'failed', 'cancelled', 'skipped'
);
```

### 6.2 Auth.js (esquema del adaptador oficial + columnas propias)

```sql
create table users (
  id serial primary key,
  name varchar(255),
  email varchar(255) unique not null,
  "emailVerified" timestamptz,
  image text,
  role user_role not null default 'patient',
  phone_e164 text,
  timezone text not null default 'Europe/Madrid',
  created_at timestamptz not null default now()
);

create table accounts (
  id serial primary key,
  "userId" integer not null references users(id) on delete cascade,
  type varchar(255) not null,
  provider varchar(255) not null,
  "providerAccountId" varchar(255) not null,
  refresh_token text,
  access_token text,
  expires_at bigint,
  id_token text,
  scope text,
  session_state text,
  token_type text
);

create table sessions (
  id serial primary key,
  "userId" integer not null references users(id) on delete cascade,
  expires timestamptz not null,
  "sessionToken" varchar(255) not null unique
);

create table verification_token (
  identifier text not null,
  expires timestamptz not null,
  token text not null,
  primary key (identifier, token)
);
```

> El adaptador `@auth/pg-adapter` espera exactamente estos nombres de tabla y columna. Amplía `users` con `role`, `phone_e164`, `timezone` y `created_at`; el adaptador selecciona `*` y esas columnas viajan al callback de sesión. Aumenta los tipos de `next-auth` en `src/types/next-auth.d.ts` para que `session.user.role` esté tipado.

### 6.3 Tablas de negocio

```sql
-- Recurso reservable: sillón / profesional. Hoy uno; el administrador puede añadir más.
create table resources (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Horario semanal recurrente, en hora local de la clínica.
-- Se permiten varias filas por día para cubrir el corte de mediodía.
create table availability_rules (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references resources(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = domingo
  start_time time not null,
  end_time time not null,
  active boolean not null default true,
  check (end_time > start_time)
);

create index availability_rules_resource_idx on availability_rules (resource_id, weekday);

-- Bloqueos puntuales: festivos, vacaciones, formación, imprevistos
create table time_off (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references resources(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  created_by integer references users(id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create index time_off_range_idx on time_off (resource_id, starts_at);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references resources(id),
  patient_id integer not null references users(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  -- Copia de la duración global en el momento de reservar.
  duration_minutes smallint not null check (duration_minutes between 5 and 480),
  status appointment_status not null default 'confirmed',
  patient_timezone text not null default 'Europe/Madrid',
  patient_notes text,
  admin_notes text,
  is_first_visit boolean not null default false,
  insurance_provider text,
  rescheduled_from uuid references appointments(id),
  cancel_reason text,
  cancelled_by integer references users(id),
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  constraint appointments_no_overlap exclude using gist (
    resource_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status = 'confirmed')
);

create index appointments_patient_idx on appointments (patient_id, starts_at desc);
create index appointments_resource_range_idx on appointments (resource_id, starts_at);
create index appointments_status_idx on appointments (status);

create table appointment_events (
  id bigserial primary key,
  appointment_id uuid not null references appointments(id) on delete cascade,
  event_type text not null, -- created | rescheduled | cancelled | completed | no_show | notification_failed
  actor_id integer references users(id),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Contactos de la clínica que reciben avisos (recepción, dirección, etc.)
create table clinic_contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  channel notification_channel not null check (channel in ('whatsapp', 'email')),
  value text not null, -- E.164 para whatsapp, correo para email
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references appointments(id) on delete cascade,
  kind notification_kind not null,
  channel notification_channel not null,
  recipient text not null,
  template text not null,
  payload jsonb not null default '{}'::jsonb,
  scheduled_for timestamptz not null,
  status notification_status not null default 'pending',
  attempts smallint not null default 0,
  max_attempts smallint not null default 5,
  next_attempt_at timestamptz,
  locked_at timestamptz,
  lock_token uuid,
  sent_at timestamptz,
  external_message_id text,
  last_error text,
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index notifications_due_idx
  on notifications (scheduled_for)
  where status in ('pending', 'failed');

create table notification_attempts (
  id bigserial primary key,
  notification_id uuid not null references notifications(id) on delete cascade,
  attempt_no smallint not null,
  channel notification_channel not null,
  request jsonb,
  response jsonb,
  status text not null, -- sent | failed | skipped
  error_code text,
  error_message text,
  created_at timestamptz not null default now()
);

create table app_settings (
  id integer primary key default 1 check (id = 1),
  clinic_name text not null default 'Clínica Dental',
  address text,
  phone_e164 text,
  timezone text not null default 'Europe/Madrid',
  appointment_duration_minutes smallint not null default 30
    check (appointment_duration_minutes between 5 and 480),
  reminder_offsets_minutes integer[] not null default '{10080,1440,120}',
  min_notice_minutes integer not null default 120,
  max_horizon_days integer not null default 60,
  cancellation_window_hours integer not null default 24,
  whatsapp_enabled boolean not null default true,
  email_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
```

### 6.4 Reglas de datos

- `appointments.starts_at`/`ends_at`: UTC. `ends_at = starts_at + app_settings.appointment_duration_minutes`, calculado en el servidor y guardado junto con `duration_minutes`.
- **Sin buffer.** Una cita de 09:00 a 09:30 permite otra a las 09:30.
- **Varios recursos = capacidad múltiple.** Con dos recursos activos, el mismo horario puede tener dos citas (una por recurso), nunca dos en el mismo recurso.
- Una cita reprogramada: se crea una **cita nueva** con `rescheduled_from = old.id`; la anterior pasa a `cancelled` con `cancel_reason = 'rescheduled'`. El historial queda explícito y el hueco anterior se libera.
- `notifications.dedupe_key` = `"{appointment_id}:{kind}:{channel}:{recipient}:{offset_minutes|'now'}"`.
- `app_settings` es un singleton: datos iniciales con `id = 1`.
- `resources`: datos iniciales con `Sillón 1`. El administrador puede crear más o desactivarlos (nunca borrar uno con citas: `active = false`).
- `clinic_contacts`: datos iniciales con el WhatsApp y el correo de recepción.
- `updated_at` con un trigger genérico.
- `pg_notify` en cambios de `appointments` para la agenda en vivo (ver 6.6).

### 6.5 Autorización (sin RLS)

- Toda mutación pasa por Route Handlers o Server Actions; ningún cliente escribe SQL.
- El repositorio de citas del paciente siempre filtra por `session.user.id`.
- Toda ruta `/api/v1/admin/*` y toda página `/admin/*` verifica `role === 'admin'` en el servidor. El middleware es una ayuda, no la única defensa.
- `citas_app` solo tiene DML; no puede crear ni alterar tablas. Las migraciones se ejecutan con `citas_migrator`.
- Pruebas de autorización obligatorias: el paciente A no puede leer ni cancelar la cita del paciente B; un paciente no puede llamar a endpoints de administración.

### 6.6 Tiempo real

Para la agenda de administración, usar **SSE + `LISTEN/NOTIFY`**:

```sql
create or replace function notify_appointments_change()
returns trigger
language plpgsql
as $$
begin
  perform pg_notify(
    'appointments_changed',
    json_build_object(
      'op', TG_OP,
      'id', coalesce(NEW.id, OLD.id),
      'resourceId', coalesce(NEW.resource_id, OLD.resource_id)
    )::text
  );
  return coalesce(NEW, OLD);
end;
$$;

create trigger appointments_notify
after insert or update or delete on appointments
for each row execute function notify_appointments_change();
```

- `src/lib/realtime.ts`: un `pg.Client` dedicado (singleton global para sobrevivir al hot reload) que hace `LISTEN appointments_changed` y emite eventos a un `EventEmitter`.
- `GET /api/v1/admin/agenda/stream` (SSE): se suscribe, envía un latido cada 25 s y cierra al abortar la petición. El cliente, al recibir un evento, **vuelve a pedir el rango visible**; no apliques diferencias parciales.
- Alternativa: si el SSE falla, SWR con `refreshInterval: 15000`. La agenda debe funcionar igual.
- Requiere un servidor Node persistente (autoalojado), no serverless.

---

## 7. Motor de disponibilidad

### Algoritmo (`src/lib/availability/`)

Entrada: rango de fechas, zona horaria del paciente.

1. Leer `app_settings` (duración global, `min_notice_minutes`, `max_horizon_days`).
2. Obtener los `resources` activos y sus `availability_rules` activas.
3. Para cada recurso y cada día del rango, en la **zona horaria de la clínica**, generar huecos desde `start_time` avanzando de `appointment_duration_minutes` en `appointment_duration_minutes`, mientras `slot_start + duration <= end_time`.
4. Por recurso, descartar huecos que se solapen con `time_off` o con `appointments` en estado `confirmed`.
5. Unir los huecos de todos los recursos: un horario está disponible si **al menos un recurso** lo tiene libre.
6. Descartar horarios que empiecen antes de `now() + min_notice_minutes` o después de `now() + max_horizon_days`.
7. Devolver `startUtc`, `endUtc`, `labelLocal` y `clinicTimezone`, sin repetir horarios.

### Reglas de negocio

- **Una agenda por recurso, una cita por rango y recurso.** No hay sobreventa dentro del mismo recurso.
- **Capacidad = número de recursos activos libres.** Con dos sillones, las 10:00 pueden venderse dos veces; la tercera recibe `409`.
- El corte de mediodía se modela con **dos reglas** para el mismo día de la semana (p. ej. 09:00–13:00 y 15:00–19:00). No crear una regla con un hueco.
- Sin buffer: el hueco siguiente empieza exactamente al terminar el anterior.
- Los festivos y las vacaciones se cargan como `time_off` del recurso; si se bloquean todos los recursos, el día desaparece.
- Cambiar la duración global afecta **solo a citas nuevas**; las existentes conservan su `duration_minutes`.
- Los cambios de horario no afectan a citas ya confirmadas: la recepción las reprograma o cancela explícitamente.
- Zona horaria: el cambio de hora se resuelve con la librería, nunca sumando horas fijas. Añade una prueba con una zona horaria que tenga cambio de hora (p. ej. `Europe/Madrid` en marzo y octubre) además de `America/New_York`.
- El administrador puede saltarse `min_notice_minutes` (`force: true`), pero **nunca** la restricción de no solapamiento.

### Asignación de recurso al reservar

1. Preparar la lista de recursos activos que:
   - tienen una regla que cubre el horario,
   - no tienen `time_off` en ese rango,
   - no tienen una cita `confirmed` que se solape.
2. Ordenar por número de citas confirmadas ese día (equilibrado) y después por `id`.
3. Intentar insertar en el primero. Si Postgres devuelve `23P01`, reintentar con el siguiente (máximo 3 intentos, en transacciones separadas).
4. Si ninguno acepta → `409 SLOT_TAKEN`.

### Flujo de reserva (transacción)

1. Autenticar al paciente.
2. Validar el payload con Zod (fecha ISO, zona horaria IANA válida, teléfono E.164).
3. Calcular `ends_at` y `duration_minutes` en el servidor. **Nunca** confiar en un `ends_at` enviado por el cliente.
4. Elegir recurso según el algoritmo anterior.
5. En una transacción:
   - insertar `appointments` (si hay solapamiento, la restricción lanza `23P01`),
   - insertar `notifications` (confirmación + recordatorios + aviso a la clínica),
   - insertar `appointment_events`.
6. Después del commit: disparar el dispatcher (fire-and-forget) y devolver `201` con la cita y el resumen (sin exponer el recurso al paciente).

**Pruebas obligatorias:**

- 1 recurso, 10 peticiones concurrentes al mismo hueco → exactamente 1 `201` y 9 `409`.
- 2 recursos, 10 peticiones concurrentes al mismo hueco → exactamente 2 `201` y 8 `409`.
- Dos citas consecutivas (09:00–09:30 y 09:30–10:00) se aceptan.
- Un recurso con `time_off` no ofrece huecos; si el otro está libre, el horario sigue disponible.

---

## 8. API

Route Handlers bajo `/api/v1`, validación con Zod y respuestas JSON tipadas. Errores con formato único:

```json
{ "error": { "code": "SLOT_TAKEN", "message": "Ese horario se acaba de ocupar.", "details": {} } }
```

Códigos: `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `SLOT_TAKEN`, `SLOT_UNAVAILABLE`, `OUTSIDE_BUSINESS_HOURS`, `TOO_SOON`, `HORIZON_EXCEEDED`, `CANCELLATION_WINDOW_PASSED`, `RATE_LIMITED`, `UPSTREAM_ERROR`, `INTERNAL`.

| Método | Ruta | Autenticación | Propósito |
|---|---|---|---|
| GET | `/api/v1/availability` | pública | Huecos libres. Query: `from`, `to`, `tz`. |
| POST | `/api/v1/appointments` | patient | Crear cita. Body: `startsAt`, `tz`, `notes?`, `channels[]`, `isFirstVisit?`, `insuranceProvider?`. |
| GET | `/api/v1/me/appointments` | patient | Citas activas e historial del paciente. |
| GET | `/api/v1/appointments/:id` | patient/admin | Detalle (el paciente ve todo menos el recurso). |
| POST | `/api/v1/appointments/:id/cancel` | patient/admin | Cancelar. Body: `reason?`. |
| POST | `/api/v1/appointments/:id/reschedule` | patient/admin | Reprogramar. Body: `startsAt`, `tz`. Devuelve la cita nueva. |
| GET | `/api/v1/admin/appointments` | admin | Rango + filtros (`status`, `q`, `resourceId`, `includeTaken`). |
| POST | `/api/v1/admin/appointments` | admin | Alta manual (`force: true`, `resourceId?`). |
| GET | `/api/v1/admin/agenda/stream` | admin | SSE de cambios. |
| GET | `/api/v1/admin/resources` | admin | Listar sillones. |
| POST | `/api/v1/admin/resources` | admin | Crear sillón. |
| PUT/DELETE | `/api/v1/admin/resources/:id` | admin | Renombrar, activar o desactivar (borrado lógico). |
| GET/PUT | `/api/v1/admin/availability` | admin | Reglas semanales por recurso. |
| GET/POST/DELETE | `/api/v1/admin/time-off` | admin | Bloqueos por recurso. |
| GET | `/api/v1/admin/patients` | admin | Búsqueda por nombre, teléfono o correo. |
| GET | `/api/v1/admin/patients/:id` | admin | Ficha + historial de citas. |
| GET | `/api/v1/admin/notifications` | admin | Historial con filtros y paginación. |
| POST | `/api/v1/admin/notifications/:id/retry` | admin | Reencolar una notificación fallida. |
| GET/PUT | `/api/v1/admin/settings` | admin | Configuración + contactos de la clínica. |
| POST | `/api/internal/notifications/:id/result` | HMAC n8n | Callback con el resultado del envío. |
| POST | `/api/internal/whatsapp/inbound` | HMAC n8n | Mensajes entrantes (opt-out, confirmaciones). |
| GET | `/api/cron/dispatch` | `CRON_SECRET` | Reclama y despacha notificaciones vencidas. |
| GET | `/api/health` | pública | Estado de la base de datos y de la última ejecución del dispatcher. |

Notas:

- `GET /availability` debe ser rápido (<300 ms con datos de un mes). Guardar reglas y ajustes en caché por petición.
- Paginación por cursor en los listados de administración.
- Limitación de peticiones en `POST /appointments` y en endpoints internos (p. ej. 10 peticiones/minuto por IP y usuario).
- Idempotencia de creación: aceptar la cabecera `Idempotency-Key` opcional; si se repite, devolver la misma cita.
- Un paciente solo puede cancelar o reprogramar hasta `cancellation_window_hours` antes; el administrador puede siempre. Si está dentro de la ventana, `409 CANCELLATION_WINDOW_PASSED` con un mensaje que invita a llamar a la clínica.
- La respuesta pública **nunca** incluye `resourceId`, `resource` ni la cantidad de sillones.

### Contrato de ejemplo

```json
// POST /api/v1/appointments
{
  "startsAt": "2026-12-15T13:30:00.000Z",
  "tz": "Europe/Madrid",
  "notes": "Me duele una muela",
  "channels": ["whatsapp", "email"],
  "isFirstVisit": true,
  "insuranceProvider": "Adeslas"
}

// 201
{
  "appointment": {
    "id": "uuid",
    "startsAt": "2026-12-15T13:30:00.000Z",
    "endsAt": "2026-12-15T14:00:00.000Z",
    "status": "confirmed",
    "clinic": { "name": "Clínica Dental Sonrisa", "address": "Calle Mayor 12, 28013 Madrid" }
  },
  "notifications": [
    { "id": "uuid", "channel": "whatsapp", "kind": "booking_confirmation", "scheduledFor": "2026-12-08T21:00:00.000Z" }
  ]
}
```

---

## 9. Motor de recordatorios

### Ciclo de vida

```
cita confirmada
  ├─ notificación inmediata al paciente (WhatsApp + correo según preferencia)
  ├─ aviso inmediato a la clínica (cada clinic_contact activo)
  └─ recordatorios: 7d, 24h, 2h antes (según app_settings.reminder_offsets_minutes)

reprogramación
  ├─ cancelar notificaciones pendientes de la cita anterior (status = cancelled)
  ├─ crear cita nueva + eventos
  └─ confirmación inmediata + nuevos recordatorios + aviso a la clínica

cancelación
  ├─ cancelar notificaciones pendientes
  ├─ aviso inmediato al paciente
  └─ aviso inmediato a la clínica
```

### Reglas

- Offsets configurables desde la UI de administración (mínimo 2 h, máximo 14 días). El offset de **120 minutos es obligatorio**: la UI no permite borrarlo y el servidor lo reinyecta si falta.
- Si al crear la cita un offset ya ha pasado (p. ej. cita en 3 h y offset de 24 h), **no** se crea esa notificación. La de 2 h sí se crea si la cita está a más de `min_notice_minutes`.
- Una cita cancelada no genera recordatorios.
- `min_notice_minutes` (120 por defecto) impide reservar sobre la hora.
- `scheduled_for` se calcula en UTC: `starts_at - offset`.
- Reprogramar recalcula todo desde cero; nunca reutilices filas de notificación de la cita anterior.
- Los avisos a la clínica usan `clinic_contacts` (uno o varios destinatarios, WhatsApp o correo). No codificar teléfonos a mano.

### Dispatcher

`GET /api/cron/dispatch` se ejecuta cada minuto (cron del host o temporizador de systemd; documenta las opciones). Reclama hasta 25 filas con `FOR UPDATE SKIP LOCKED` para evitar envíos duplicados entre instancias.

```sql
update notifications
set status = 'sending',
    locked_at = now(),
    lock_token = gen_random_uuid(),
    attempts = attempts + 1,
    updated_at = now()
where id in (
  select id from notifications
  where status in ('pending', 'failed')
    and scheduled_for <= now()
    and (next_attempt_at is null or next_attempt_at <= now())
  order by scheduled_for
  limit 25
  for update skip locked
)
returning *;
```

Por cada fila reclamada, `POST` al webhook de n8n con:

```json
{
  "notificationId": "uuid",
  "attempt": 1,
  "channel": "whatsapp",
  "recipient": "34600123456",
  "kind": "reminder",
  "template": "reminder_24h",
  "variables": {
    "patientName": "Juan",
    "clinicName": "Clínica Dental Sonrisa",
    "clinicAddress": "Calle Mayor 12, 28013 Madrid",
    "dateLabel": "lunes 15 de diciembre",
    "timeLabel": "10:30",
    "timezone": "Europe/Madrid",
    "appointmentId": "uuid",
    "manageUrl": "https://citas.clinica.es/mis-citas/uuid"
  }
}
```

Firmar con `x-citas-signature: sha256=<hmac>` usando `N8N_WEBHOOK_SECRET` sobre el cuerpo en bruto.

### Callback con el resultado

n8n llama a `POST /api/internal/notifications/:id/result` con:

```json
{
  "status": "sent",
  "externalMessageId": "true_34600123456@c.us_ABC123",
  "errorCode": null,
  "errorMessage": null,
  "retryable": false
}
```

- Validar HMAC (`N8N_CALLBACK_SECRET`), timestamp y ventana anti-replay de 5 minutos.
- Verificar `lock_token` si se envía, para no aceptar callbacks antiguos.
- `sent` → `status = sent`, `sent_at = now()`.
- `failed` + `retryable` → `status = failed`, backoff `[1m, 5m, 15m, 60m, 6h]`, `next_attempt_at`.
- `failed` + no reintentable, o `attempts >= max_attempts` → `failed` definitivo + alerta al administrador.
- `skipped` (opt-out, número inválido) → `skipped`, sin reintento.
- Cada resultado inserta una fila en `notification_attempts` (nunca sobrescribir el historial).
- El callback debe ser **idempotente**: si llega dos veces el mismo resultado, no dupliques ni reviertas un `sent`.

### Reintentos

- Política del servidor, no del nodo de n8n. n8n ejecuta **un intento por invocación** y reporta.
- Reintentar solo errores transitorios: `429`, `5xx`, timeout, `proxy_error`.
- No reintentar `invalid_chat_id`, `invalid_access_token`, `blocked_number`, `unsubscribed_number`: marcar y alertar.
- Si el dispatcher se cae a mitad de un envío, un *sweeper* cada 10 minutos libera filas en `sending` con `locked_at < now() - interval '15 minutes'` y las vuelve a `pending` (siempre que no exista un `sent` en `notification_attempts`).
- La UI de administración muestra: pendientes, enviadas, fallidas, reintentos restantes y último error. Botón "Reintentar" para las fallidas definitivas.

---

## 10. n8n

### Workflows a entregar (JSON exportado en `automation/n8n/`)

1. **`citas-dispatch.json`** — Webhook `POST /webhook/citas/dispatch`.
   - Valida la firma en un nodo Code.
   - `Switch` por `channel`.
   - **WhatsApp:** nodo `@wawp/n8n-nodes-wawp` (o HTTP Request a `https://api.wawp.net/v2/send/text`).
   - **Correo:** nodo nativo Gmail o Send Email/SMTP.
   - `HTTP Request` al callback de Next.js, tanto en la rama de éxito como en la de error.
   - `Settings → Error Workflow` apuntando al workflow de alertas.
2. **`citas-inbound.json`** — Trigger de Wawp (webhook de mensajes entrantes).
   - Reenvía a `/api/internal/whatsapp/inbound` con HMAC.
   - Responde al paciente con un texto simple según la intención (`CONFIRMO`, `CANCELAR`, `BAJA`, `ALTA`).
3. **`citas-daily-digest.json`** — Cron a las 8:00 (zona horaria de la clínica).
   - Pide a Next.js el resumen del día (`/api/internal/digest`) y lo envía a la clínica por WhatsApp o correo.
4. **`citas-alerts.json`** — Error workflow: avisa a la clínica cuando falla un workflow.

### Reglas

- Credenciales de Wawp y correo **solo** en n8n (Credentials), nunca en el repositorio ni en el frontend.
- El workflow no decide reglas de negocio: recibe `template` + `variables`, renderiza y envía.
- Las plantillas pueden vivir en n8n o pedirse a Next.js; elige una opción y documéntala. Recomendado: n8n, para que la clínica pueda editarlas sin despliegue.
- Usar `message_type` de Wawp: `transactional` para confirmaciones y cancelaciones, `notification` para recordatorios. `respect_opt_out: true` salvo mensajes críticos.
- Timeout de 15 s y `retry` desactivado en el nodo HTTP: los reintentos los gestiona Next.js.
- Exportar los workflows con credenciales **sin** secretos (n8n las referencia por ID o nombre).

---

## 11. Wawp (WhatsApp)

- Base: `https://api.wawp.net/v2`.
- Envío de texto: `POST /v2/send/text` con `instance_id`, `access_token`, `chatId`, `message`, `message_type`, `respect_opt_out`.
- `chatId` = número en formato internacional sin `+` ni espacios + `@c.us` (p. ej. `34600123456@c.us`). Normalizar con `libphonenumber-js` y validar antes de encolar.
- Documentación: `https://api.wawp.net/en/docs`. Nodo: `@wawp/n8n-nodes-wawp`.
- Límite: 4096 caracteres; mantener los mensajes por debajo de 1000. Pausa mínima de 1 s entre mensajes al mismo destinatario.
- `200 OK` significa **aceptado**, no entregado. El estado real llega por webhook `message.ack`; si se configura, actualizar `notifications` a través del endpoint interno.
- Gestión de errores:
  - `429` → reintentar con backoff (leer `retryAfter`).
  - `502 proxy_error` → sesión de WhatsApp caída; reintentar y alertar a la clínica si persiste.
  - `401 invalid_access_token` → no reintentar; alerta de credencial.
  - `400 invalid_chat_id` → marcar `skipped`; mostrar el número inválido en la administración.
  - `unsubscribed_number` / `blocked_number` → `skipped`, respetar el opt-out.
- Opt-out: Wawp ya gestiona las palabras de baja; aun así, registrar el evento cuando llegue por el webhook entrante.
- **No incluir diagnósticos, tratamientos ni datos clínicos en los mensajes.** Solo fecha, hora y enlace de gestión.

---

## 12. Correo electrónico

- **Enlaces mágicos de inicio de sesión:** los envía Auth.js con Nodemailer (SMTP configurado en la aplicación). Plantilla simple, un solo botón, caducidad de 24 h.
- **Avisos de negocio:** los envía n8n con nodos nativos (Gmail, SMTP o Send Email). No añadir Resend/SendGrid en v1 salvo que el cliente lo pida.
- Pueden usar la misma cuenta remitente, pero son dos caminos distintos: el inicio de sesión no depende de que n8n esté operativo.
- Plantillas HTML simples, CSS en línea, mobile-first, con:
  - asunto claro ("Tu cita del lunes 15/12 a las 10:30 está confirmada"),
  - detalle de la cita,
  - botón "Ver o cancelar mi cita" con enlace a la aplicación,
  - versión en texto plano.
- Remitente y reply-to configurables en `app_settings` o en las credenciales.
- No incluir datos sensibles innecesarios.

---

## 13. Autenticación y roles

- **Auth.js v5** con `@auth/pg-adapter`, sesiones en base de datos y proveedor **Nodemailer** (enlace mágico por correo). Sin contraseñas, sin OAuth en v1.
- `users.role` define el rol (`patient` por defecto). `ADMIN_EMAILS` (variable de entorno, solo en el servidor) permite promover automáticamente en el primer inicio de sesión; además, un script `pnpm admin:promote <email>`.
- Middleware de Next.js: refresca la sesión y protege `/admin/**` y `/mis-citas/**`.
- Todas las rutas de administración verifican el rol en el servidor **además** del middleware (nunca solo en el cliente).
- Cierre de sesión, caducidad de sesión y redirección después del inicio de sesión.
- Limitación de peticiones al solicitar el enlace mágico (3 por correo/IP cada 15 minutos) para evitar spam.
- No implementes inicio de sesión con teléfono/OTP en v1; queda preparado como adaptador. Si más adelante la clínica quiere reducir fricción, se puede añadir acceso mediante enlace firmado enviado por WhatsApp.

---

## 14. UI / UX

### Pantallas

**Público**
- `/` — propuesta de valor + CTA "Pedir cita". Nombre, dirección, horarios y teléfono de la clínica.
- `/reservar` — asistente de **2 pasos**: fecha y hora → datos. Barra de progreso, resumen lateral en escritorio, sticky en móvil.
- `/reservar/confirmacion/[id]` — comprobante con fecha, hora, dirección, indicaciones ("llega 10 minutos antes") y botones "Añadir al calendario" (`.ics`) y "Cancelar".
- `/login` — enlace mágico, mensajes de "revisa tu correo".
- `/mis-citas` — próximas citas e historial, pestañas, estados vacíos.
- `/mis-citas/[id]` — detalle, cancelar y reprogramar con confirmación explícita.

**Administración**
- `/admin/agenda` — vista **día/semana**. Si hay un solo recurso, una sola columna; si hay más, la vista de día muestra una columna por recurso y la semanal permite filtrar. Navegación de fechas, "hoy", clic en un hueco libre para alta manual y clic en una cita para ver el detalle. Actualización en tiempo real (SSE, con polling de respaldo).
- `/admin/citas` — listado con filtros (fecha, estado, recurso, búsqueda por paciente o teléfono).
- `/admin/pacientes` — búsqueda y ficha con historial completo de citas.
- `/admin/recursos` — CRUD de sillones: nombre, activo y acceso a sus horarios. **No permite borrar uno con citas; se desactiva.**
- `/admin/disponibilidad` — selector de recurso + editor de reglas semanales (varias por día para el corte de mediodía) + bloqueos + vista previa de los próximos 14 días.
- `/admin/notificaciones` — tabla con canal, plantilla, destinatario, estado, intentos y fecha; detalle con payload, respuesta y botón para reintentar.
- `/admin/configuracion` — datos de la clínica (nombre, dirección, teléfono), zona horaria, **duración global de la cita**, offsets de recordatorio (2 h bloqueado), ventana de cancelación, canales activos y contactos que reciben avisos.

### Reglas de diseño

- Mobile-first. La reserva debe completarse con una mano.
- Estados obligatorios en toda vista: carga (skeleton), vacío, error, sin permiso y éxito.
- Fechas: "lun 15 dic", hora en formato 24 h. Mostrar la zona horaria cuando difiera de la de la clínica.
- Huecos ocupados visibles pero deshabilitados, nunca ocultos sin explicación. Si hay dos sillones y queda uno libre, el horario sigue habilitado.
- Confirmaciones destructivas con diálogo (cancelar o reprogramar) y un texto que explique las consecuencias ("Se avisará a la clínica por WhatsApp").
- Accesibilidad: foco visible, navegación por teclado, etiquetas reales, contraste AA, `aria-live` para los resultados de las acciones.
- Sin errores de hidratación: el renderizado de fechas depende de la zona horaria; resuélvelo en el servidor o después del montaje.
- Toasts para acciones, errores en línea para formularios.
- No inventar un sistema de diseño nuevo: usa shadcn/ui y los tokens de Tailwind.
- Campos del formulario de cita: nombre y apellidos, teléfono, correo electrónico, motivo (opcional), primera visita (casilla) y seguro dental (opcional). No pedir más datos de los necesarios.
- **Nunca** mostrar "sillón", "profesional", "recurso" ni "capacidad" en la UI pública.

### Textos base (es-ES)

- "Elige día y hora"
- "Confirma tu cita"
- "Perfecto, te esperamos el lunes 15 a las 10:30"
- "No tienes citas próximas"
- "Ese horario se acaba de ocupar. Elige otro."
- "Puedes cancelar hasta 24 horas antes."
- "Si tienes una urgencia, llámanos al 91 234 56 78."

---

## 15. Estructura del repositorio

```
.
├── db/
│   ├── migrations/0001_init.sql
│   ├── migrations/0002_constraints.sql
│   ├── migrate.ts
│   └── seed.sql
├── src/
│   ├── app/
│   │   ├── (public)/page.tsx
│   │   ├── (public)/reservar/...
│   │   ├── (auth)/login/page.tsx
│   │   ├── (patient)/mis-citas/...
│   │   ├── admin/...
│   │   ├── api/auth/[...nextauth]/route.ts
│   │   └── api/v1/...  api/internal/...  api/cron/...
│   ├── auth.ts
│   ├── components/{ui,booking,agenda,notifications}/
│   ├── lib/
│   │   ├── db/{pool,repositories}.ts
│   │   ├── availability/{slots,schema}.ts
│   │   ├── notifications/{create,dispatch,retry,templates}.ts
│   │   ├── auth/{guards,roles}.ts
│   │   ├── http/{errors,responses,hmac,rate-limit}.ts
│   │   ├── realtime.ts
│   │   └── validation/*.ts
│   └── server/{services}/
├── automation/n8n/*.json
├── tests/{unit,integration,e2e}/
├── docs/{ARCHITECTURE.md,DECISIONS.md,RUNBOOK.md,API.md}
├── .env.example
└── README.md
```

- Lógica de negocio en `src/server/services`, no en componentes ni en route handlers.
- Route handlers finos: parsear, autorizar, llamar al servicio y mapear errores.
- Repositorios con SQL explícito y filas parseadas con Zod. Sin `any` injustificado. `strict: true`.
- Nombres de tablas y columnas en inglés; textos de UI en español de España.

---

## 16. Variables de entorno

```bash
# Aplicación
NEXT_PUBLIC_APP_URL=http://localhost:3000
DEFAULT_TIMEZONE=Europe/Madrid
ADMIN_EMAILS=recepcion@clinica.es

# Base de datos
DATABASE_URL=postgres://citas_app:password@127.0.0.1:5432/citas
MIGRATION_DATABASE_URL=postgres://citas_migrator:password@127.0.0.1:5432/citas

# Auth.js
AUTH_SECRET=
AUTH_URL=http://localhost:3000
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM="Clínica Dental Sonrisa <citas@clinica.es>"

# Integración con n8n
N8N_DISPATCH_WEBHOOK_URL=http://n8n:5678/webhook/citas/dispatch
N8N_WEBHOOK_SECRET=               # Next -> n8n
N8N_CALLBACK_SECRET=              # n8n -> Next

# Cron
CRON_SECRET=

# Solo en n8n (no en Next.js)
# WAWP_INSTANCE_ID=
# WAWP_ACCESS_TOKEN=
# GMAIL_OAUTH_* / SMTP_*
```

`.env.example` completo, sin valores reales. Validar las variables de entorno al arrancar con Zod.

---

## 17. Pruebas y criterios de aceptación

### Pruebas mínimas

- **Unitarias:** generación de huecos (corte de mediodía, duración 30/45/90, `min_notice`, horizonte).
- **Unitarias:** asignación de recurso (equilibrado, recurso bloqueado, recurso ocupado).
- **Unitarias:** cálculo de offsets, normalización de teléfonos, backoff.
- **Unitarias:** cambio de hora con `Europe/Madrid` (marzo y octubre) y con `America/New_York`.
- **Integración:** 1 recurso, 10 peticiones concurrentes → 1 éxito; 2 recursos → 2 éxitos.
- **Integración:** citas consecutivas sin buffer; cancelación libera el hueco; reprogramación crea una cita nueva y cancela los recordatorios anteriores.
- **Integración:** callback idempotente (dos veces `sent` → un solo `sent_at`, sin duplicados).
- **Integración:** autorización (el paciente A no ve ni cancela citas del paciente B; un paciente no accede a endpoints de administración).
- **E2E (Playwright):** pedir cita → ver confirmación → ver en `/mis-citas` → cancelar; administración: ver agenda, crear un segundo sillón, bloquear un día, crear una cita manual y reintentar una notificación.
- **Contrato:** payload Next → n8n y n8n → Wawp (`chatId`, `message_type`, longitudes).

### Criterios de aceptación (verificables)

1. Un paciente reserva un hueco libre y recibe confirmación inmediata por WhatsApp y/o correo (según los canales elegidos).
2. **La UI de reserva no muestra selector de profesional, sillón, servicio ni duración.** Solo día y hora.
3. La reserva se completa en **2 pasos**: fecha y hora → datos.
4. Con 1 recurso, dos peticiones simultáneas al mismo hueco: una `201` y la otra `409 SLOT_TAKEN`.
5. Con 2 recursos, el mismo hueco acepta exactamente 2 citas y la tercera recibe `409`.
6. Dos citas consecutivas (09:00–09:30 y 09:30–10:00) se aceptan: no hay buffer.
7. Cambiar la duración global de 30 a 45 afecta a los huecos nuevos y **no** modifica citas ya creadas.
8. El administrador puede crear un segundo sillón, asignarle horarios y verlo en la agenda; el paciente nunca lo ve.
9. Al crear una cita se generan exactamente las notificaciones esperadas según los offsets, sin duplicados (`dedupe_key`), incluido el aviso a cada contacto activo de la clínica.
10. El recordatorio de 2 h no se puede desactivar desde la UI ni desde la API.
11. Reprogramar cancela los recordatorios pendientes, crea los nuevos y avisa a la clínica.
12. Cancelar libera el hueco, avisa al paciente y a la clínica, y no deja recordatorios pendientes.
13. Un fallo `500`/`429` de Wawp se reintenta con backoff; el administrador ve el estado y el último error; el paciente no recibe el mensaje duplicado.
14. Un `400 invalid_chat_id` no se reintenta y queda visible como `skipped` con el motivo.
15. La agenda de administración refleja una cita nueva en menos de 2 segundos sin recargar la página.
16. Un paciente no puede ver ni modificar citas de otro.
17. Una cita creada desde otra zona horaria se muestra con la hora local correcta y con la zona horaria indicada.
18. El flujo de reserva funciona en móvil a 375 px, con teclado y sin desplazamiento horizontal.
19. Ningún secreto aparece en el bundle del cliente (`grep` en `.next/static` como parte de la checklist).
20. `pnpm lint`, `pnpm typecheck` y `pnpm test` pasan en CI.

---

## 18. Seguridad, privacidad y operación

### Datos de salud

- La aplicación trata **datos personales y categorías especiales de datos** (motivo de consulta, seguro dental). Aplicar minimización: pedir solo lo necesario para gestionar la cita.
- No incluir diagnósticos, tratamientos ni detalles clínicos en WhatsApp o correo. El motivo de consulta queda en la ficha interna, no en el mensaje.
- Acceso de administración con cuentas nominales (no compartidas), sesión con caducidad y registros de acceso.
- Política de retención: citas y fichas según lo que defina la clínica; notificaciones archivables a los 12 meses.
- Consentimiento: informar en la política de privacidad del uso de WhatsApp y correo para recordatorios y permitir el opt-out.
- En España, cumplir el **RGPD (UE) 2016/679** y la **LOPDGDD 3/2018**. Los datos de salud son de categoría especial (art. 9 RGPD) y requieren base jurídica y consentimiento explícito. No inventes cumplimiento legal: deja la política de privacidad, el registro de actividades de tratamiento y el consentimiento como entregables a revisar por la clínica.

### Infraestructura

- `citas_app` sin privilegios DDL; `citas_migrator` solo para migraciones.
- Postgres **no** accesible desde internet. Cortafuegos y TLS si cruza la red.
- Copias de seguridad diarias con prueba de restauración; documentar RPO/RTO en `docs/RUNBOOK.md`.
- Rotación de `AUTH_SECRET`, contraseñas de base de datos y credenciales de n8n/Wawp.
- n8n detrás de HTTPS y con autenticación; el webhook público solo expone la ruta necesaria.
- Monitorización de disco, conexiones, salud de contenedores y errores 5xx.
- `statement_timeout` en la sesión de la aplicación para que una consulta lenta no bloquee el pool.

### Aplicación

- HMAC en ambas direcciones Next ↔ n8n, con timestamp y ventana anti-replay.
- Validación con Zod en toda entrada; sanear los textos que se muestran en la UI.
- Limitación de peticiones en reservas, inicio de sesión y endpoints internos.
- Registros estructurados con `requestId`, `appointmentId` y `notificationId`. No registrar tokens ni teléfonos completos (enmascarar).
- Comprobación de estado que reporte base de datos, última ejecución del dispatcher y número de notificaciones atascadas.
- Runbook: qué hacer si Wawp está caído, cómo reintentar en masa, cómo promover a un administrador y cómo restaurar una copia de seguridad.

---

## 19. Fases de entrega

Cada fase termina con lint, comprobación de tipos y pruebas en verde, además de un resumen de lo realizado.

**Fase 0 — Plan (sin código de producto)**
Leer este brief, enumerar supuestos, proponer el modelo de datos definitivo, los contratos de API y el plan de PR. Confirmar solo lo que bloquee.

**Fase 1 — Fundamentos**
Next.js + Tailwind + shadcn, conexión a Postgres, runner de migraciones y datos iniciales:
- 1 recurso `Sillón 1`,
- horarios Lun–Vie 09:00–13:00 y 15:00–19:00, Sáb 09:00–13:00,
- `app_settings` con duración de 30 min,
- 1 contacto de la clínica (WhatsApp) y 1 correo.
Auth.js + enlace mágico, layouts, guardas de rol y `/api/health`.

**Fase 2 — Núcleo de reserva**
Motor de disponibilidad multi-recurso, endpoints públicos, asistente de 2 pasos, confirmación, `/mis-citas`, restricción de no solapamiento y pruebas de concurrencia (1 y 2 recursos).

**Fase 3 — Notificaciones**
Tabla `notifications`, creación transaccional, dispatcher + cron, workflows de n8n, integración con Wawp y correo, callbacks HMAC, reintentos e historial de administración.

**Fase 4 — Panel de administración**
Agenda día/semana en tiempo real, CRUD de recursos y horarios, alta manual, cancelación y reprogramación, bloqueos, pacientes, configuración e historial de notificaciones.

**Fase 5 — Endurecimiento**
E2E, accesibilidad, limitación de peticiones, observabilidad, copias de seguridad y restauración, runbook, README de despliegue, revisión de seguridad y demo de extremo a extremo con credenciales reales de Wawp en un número de prueba.

---

## 20. Reglas de trabajo para el agente

1. **Lee antes de escribir.** Revisa el repositorio y la documentación de Wawp (`https://api.wawp.net/en/docs`) antes de inventar endpoints o parámetros.
2. **No añadas servicios, duraciones por tipo ni buffers.** Hay una sola duración global configurable.
3. **No añadas selección de profesional.** Ni paso en el asistente, ni filtro público, ni mención en la UI. Los recursos se gestionan solo en el backend.
4. **No simules lo que ya existe.** Usa Postgres y n8n reales con las credenciales del `.env`. Si falta una credencial, implementa el adaptador, deja un error claro y un TODO explícito; no simules el envío como si funcionara.
5. **No inventes requisitos ni datos clínicos.** Si algo no está definido, aplica el valor por defecto de este documento y anótalo en `docs/DECISIONS.md`.
6. **Cambios pequeños y verificables.** Un PR por fase o por funcionalidad. Commits convencionales (`feat:`, `fix:`, `chore:`).
7. **Migraciones inmutables.** Una migración aplicada no se edita; se añade otra.
8. **Pruebas primero para los errores.** Todo error reportado empieza con una prueba que falle.
9. **Sin dependencias nuevas sin justificar.** Nada de ORM, Supabase ni Prisma.
10. **TypeScript estricto.** Nada de `any` sin un comentario que lo justifique.
11. **Nunca hagas commit de secretos.** `.env` en `.gitignore`; `.env.example` siempre actualizado.
12. **Al terminar cada fase:** ejecuta `pnpm lint && pnpm typecheck && pnpm test`, pega el resultado y un resumen de 5 líneas con lo que queda pendiente.

---

## 21. Entregables y definición de terminado

- [ ] Repositorio funcionando con `pnpm install && pnpm dev`.
- [ ] `db/migrations` + `seed.sql` reproducibles desde cero con `pnpm db:migrate`.
- [ ] Workflows de n8n exportados en `automation/n8n/` e importables.
- [ ] `.env.example` completo y README con los pasos de Postgres, Auth.js, n8n, Wawp, cron y copias de seguridad.
- [ ] Pruebas unitarias, de integración y E2E pasando.
- [ ] `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/RUNBOOK.md`, `docs/API.md`.
- [ ] Demo: pedir cita → recibir WhatsApp real → cancelar → reprogramar → ver la agenda de administración actualizada en vivo.
- [ ] Demo: añadir un segundo sillón desde el backend y comprobar que acepta dos citas a la misma hora.
- [ ] Checklist de seguridad, privacidad y accesibilidad revisada.
- [ ] Sin secretos en el cliente; sin `console.log` de depuración.

---

## 22. Supuestos y preguntas abiertas

**Valores por defecto si no hay respuesta:**

| Tema | Valor por defecto |
|---|---|
| Base de datos | PostgreSQL 15+ autoalojado, sin Supabase |
| Autenticación | Enlace mágico por correo (Auth.js) |
| Sillones | 1 (`Sillón 1`); el administrador puede añadir más |
| Servicios | No existen |
| Duración de la cita | 30 min global, configurable |
| Buffer | No |
| Zona horaria de la clínica | `Europe/Madrid` |
| Horarios | Lun–Vie 09:00–13:00 y 15:00–19:00; Sáb 09:00–13:00 |
| Horizonte de reserva | 60 días |
| Antelación mínima | 2 h |
| Ventana de cancelación self-service | 24 h antes |
| Offsets de recordatorio | 7 días, 24 h y 2 h |
| Canales activos | WhatsApp + correo |
| Seguro dental | Campo opcional, sin validación con la aseguradora |
| Idioma | español de España (es-ES), hora en formato 24 h |

**Preguntas para el cliente (no bloquean la Fase 0):**

1. ¿Todos los pacientes tienen correo electrónico? El enlace mágico lo requiere. Si no, hay que valorar el acceso mediante enlace firmado por WhatsApp.
2. ¿Los dos o más sillones implican dos profesionales atendiendo en paralelo, o son sillones de la misma persona? Cambia la capacidad real.
3. ¿Los horarios y el corte de mediodía por defecto son correctos? ¿Se atiende los sábados?
4. ¿La ventana de cancelación de 24 h es la política correcta? ¿Qué ocurre si cancelan sobre la hora?
5. ¿Se pide seguro dental y primera visita en el formulario, o solo nombre y teléfono?
6. ¿Qué contactos de recepción reciben los avisos (WhatsApp y/o correo)?
7. ¿Queréis confirmación activa del paciente ("responde 1") o basta con el recordatorio?
8. ¿Volumen estimado de citas por día?

---

## Anexo A — Plantillas de mensajes

Variables: `{{patientName}}`, `{{clinicName}}`, `{{clinicAddress}}`, `{{dateLabel}}`, `{{timeLabel}}`, `{{manageUrl}}`.

**Confirmación al paciente (WhatsApp, transactional)**
> ¡Listo, {{patientName}}! Tu cita en {{clinicName}} está confirmada para el {{dateLabel}} a las {{timeLabel}}.
> Te esperamos en {{clinicAddress}}. Llega 10 minutos antes.
> Puedes reprogramar o cancelar aquí: {{manageUrl}}

**Recordatorio 7 días / 24 h (notification)**
> Hola {{patientName}}, te recuerdo tu cita del {{dateLabel}} a las {{timeLabel}} en {{clinicName}}.
> Si no puedes asistir, avísanos: {{manageUrl}}

**Recordatorio 2 h (notification, obligatorio)**
> {{patientName}}, tu cita es hoy a las {{timeLabel}} en {{clinicName}}. ¡Te esperamos!
> ¿Necesitas cambiarla? {{manageUrl}}

**Cancelación al paciente**
> {{patientName}}, hemos cancelado tu cita del {{dateLabel}} a las {{timeLabel}}. Si quieres, puedes pedir otra aquí: {{manageUrl}}

**Aviso a la clínica — cancelación**
> Se ha cancelado la cita de {{patientName}} del {{dateLabel}} a las {{timeLabel}}. Motivo: {{reason}}.

**Aviso a la clínica — nueva cita**
> Nueva cita: {{patientName}} ha reservado para el {{dateLabel}} a las {{timeLabel}}. Tel.: {{patientPhone}}.

Mantener todo por debajo de 1000 caracteres, sin markdown excesivo y con un solo CTA. Nunca incluir diagnósticos ni detalles clínicos.

---

## Anexo B — Checklist de la demo final

1. El paciente pide cita desde el móvil en < 60 s, sin elegir profesional ni servicio.
2. Llega el WhatsApp de confirmación al número real de prueba.
3. Llega el correo de confirmación.
4. La cita se ve en `/mis-citas` y en la agenda de administración sin refrescar.
5. La recepción bloquea un día y ese día deja de ofrecer huecos.
6. El paciente reprograma; llega el aviso a la clínica y se regeneran los recordatorios.
7. Se fuerza un error de Wawp (token inválido en un entorno de prueba) y se ve el reintento y el estado en la administración.
8. El paciente cancela; el hueco vuelve a estar disponible.
9. Dos pestañas intentan el último hueco: una gana y la otra ve "ese horario se acaba de ocupar".
10. La recepción añade `Sillón 2`, le carga horarios y consigue dos citas a la misma hora; el paciente nunca ve el sillón.
11. Dos citas consecutivas se aceptan (no hay buffer).
12. `pnpm test` y el E2E pasan; no hay secretos en el bundle.

---

**Empieza por la Fase 0.** Devuélveme: supuestos, modelo de datos final, contratos de API, plan de PR y las preguntas que realmente bloqueen. Después avanza fase por fase sin pedir permiso para detalles menores.
