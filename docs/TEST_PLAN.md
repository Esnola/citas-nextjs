# Plan de pruebas de aceptación

## 9. Matriz de prueba y criterios demostrables

### Concurrencia y transacciones — Postgres real

1. Un recurso, diez peticiones al mismo instante con claves distintas: exactamente 1 creación y 9 conflictos; dos recursos: 2 y 8; cuatro recursos libres: 4 y 6, sin límite artificial de tres.
2. Diez solicitudes con una misma idempotency key: una cita, un evento de creación, mismo resultado y ningún duplicado de outbox. Misma key y cuerpo distinto: conflicto.
3. Citas adyacentes aceptadas; solapadas rechazadas por `23P01`, incluso vía SQL de prueba que evita la precomprobación.
4. Barreras de concurrencia entre reserva/bloqueo, reserva/desactivación, reserva/cambio de duración y dos reprogramaciones. Afirmar estado final e historial, no solo HTTP.
5. Fallo al insertar un recordatorio o una auditoría revierte la reserva; fallo después del commit antes de responder se recupera con idempotencia.
6. Destino ocupado al reprogramar: original confirmada y recordatorios originales intactos. Un sucesor máximo; ningún bloqueo liberado a medias.
7. Cambio de reglas deja existente pero no permite nueva reserva fuera de ellas. Estado completed/no_show no puede liberar una cita futura.

### Tiempo y disponibilidad

- Tramos partidos, 30/45/90 min, fin exacto de tramo, medianoche, años bisiestos, horizonte y mínimo en los límites.
- Madrid: 29/03/2026 y 25/10/2026; Nueva York: 08/03/2026 y 01/11/2026. Probar rangos que crucen la transición, no solo fechas con horario ordinario 09:00.
- Hora inexistente omitida, hora ambigua con dos UTC y etiquetas distinguibles, duración real correcta. Comparar resultados con instantes de referencia independientes.
- Cita exactamente a 2 h, a menos de 2 h con force, offsets pasados, baja antes de dispatch, cambios de preferencias y duración original inmutable.
- Catálogo de huecos con `includeTaken`: ningún recurso, cantidad de plazas, nota ni detalle del bloqueo.
- Rendimiento <300 ms para mes completo en dataset y hardware documentados (por ejemplo 10 recursos y 24 meses de historial), midiendo percentiles calientes y fríos; no declarar cumplimiento por intuición.

### Integración de notificaciones

- Dos dispatchers reclaman a la vez: un intento por fila; dos permisos para el mismo intento: solo uno autoriza envío.
- Timeout antes de permiso se recupera; timeout después de posible envío produce unknown, no reenvío silencioso.
- `accepted` dos veces no cambia `accepted_at`; callback firmado y reintentado después de 5 min con firma nueva devuelve mismo resultado; replay antiguo se rechaza.
- Token/attempt ausente, ajeno o obsoleto nunca finaliza el intento actual; evidencia tardía aceptada se conserva e impide otro envío.
- Cancelación antes de permiso impide envío; después de permiso deja incidente trazable y no promete abortar el proveedor.
- ACK delivered/read antes o después del callback se reconcilia por ID externo y nunca regresa de leído a pendiente.
- 429 inequívoco respeta Retry-After; credencial inválida terminal; chat inválido skipped; cinco intentos máximos; primer rechazo no genera seis intentos por error de interpretación.
- BAJA detiene pendiente, ALTA no resucita una notificación antigua, digest duplicado no duplica mensajes, contacto desactivado deja de recibir.
- Contratos usan solo variables permitidas, sin datos clínicos. Un error de alerta no genera un bucle ilimitado de alertas.

### Seguridad, UX y operación

- Paciente A no puede leer/cancelar/reprogramar/descargar `.ics` de B; tampoco adivinar la existencia por el error. Escanear JSON y HTML para `adminNotes`, `resourceId`, datos de clínica internos y secretos.
- Paciente no accede a admin, SSE ni retry; rol revocado deja de ser válido; protección CSRF, validación de Origin y rate limits compartidos.
- E2E reserva autenticada, login inicial, pérdida del hueco durante login, cancelación, reprogramación, alta manual, segundo recurso, bloqueo y reintento.
- 375 px sin scroll horizontal, teclado/foco, `aria-live`, contraste AA, vacío/carga/error/sin permiso/éxito. Toast no sustituye el error en línea.
- Señales SSE sanas <2 s, fallback 15 s visible, recuperación tras caída de listener sin depender de replay inexistente.
- Bundle `.next/static` sin secretos; logs sin tokens/teléfonos completos; DB no expuesta; restauración de backup validada con conteos y prueba de autenticación/agenda en entorno aislado.

**Estado de ejecución:** son pruebas planificadas, no realizadas. En Fase 0 no existe código de producto que permita declarar verde `pnpm lint`, `pnpm typecheck`, `pnpm test` o Playwright.

