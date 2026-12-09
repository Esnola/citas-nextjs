# Citas — Fase 3: avisos duraderos y transporte cerrado

Implementado sobre Fase2 corregida y congelada. **Entrega local revisable, no producción**.
La reserva real y el transporte real siguen cerrados. No se ha desplegado ni enviado
SMTP/WhatsApp. Documentos históricos Fase0/1/2 preservados; novedades en `docs/PHASE3_*`.

## Incluido

- Disponibilidad multi-recurso sin exponer asignación ni capacidad al paciente.
- Asistente público de dos pasos, `/login`, `/mis-citas`, confirmación y calendario privado.
- Perfil con E.164 validado, preferencias registradas y campos opcionales de primera visita/seguro/notas.
- PostgreSQL sin ORM: reserva, cancelación y sucesora de reprogramación atómicas; EXCLUDE, lock compartido, idempotencia y auditoría.
- Outbox transaccional, dispatcher SKIP LOCKED, permiso de envío único, callbacks HMAC
  e inbox persistente. Leases pre/post permiso distintos: **unknown no se reintenta solo**.
- Cuatro exports n8n inactivos (WhatsApp HTTP y correo nativo), gates de proveedor,
  digest de recuento y alertas mínimas; contratos locales no equivalen a n8n/proveedor real.
- `/admin/notificaciones`: filtros, cursor, detalle saneado, intentos, errores y retry
  auditado. Unknown exige revisar y reconocer explícitamente el riesgo de duplicado.
- API v1 sin sesión devuelve `UNAUTHENTICATED`; `/acceso` y `/cuenta` se mantienen seguros.

## Arranque local seguro

Node ≥22.12 (launcher probado con22.12.0; cadena completa con22.23.5), pnpm12.26.0.

