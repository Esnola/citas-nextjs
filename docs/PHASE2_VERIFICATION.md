# Fase2 — evidencia ejecutada y límites

Worker privado nuevo `ws-7iQHLFHvsut8vxHFRji3Li`,4vCPU/8GB.
Node22.23.5 LTS, pnpm12.26.0, PostgreSQL15.20 nativo real; sin Docker en este worker.
No se ha utilizado ni modificado el Mac, producción ni destinos externos.

## Cadena final

`pnpm verify` falla sin ambas TEST_* seguras y ante cualquier test omitido.
Log individual y códigos en `evidence/checks/*`, `evidence/check-results.json`,
`unit-results.json`, `e2e-results.json`.
94 tests unitarios/integración/HTTP y8 pruebas Playwright pasaron sin omisiones;
lint, TypeScript, build y auditorías total/producción también pasan.
Baseline inicial original:17/17 pruebas reales. Delta final F1 integrado aporta23
casos adicionales de aislamiento/preflight; no se atribuye esa mejora solo a Fase2.

## Pruebas a través de endpoints HTTP reales

| Criterio | Evidencia |
|---|---|
|10 peticiones simultáneas a un instante|1/2/4 recursos→exactamente1/2/4 creaciones; resto409|
|Misma idempotency key ×10|Una cita/evento,4 avisos, mismo resultado; otro cuerpo409|
|Asignación interna|Ningún resourceId/adminNotes/capacity en JSON/HTML paciente|
|Exclusión|Adyacencia válida; inserción solapada directa23P01|
|Reintento23P01|Trigger fixture falla2→tercera transacción válida; fallo permanente máximo3|
|Bloqueo/reserva|Exactamente un ganador; bloqueo multi-recurso todo o nada|
|Bloqueo/reprogramación|Si pierde cambio conserva original; si gana crea una sucesora|
|Configuración|Desactivación leída después del lock, duración original inmutable, If-Match obligatorio|
|Atomicidad|Fallo de outbox revierte cita/evento; destino ocupado revierte original+avisos|
|Durabilidad|Commit directo del servicio, SIGKILL del grupo servidor, reinicio y retryHTTP recupera misma cita/outbox; no inyección entre commit HTTP y respuesta|
|Cancelación|No-op repetido; invalida pendientes; sin razón libre en mensajes|
|Autorización|A no lee/cambia/cancela/descarga ICS deB; rol y Origin vigentes|
|Perfil|E.164 válido, rechazo rol/campos desconocidos, aceptación versionada|
|Ventanas|120min y horizonte en límites puros;24h en endpoint;admin omite solo ventana/notice|
|Recordatorio|120 forzado en política;alta forzada<2h registra excepción y no inventa aviso pasado|
|Calendario|ICS UTC autenticado, sin notas ni seguro, nombre, teléfono o email|
|Startup|Launcher soportado rechaza env inválida antes de Ready;hook adicional|

## Tiempo y experiencia real de paciente

Gaps/folds Madrid29/03 y25/10/2026, NuevaYork08/03 y01/11/2026:
se omiten inicios inexistentes, se ofrecen dosUTC en hora ambigua y etiquetas distintas;
apertura/cierre y duración real validadas. Horizonte de día natural23/25h frente a horas
transcurridas, rejilla45/90min, año bisiesto y fin exacto probados.

Playwright:375/768/1440px sin scroll horizontal; teclado375 (radio, Tab/Enter, foco paso2);
reserva→confirmación→cambio→cancelación desde controles reales; selección conservada al
ir al login, otra pestaña consume el hueco por HTTP real y UI muestra conflicto inline.
Sesión fixture marcada y Auth deshabilitado: no se simula SMTP exitoso.
Capturas reales en evidence; dirección/revisión visual en PHASE2_DESIGN.md.

## Rendimiento medido

`performance.json`: mes completo,10 recursos,7310 citas históricas completadas de24meses,
6 peticiones HTTP al Next dev del worker. Primer pase observado125.6ms, siguientes
115.8–126.1ms (otra corrida final queda en el JSON). Inferior300ms en este escenario.
No es un SLA de producción ni caché de disco fría: “coldMs” es la primera medición
del escenario en proceso ya iniciado. Sin benchmarking del Mac, Docker o despliegue.

