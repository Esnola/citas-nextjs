# Fase 3 — verificación integrada local, sin proveedor

## Entorno y ejecución

Base aceptada F2: freeze corregido, tar SHA256
`90146f97eff2ab33aaea6a5ea0167a0e84209a657d784c8a6cbee24be5b53827`.
17 correcciones incorporadas por hash antes de esta verificación; no se tocaron
migraciones001–005, package/lock ni documentos históricos Fase1/Fase2.

Worker privado independiente `ws-L3tBbAdVaaDwDnrpXvS7UP`, fuente
`/workspace/citas-nextjs`, Node22.23.5, pnpm12.26.0, PostgreSQL15.20 **nativo real**,
Chromium Playwright. Sin Docker probado, Git/remoto/PR, escritura Mac ni despliegue.
Sin credenciales del usuario ni envíos reales SMTP/WhatsApp. Claves generadas
efímeramente solo en el worker, excluidas del paquete y de los reporters.

Se valida **ambas** TEST URLs antes de construir pools y `current_database()`
exacto antes de migración/seed/fixture/cleanup. Los entrypoints F2 corregidos
permanecen cubiertos por23 regresiones de rechazo. El nuevo E2E usa el mismo
`withTestFixtures`; cierre de pools en finally incluso si falla cleanup.
Launcher E2E recibe secretos solo por entorno hijo, nunca webServer.env serializable.
Los tres launchers generales fuerzan NOTIFICATIONS_ENABLED=false y vacían URL y
claves de integración heredadas. Regresión sobre spawn real RED/GREEN con entorno
live ficticio: el hijo no lo hereda, el original no muta. Solo la prueba HTTP
específica habilita explícitamente su receptor local y secretos efímeros.

Comando final: `pnpm verify`. Ejecuta lint, typecheck, todos los tests,
production build, todos los E2E y auditorías total/producción; rechaza omisiones.
Resultado y conteos definitivos quedan en `evidence/check-results.json`,
`evidence/unit-results.json` y `evidence/e2e-results.json` del paquete de evidencia
separado. El empaquetado comprueba códigos0, tests sin pendientes ni fallos y
manifiestos SHA256, antes de escribir freeze-ready.json.

## Cobertura nueva

- SKIP LOCKED dos dispatchers/30 filas, máximo25 por claim y ledger durable.
- Claim no consume presupuesto; permiso único incluso invocación duplicada,
  inboxconflict, token obsoleto y serialización por destinatario.
- Crash antes del permiso reencolable, después unknown terminal; no retry de
  timeouts/5xx/proxy_error/429 sin prueba de rechazo previo al efecto.
- Backoff/jitter/Retry-After, terminales y número/baja/bloqueo skipped.
- Callbacks duplicados, aceptación estable, resultados contradictorios,
  aceptación tardía y conservación del intento nuevo, con/sin callback nuevo.
- Lease huérfano resuelto aunque el resumen ya sea accepted, sin reenviar.
- Servicio real de cancelación desde unknown marca invalidación y alerta por
  aceptación posterior; no propaga motivo libre.
- Cancelación/clinic_noticeTTL24h y recordatorio ya iniciado: skip sin permiso.
- Clinic_notice creación/cancelación/cambio resuelve el evento durable real
  `created/cancelled/rescheduled`; variables permitidas sin notas/seguro/motivo.
- HMAC bytes exactos, método/ruta/ID/key/timestamp, clave previa y replay;
  HTTP real sin firma, firma inválida, ID distinto, tamaño excesivo, paquete viejo
  aun con inbox conocido y callback legítimo recién firmado.
- Loop HTTP Next → receptor **local de contrato** → authorize/result Next,
  redelivery y callback duplicados → un solo contador local de efecto.
  Ese contador no es un envío y no se presenta como n8n/proveedor real.
- Digest encola solo recuento y deduplica; inbound/ACK cerrados aun con HMAC n8n.
-21 pruebas sobre exports n8n: Code/IF con fakes explícitos, plantillas,
  firma, gates, Credentials referenciadas, timeoutHTTP y no retry de efectos;
  prueba cruzada adicional usa implementación exportada y schemas reales de Next.
- Admin autorización a nivel handler/servicio, filtros/cursor microsegundos,
  destinatario enmascarado y payload allowlist, retry concurrente/auditado,
  riesgo unknown explícito, techo20 y estados/citas no reintentables.

## Navegador e inspección visual

Se conservan los8E2E F2 y se añade recorrido formal admin:
`/admin` → historial → filtrar unknown → detalle → razón → checkbox requerido →
confirmar con teclado → pending/presupuesto10 → dos auditorías coherentes
(evento del intento y registro general), una transición. Anónimo401, revocación
de rol403 inmediata y redirección UI sin permiso.

Capturas reales lista/detalle375/768/1440. Inspeccionadas: advertencia destacada,
etiquetas y foco accesibles, filtros avanzados plegables, destinatario oculto,
error normalizado visible y sin desbordamiento horizontal. No hay nueva marca
ni estilos globales; se reutiliza DESIGN/Button/tokens F1/F2. Screenshots
`notifications-list-*.png` y `notifications-unknown-*.png` en evidencia.
El script de paseo aislado del stream admin también obtuvo15checks; no se suma
a los E2E formales ni se presenta como otro entorno de producción.

## Hallazgos y correcciones antes del freeze

Revisión estática independiente encontró aceptación tardía A mientras B ya estaba
autorizado. Se reprodujo RED: B quedaba authorized/sin fin. GREEN: callback B
conserva resumen accepted y termina su ledger/libera permiso. Variante RED sin
callback B dejaba exclusión permanente: barrido separado de lease de destinatario
huérfano, GREEN manteniendo accepted y sin retry.

Se añadió invalidaciónunknown en el caller real, TTL para cancelaciones ligadas
a cita y aviso explícito de resultados contradictorios. La frontera HTTP faltante
quedó cubierta con servidor Next y PostgreSQL reales.

Integración admin produjo RED por códigos solo uppercase (engine lower-snake)
y ausencia de auditoría sin intento; GREEN conserva códigos técnicos seguros y
auditoría general atómica con FK de actor real. El primer verify integrado falló
por actor ficticio fijo12 de test del stream: corregido a usuario admin real
efímero y finally de cierre. No se omitió ni relajó ningún test.

## Límites no verificados y puertas pendientes

- No importación/activación en n8n, HTTP Custom Auth real, rawBody de su versión,
  transporte SMTP real ni Wawp real. Contratos con fakes no los acreditan.
- Wawp cerrado antes de authorize hasta fixture real de aceptación/rechazo y
  decisión de idempotencia. No se inventó parser `message_id` ni exactamente una vez.
- SMTP nativo no expone timeout15s; gate cerrado hasta relay/deadline acreditado.
- Origen Wawp sin HMAC publicado: inbound/ACK503 hasta protección acreditada.
  No se declara entrega/leído ni procesamiento BAJA/ALTA productivo.
- SMTP Auth/Nodemailer peer, política legal, operación/restore, monitorización y
  demo con destinos/textos autorizados siguen pendientes. No se solicitaron
  secretos por chat ni se habilitó una configuración del usuario.
- Sin agenda/SSE/CRUD completo Fase4 ni despliegue/endurecimiento completo Fase5.
