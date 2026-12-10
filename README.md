# Citas — app de citas para clínica dental

En producción en **https://citas.xade.es** (servidor Oracle). Next.js 16.5.1 (App Router) +
PostgreSQL 16 sin ORM + Wawp (WhatsApp enviado directamente desde Next) + n8n (solo email
y espejo en Google Calendar). Interfaz en español, 24 h.

> Para operar o continuar el proyecto, lee primero **[HANDOVER.md](HANDOVER.md)**: forma de
> trabajo, servidor, receta de despliegue, n8n, estado y pendientes. Prevalece sobre este README.

## Qué hace (estado actual, NO PROBADO salvo donde se indica)

- **Pacientes:** acceso por enlace mágico (`/acceso`), reserva con calendario mensual
  (`/reservar`), `/mis-citas` para ver, cambiar o anular la cita.
- **Administración** (`/admin`): agenda, pacientes (tarjetas arrastrables, 3 por fila), alta
  manual, cancelación y reprogramación, calendario gráfico, horario laborable por día
  (Abierto/Tarde, mañana y tarde con 1 h de pausa mínima), configuración, plantillas
  (`/admin/plantillas`), conversaciones (`/admin/conversaciones`) e historial de avisos
  (`/admin/notificaciones`).
- **Avisos:** WhatsApp y email al crear, modificar o anular, y recordatorios (1-8 h / 1-7 días;
  el de 120 min siempre incluido). Botones Cambiar/Anular en WhatsApp. Aviso al centro por
  WhatsApp, y por email cuando esté configurado. WhatsApp de prueba confirmado por Juan.
- **Google Calendar:** espejo de solo escritura vía n8n (confirmado funcionando por Juan).

## Reglas de diseño

Next es el único que escribe en las tablas de negocio; n8n devuelve resultados por callback
firmado (HMAC). Outbox `notifications` con `dedupe_key` único (entrega at-least-once; un
estado *unknown* no se reintenta solo). `EXCLUDE` por recurso devuelve `409 SLOT_TAKEN`.
UTC en BD, zona de clínica `Europe/Madrid`. Sin datos clínicos en mensajes. Sin servicios,
buffers ni ORM. Migraciones SQL inmutables (`db/migrations/001`–`016`). El rol `citas_app`
solo tiene DML; `citas_migrator` migra. Commits convencionales.

## Estructura

| Ruta | Contenido |
|---|---|
| `src/app/` | Páginas y API (`/api/...`, incluidos `/api/cron/dispatch` y `/api/cron/sweep`) |
| `db/` | Conexión, runner de migraciones, seeds y `migrations/` |
| `automation/n8n/` | Flujos n8n exportados (dispatch, gcal, alertas, digest, inbound...) |
| `scripts/` | `deploy.sh`, arranque, backup, alta de admin |
| `docs/` | Decisiones, API, arquitectura y una nota por fase (`PHASE*.md`) |
| `DESIGN.md` | Tokens visuales y kits de UI (actualizar al cambiar la UI) |
| `prompt-sistema-citas.md` | Brief original |

## Producción (resumen; detalle en HANDOVER §4-5)

- Código en `/srv/citas` (usuario `citas`), servicio `citas.service`, puerto 3102 tras Caddy.
- Entorno en `/etc/citas/citas.env` (modo 600). **Nunca imprimir ni versionar sus valores.**
- Despliegue: push a `main` y después, en el servidor, poner `NOTIFICATIONS_ENABLED=false`,
  `sudo -u citas bash /srv/citas/scripts/deploy.sh`, volver a `true` y reiniciar el servicio.
  `deploy.sh` hace `git pull --ff-only`, instala, migra, compila y reinicia (sin tests).
- Backup antes de cualquier migración: `sudo -u postgres pg_dump -Fc citas` a `/var/backups/citas/`.

## Desarrollo local

Node ≥ 22.12, pnpm 12.26.0, PostgreSQL local en 127.0.0.1:5432 (sin Docker).

```sh
cp .env.example .env.local   # rellenar en privado; nunca pegar secretos en chats
pnpm install --frozen-lockfile
pnpm db:setup && pnpm db:migrate && pnpm db:seed
pnpm dev
```

Usa `pnpm dev` / `pnpm start` (validan el entorno con Zod antes de abrir Next). Para el
enlace mágico en local sirve Mailpit (`SMTP_HOST=127.0.0.1`, puerto 1025). El correo de
`ADMIN_EMAILS` recibe rol admin al verificar su primer acceso.

Existen `pnpm lint`, `typecheck`, `test`, `test:e2e` y `verify`, pero por decisión de Juan
**no se ejecutan** salvo que lo pida; las entregas se marcan NO PROBADO.

## Pendiente

Email del centro (`CLINIC_NOTICE_EMAIL`) y flujo de dispatch actualizado en n8n (requieren su
sí); dispatch/sweep periódico sin programar; nombre y dirección de la clínica son
provisionales; sin confirmar que el botón de la lista de WhatsApp cambie la cita.
