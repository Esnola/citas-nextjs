# Verificación ejecutada — Fase 1

Fecha: 08/12/2026. Worker privado Linux x86_64, Node 22.23.5, pnpm 12.26.0, PostgreSQL nativo 15.20.

## Resultado

| Comprobación | Resultado observado |
|---|---|
| `pnpm install --frozen-lockfile` | Exit 0, lockfile e integridades aceptados, sin omitir scripts |
| `pnpm lint && pnpm typecheck && pnpm test` | Exit 0; 40 tests, 6 ficheros; ninguno omitido en esta ejecución |
| `pnpm build` | Exit 0; Next 16.5.1 compilado con TypeScript estricto |
| `pnpm test:e2e` | Exit 0; 4 tests Chromium |
| `pnpm audit --json` | Exit 0; 0 críticos/altos/medios/bajos |
| `pnpm audit --prod --json` | Exit 0; 0 avisos de producción |
| CLI de migración y dos seeds | Exit 0; sin sobrescribir configuración ni enviar mensajes |
| Base completamente vacía | Dos runners concurrentes, cuatro migraciones aplicadas una sola vez |
| Extensión ausente | Fallo esperado exit 1; no crea `schema_migrations` |
| Proceso compilado `next start` | Loopback: inicio/acceso/health 200, APIs protegidas 401 |
| Assets de navegador | 16 assets escaneados: sin valores exactos de los secretos efímeros de prueba |

Logs completos y capturas acompañan la entrega, separados del código. `phase-checks.log` conserva la cadena exacta y salida completa. `audit-before.json`, `audit.json` y `audit-production.json` conservan la auditoría inicial y final. Ver el inventario de evidencia de coordinación.

## Qué prueban los tests

### PostgreSQL real
- Ambas URLs TEST se validan antes de abrir pools. Se prueban sufijos, pareja parcial, host/puerto/base distintos, roles implícitos, query overrides y path escapado. Probes read-only de ambas conexiones comprueban current_database() antes de migración/seed/fixture.
- Los tests mock del preflight prueban que una pareja inválida no construye pools, que un nombre real distinto en cualquiera de las conexiones impide toda escritura y que errores de conexión se redactan.
- Migraciones y seeds repetibles; no restablecen un ajuste modificado.
- Un recurso inicial y once tramos exactos, domingo sin reglas; ajustes de 30 min y canales deshabilitados.
- Contactos email/WhatsApp vacíos e inactivos; activarlos sin destinatario falla.
- Checksum modificado rechazado; una migración SQL fallida revierte su tabla y su registro.
- `citas_app` no puede CREATE/DROP, borrar usuarios, leer ledger de migraciones ni modificar/borrar auditoría; no es superuser/createdb/createrole/bypassrls.
- Reglas superpuestas y segundos en horarios rechazados, offsets sin 120/duplicados y zona inválida rechazados.
- Contrato real del adaptador: emails normalizados, rol inicial patient, IDs de usuario/sesión string, updateSession devuelto y revocación.
- Diez consumos simultáneos de token: uno solo devuelve token.
- Diez solicitudes simultáneas de cuota: tres pasan. Cambiar solo IP o solo correo no evita el límite del otro. Ventana expirada vuelve a permitir.
- CLI de promoción rechaza cuenta no verificada, promueve solo tras verificación y no duplica auditoría al repetirse.

### HTTP real de Next/Auth
- Health mínimo 200; páginas protegidas redirigen y APIs responden 401 sin sesión.
- Sin configuración de correo, solicitar enlace responde 503.
- Enlace caducado rechazado sin crear cuenta. Token fixture válido de DB: callback crea sesión, verifica correo y promueve allowlist con auditoría; el segundo uso se rechaza.
- `/me` usa identidad de sesión, no `userId` ajeno de la query. Las rutas no ofrecen un PATCH que acepte rol.
- `/api/auth/session` devuelve solo expires y usuario público con ID string; no expone sessionToken ni campos internos del registro DB.
- Revocar rol bloquea admin en página/API en la siguiente petición; borrar sesión revoca acceso.
- Origin ajeno 403, body excesivo 413, campo role 422, falta de CSRF rechazada sin token nuevo y cuarta solicitud de cuota 429 + Retry-After 900.
- PostgreSQL inalcanzable: health 503, únicamente `{status:"unavailable"}`.

