# Entregas pequeñas y verificables

## 8. Plan de PR y dependencias

Antes de cada PR se revisan `docs/DECISIONS.md` y los requisitos efectivos. No abrir PR sin Git/remoto configurados; hasta entonces, preparar cambios locales solo en la carpeta autorizada y comunicar el límite. Los números describen el orden, no afirman PR creados.

| PR | Alcance, ficheros previstos y dependencia | Prueba de salida |
|---|---|---|
| 00 — documentación de Fase 0 | `docs/ARCHITECTURE.md`, `DECISIONS.md`, `API.md`, `TEST_PLAN.md`, `PR_PLAN.md`, esqueleto `RUNBOOK.md`; sin producto. Registrar versiones fijadas de Auth y contratos verificados de proveedor. | Revisión cruzada brief→decisión→contrato→prueba; Markdown/enlaces. No inventar resultados de lint de una app inexistente. |
| 01 — fundamento reproducible | pnpm/Next estable/TS estricto/Tailwind/shadcn, env validation, Docker local Postgres, `db/migrate.ts`, migraciones, seeds seguros, privilegios, CI y health. | Base vacía y segundo arranque reproducibles; checksums; extensión faltante; permisos negativos; sin secretos. |
| 02 — identidad y acceso | Auth decidido, adapter contrastado, SMTP mágico, perfiles, roles, guardas y promoción explícita. | Link único/caducado, sesión DB, A≠B, CSRF, escalada de rol y rate limits. SMTP solo contra destino autorizado. |
| 03 — núcleo transaccional | Scheduling, lock común, exclusión, disponibilidad, reserva/cancelación/reprogramación, idempotencia. Migraciones de outbox y escritura transaccional ya presentes, aunque el transporte se entregue después. | Concurrencia real 1/2/4 recursos, bloqueo/reserva, reprogramación atómica y DST; caída de proceso tras commit conserva outbox. |
| 04 — reserva pública | Dos pasos, login preservando selección, perfil, confirmación, mis citas y `.ics`. No expone reserva pública hasta que exista un canal operativo; no mostrar éxito de envío en modo desarrollo. | Playwright móvil 375 px, teclado, sin datos internos en JSON/HTML, conflicto de hueco con otra pestaña. |
| 05 — outbox y seguridad de integración | Dispatcher, inbox, HMAC, authorize/result, intentos, leases, unknown, callback retry y observabilidad. | Dispatcher concurrente; firma, replay/duplicado legítimo; caída antes/después de permiso; callback obsoleto; cancelación en vuelo. |
| 06 — workflows reales | JSON n8n importables sin secretos, Wawp/email, inbound, ACK, digest y alertas, fixtures de contrato contrastados. | Un envío autorizado real por canal y destinatario de prueba, aceptación vs entrega, rechazo vs timeout; sin reintento automático ambiguo. |
| 07 — operaciones de agenda | Admin agenda/listado, SSE/polling, pacientes, recursos, horarios, bloqueos, alta manual y estados finales. | Agenda <2 s con SSE; dos recursos reales del modelo; bloqueos atómicos; pérdida/reconexión de listener; permisos. |
| 08 — configuración e historial | Ajustes, contactos reales, preferencias, retención configurable, notificaciones/reintento y auditoría. | 120 obligatorio, versión obsoleta, canal sin destinatario, baja/alta, retries terminales y advertencia unknown. |
| 09 — endurecimiento y operación | E2E, a11y, backups/restore, despliegue Node persistente, monitorización, runbook, README y revisión clínica/legal. | `pnpm lint && pnpm typecheck && pnpm test`, suite integración/E2E, restore aislado y demo autorizada. |

La división respeta las fases funcionales, pero adelanta el esquema/outbox al núcleo: no dejar una fase que confirme citas sin registrar duraderamente sus avisos. No hace falta construir el panel para que el módulo de bloqueos/recursos tenga sus reglas y pruebas desde el PR 03.

### Despliegue y reversión

- Entornos separados: local/CI con Postgres real y adapters de prueba que se identifican como tales; preproducción con credenciales de prueba autorizadas; producción con destinos reales. Nunca simular un envío como real.
- Aplicar migraciones compatibles antes del código y ejecutar preflight. Desplegar con reserva pública cerrada hasta SMTP Auth, dispatcher, contacto real y flujo de prueba estén listos.
- Habilitar reserva y transporte por configuración operativa; monitorizar cola/latencia/errores. Retirar tráfico o pausar dispatcher ante incidente, sin descartar outbox.
- Rollback de código solo si compatible con el esquema; migraciones aplicadas son inmutables y la corrección se hace hacia delante. No restaurar un backup antiguo para arreglar un bug sin plan de pérdida de reservas.
- Backup diario cifrado y restore aislado documentado; objetivo provisional RPO ≤24 h con dumps, RTO a medir en ensayo. Con necesidad inferior, diseñar WAL/PITR antes de prometerlo.
- TLS con verificación de CA/hostname en conexiones remotas, además de la red privada; `sslmode=require` por sí solo cifra pero puede no autenticar al servidor según configuración.