```sh
cp .env.example .env.local
# Configurar privadamente credenciales locales; nunca pegarlas en chat.
pnpm install --frozen-lockfile
# Arranca PostgreSQL local (EnvKit: envkit start postgres). Sin Docker.
pnpm db:setup
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Sin Docker: PostgreSQL corre en local (EnvKit, DBngin o Homebrew) en 127.0.0.1:5432.
`pnpm db:setup` (`scripts/db-setup-local.sh`) crea la base, los roles `citas_migrator`/`citas_app`
con las contraseñas de las URLs de `.env.local` y las extensiones, como superusuario local
(`PGSUPERUSER`, por defecto `postgres`; `PSQL` para indicar otro `psql`).
Para una DB preexistente, el DBA instala las extensiones sin elevar `citas_app`:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

### Correo local con Mailpit (enlace mágico)

En desarrollo, con `SMTP_HOST` local (`127.0.0.1`/`localhost`) y `NODE_ENV` distinto de
`production`, el enlace mágico sale por SMTP plano sin TLS y sin usuario. En cualquier otro
host se mantiene TLS obligatorio con certificado verificado.

```sh
envkit start mailpit   # SMTP 1025, bandeja web http://localhost:8025
```

```dotenv
AUTH_EMAIL_ENABLED=true
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=citas@clinica.test
ADMIN_EMAILS=tu@correo.com
```

Reiniciar `pnpm dev`, pedir acceso en `/acceso` y abrir el enlace desde http://localhost:8025.
El correo de `ADMIN_EMAILS` recibe rol admin al entrar; el panel está en `/admin`.

No editar migraciones001–005 una vez aplicadas; el runner comprueba checksums.
006 añade únicamente índices operativos e historial, sin activar ningún gate.
Migraciones y seed requieren `MIGRATION_DATABASE_URL` de `citas_migrator`.
El runtime requiere `DATABASE_URL` de `citas_app`, sin DDL.

Usar **`pnpm dev` / `pnpm start`**, no saltarse su launcher: validan Zod antes de abrir Next.
Se retiene además instrumentation. Se verificó que Next16.5.1 dev imprime Ready antes
de propagar ciertos fallos de instrumentation; por eso el hook solo no es suficiente.
El launcher usa el flag nativo `--experimental-strip-types` (probado desde22.12),
no añade una dependencia de ejecución ni transpila toda la aplicación.

## Pruebas aisladas y reproducibles

Crear una base `*_test` propiedad de `citas_migrator`; revocar CREATE/TEMPORARY de PUBLIC,
CREATE del schema public y aprovisionar ambas extensiones con DBA. Véase
`docs/PHASE1_VERIFICATION.md` para la separación de roles.
En `.env.test.local` privado configurar **ambas** variables:

```dotenv
TEST_DATABASE_URL=postgresql://citas_app:LOCAL_APP_PASSWORD@127.0.0.1:5432/citas_test
TEST_MIGRATION_DATABASE_URL=postgresql://citas_migrator:LOCAL_MIGRATOR_PASSWORD@127.0.0.1:5432/citas_test
DATABASE_URL=postgresql://citas_app:LOCAL_APP_PASSWORD@127.0.0.1:5432/citas_test
DATABASE_TLS_MODE=disable
AUTH_SECRET=GENERATE_A_RANDOM_TEST_SECRET_AT_LEAST_32_CHARACTERS
AUTH_URL=http://localhost:3000
AUTH_EMAIL_ENABLED=false
```

```sh
pnpm exec playwright install --with-deps chromium
pnpm verify
```

`verify` ejecuta lint, tipos, tests, build, E2E y auditorías total/producción, escribe
`evidence/check-results.json` y **rechaza omisiones**. No confundir `pnpm test` sin DB
(modo unitario con integraciones omitidas) con la verificación de esta fase.
El harness valida las dos URLs antes de construir pools, exige el mismo host/puerto/nombre
`*_test`, rechaza overrides de URL y comprueba los nombres reales antes de fixtures.
El servidor E2E recibe exclusivamente el destino TEST desde un launcher hijo, no
`DATABASE_URL` heredada ni secretos en la config Playwright serializada.
Fixtures usan correos `.invalid`; teléfonos de prueba nunca contactados.

## Qué continúa cerrado

`booking_enabled=false`, `email_enabled=false`, `whatsapp_enabled=false` y contactos
inactivos son valores iniciales. La API exige sesión verificada, perfil completo,
preferencia autorizada, canal habilitado y contacto de clínica activo, además del gate
de reserva. Los tests abren temporalmente esos gates solo en `*_test`.
No activar reservas públicas/transporte en real antes de completar puertas Fase3,
pruebas autorizadas con destinos/textos y revisión operativa/legal.
`NOTIFICATIONS_ENABLED=false` se mantiene en `.env.example`. Secretos por dirección,
clave de coordinación y CRON_SECRET se configuran privadamente solo en servidor.
Wawp/SMTP de negocio se configuran solo en n8n Credentials.
No hay envíos SMTP de negocio, WhatsApp, despliegues, secretos reales ni afirmaciones
de entrega. Auth SMTP sigue deshabilitado hasta su configuración autorizada.
El peer Nodemailer10.6.4 fuera del rango de Auth beta permanece documentado en Fase1.

## Leer antes de operar avisos

- `docs/PHASE3_DECISIONS.md`: protocolo, unknown y límites.
- `docs/PHASE3_API.md`: HMAC, contratos, POST de despacho/barrido y salud privada.
- `docs/PHASE3_RUNBOOK.md`: opciones cron/systemd **no instaladas** y recuperación sin
  volver a ejecutar el proveedor por una respuesta perdida.
- `docs/PHASE3_N8N.md`: exports, Credentials, raw bytes y puertas aún cerradas:
  fixture Wawp, SMTP15s acreditado e ingress Wawp autenticado antes de inbound/ACK.
- `docs/PHASE3_ADMIN.md` y `PHASE3_VERIFICATION.md`: interfaz y evidencia integrada.

Un HTTP200/aceptación no demuestra entrega. Sin idempotencia remota acreditada
no se promete exactly-once. Agenda/SSE/CRUD completo continúan en Fase4; endurecimiento,
operación/backup y demo real aprobada en Fase5.


## Agenda / administración y operación (Fases4–5)

`/admin` incluye día/semana en directo con respaldo15s, recursos/horarios, bloqueos
atómicos, pacientes, alta manual, cancelación/reprogramación y ajustes versionados.
Historial de notificaciones conserva F3. Migraciones001–006 intactas; se añade009.
No hay profesionales/servicios públicos, buffers ni borrado de históricos.

Despliegue persistente, seguridad, backups cifrados y restauración aislada:
[`docs/PHASE45_RUNBOOK.md`](docs/PHASE45_RUNBOOK.md).
Pruebas: `pnpm verify` con bases TEST explícitas y transporte aislado.
Comando backup: `node scripts/backup.mjs --dry-run /secure/citas.dump.enc`;
restauración: mismo comando con `--restore`, exclusivamente a base vacía distinta
`*_restore_test`. Credenciales por entorno seguro, passphrase en fichero0600.
Código verificable no equivale a activación productiva: SMTP Auth, Wawp/n8n,
ingress protegido, destinos/textos/privacidad aprobados y demo real siguen gates.