## Provisionado real

Base vacía `citas_phase2_fresh_test`:001–005 aplicadas y segundo migrate/seed idempotente;
todos los gatesfalse, contactosinactivos/valorNULL y outboxvacía. Se retiró pgcrypto
como DBA solo en test:el runner rechazó migrar sin elevar citas_app; restaurada extensión,
migración de nuevo correcta. Logs `fresh-database.log` y `pgcrypto-preflight.log`.
No se reescriben001–004 y sus hashes se comparan contra Fase1 final.

## Límites explícitos

- Sin dispatcher/transporte/workflows, envíos externos, aceptación o entrega reales.
- Sin despliegue, DNS/TLS externo, revisión legal, backup/restore ni SLA productivo.
- No CRUD admin completo, selección de recurso manual, alta paciente nueva ni SSE en Fase2.
- Build completo en22.23.5;22.12.0 valida launcher+health y rechazo de env, no se repite
  toda la cadena en cada versión de Node. Node mínimo usa strip-types experimental explícito.
- Auth prerelease y Nodemailer fuera peer persisten como riesgo F1; auditoría0 no acredita
  compatibilidad SMTP real ni elimina riesgos desconocidos.
- Cancelar con proveedor en vuelo se resolverá en Fase3; no promesa de aborto externo.
- NativePostgres15 verificado; DockerCompose no ejecutado, nunca presentado como comprobado.

Las credenciales efímeras se generan exclusivamente en el worker, no se exportan.
Manifiestos/diff y scan de secretos forman parte de la entrega; sin env,node_modules,
.next,test-results ni archivos de navegador con cookies.


## Recongelación tras revisión independiente

La primera entrega (65 tests/7 E2E) quedó superada, no aceptada para copia.
H1/H2 se reproducen con mocks de las entradas reales de HTTP y navegador: DB real
distinta para cada rol y fallo de conexión no autorizan migrate, seed, fixtures,
cleanup ni lanzamiento. Los únicos SQL admitidos antes de autorización son probes
`current_database`; ambos pools siempre se cierran. El lifecycle compartido obtiene
los pools del helper F1 exacto, exige autorización en setup/beforeEach y revoca
autorización antes del cleanup. Se prueban también cierre tras error de trabajo o
cleanup, cleanup único y rechazo de acceso después de cerrar.

23 regresiones adicionales de lifecycle:20 casos de entradas reales (HTTP hooks,
los dos escritores de booking E2E, cuenta E2E, globalSetup y launcher) más3
caminos positivos/error de lifecycle. Logs safety-red/safety-green conservan el
antes/después; RED es una selección deliberada, no la cadena final.

H3 se reproduce con3 fallos HTTP422 frente201. La sucesora ahora filtra, bajo el
mismo lock, canales del snapshot que aún estén autorizados. Preferencia WhatsApp
retirada, optout de proveedor y pausa global dejan sucesora email y ningún pending
nuevo al canal retirado; retirar ambos devuelve422 sin modificar original/outbox.
La cancelación ordinaria filtra también sus avisos nuevos sin impedir cancelar.
Reservas nuevas siguen validando estrictamente los canales pedidos.

`/reservar` y `/reservar/confirmacion/[id]` son rutas canónicas comprobadas por
HTTP y E2E; confirmación reutiliza ownership y DTO del detalle. Retorno login
apunta a `/reservar`; `/` se mantiene compatible. El límite de fecha del wizard
usa Temporal.PlainDate, con regresión de fin de mes/año, bisiesto e inválidos.

La revisión estática no equivale a certificación de ausencia de defectos. Quedan
fuera del patch: dispatcher/revalidación justo antes del envío, plantillas clínicas
dependientes del evento, CRUD administrativo/ETag completo, cuotas de
cancelación/reprogramación y barreras de carrera más exhaustivas. Las carreras
existentes no prueban de forma determinista todos los órdenes posibles.