Los tokens fixture se insertan con el hash SHA-256 del contrato Auth; **no proceden de un correo recibido**. El test SMTP de fallo usa un puerto loopback cerrado; el test de composición usa Nodemailer streamTransport en memoria. No hay SMTP real ni entrega comprobada.

### Navegador
- Inicio y acceso a 375, 768 y 1440 px, sin desplazamiento horizontal.
- Acceso inactivo muestra mensaje, email y acción deshabilitados.
- Navegar a admin sin sesión lleva al acceso; primer foco de teclado en enlace de salto.
- Fixture de sesión DB: la cuenta se abre y el botón real «Cerrar sesión» elimina la sesión y vuelve al inicio; volver a cuenta exige acceso.
- Capturas de inicio/acceso y cuenta fixture. No se presenta la fixture como login real por email.

Contrastes calculados de tokens: texto principal/fondo 12,43:1; secundario/fondo 5,95:1; secundario/superficie 5,46:1; texto/acción 7,32:1. No se ha ejecutado una auditoría WCAG completa ni lector de pantalla.

## Incidencias corregidas durante verificación

La primera ejecución simultánea de dos servidores de test compartía `.next/dev` y provocó caídas. Se separaron `.next-http` y `.next-e2e` y se repitieron cadena y E2E correctamente. Se desactivó el indicador de desarrollo Next que añadía un segundo `role=status` transitorio a la prueba de móvil.

Una auditoría voluntaria detectó 28 avisos de dependencias iniciales. Se corrigieron los auxiliares manteniendo las tres versiones normativas del stack, y se repitieron instalación, cadena completa, E2E y auditoría. Ver PHASE1_SECURITY_AUDIT.

La revisión del coordinador detectó después que el harness original solo comprobaba el nombre real de la conexión migrator y Playwright podía heredar DATABASE_URL ajena. Se corrigió únicamente el harness: validación fail-closed de ambas URLs antes de pools, probes de ambas bases antes de escrituras y servidor E2E forzado a fixtures. La reproducción RED aislada de la guardia previa dejó 12 fallos de 15 casos; después pasan 23 tests nuevos de seguridad del harness (40 tests totales). Se conservan logs RED/GREEN y negativos de arranque. E2E se repitió con una DATABASE_URL heredada apuntando deliberadamente a un puerto loopback cerrado/base no-test: usa la fixture explícita y pasa.

El escáner detectó durante la corrección que el reporter JSON serializaba los valores puestos en webServer.env. Se eliminó ese JSON intermedio y se trasladó la inyección de URL/secreto al launcher hijo, fuera de la configuración serializable; un test nuevo evita su regresión. Las credenciales efímeras del worker se renovaron antes de repetir la cadena. La entrega final no contiene esos valores.

## Límites honestos

- Docker CLI/daemon no existe en worker; no se ejecutó Compose/PostgreSQL 17.9. El SQL sí se ejecutó con PostgreSQL real 15.20.
- El socket Docker del Mac estaba indisponible según el coordinador. Esta implementación **no accedió al Mac** ni lo modificó.
- No hay Git/remoto, por tanto no hay PR ni commit. Se entrega fuente reproducible con lockfile y hashes para copia de archivos nuevos.
- No se verificaron SMTP real, entrega de email, TLS externo, Wawp, n8n, backup/restore, despliegue ni rutinas de negocio.
- El smoke de `next start` utiliza un harness HTTP exclusivamente loopback y origen HTTPS configurado para validar el entorno productivo; **no acredita terminación TLS**.
- El escaneo de assets busca únicamente valores efímeros conocidos, no sustituye una revisión exhaustiva de secretos.
- Todavía no existen reservas, disponibilidad, pacientes clínicos, outbox ni envíos de negocio. No se declara producto completo ni producción preparada.
