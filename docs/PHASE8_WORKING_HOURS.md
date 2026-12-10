# Fase 8 — Horario laborable — NO PROBADO

## Existente y reutilizado

- `availability_rules` (migración 002) ya almacena días semanales y múltiples
  tramos por capacidad interna, con CHECK de horas y exclusión de solapamientos.
- `administration.saveRules` y `/api/v1/admin/availability` ya reemplazan reglas
  con control de versión, auditoría y lock transaccional de planificación.
- `scheduling.catalog` y `repo.rules` ya generan disponibilidad exclusivamente
  desde reglas activas de atención activa, descontando ocupación y bloqueos.
  La reserva/reprogramación valida otra vez el catálogo dentro de su transacción.
- El calendario gráfico de pacientes y administración usa ese mismo catálogo.
- `citas_app` ya tiene SELECT y DML sobre reglas y UPDATE de la versión interna.
  La aplicación no necesita ni adquiere DDL.

No se crea otra tabla ni otra fuente de horario. **Sin migración, cambios de
esquema, permisos nuevos ni valores laborables sembrados automáticamente.**
No hace falta el pg_dump condicional para migraciones de esta fase.

## Edición

`WorkingHoursEditor` aparece en Administración → Horario laborable y al final
de Configuración. Sustituye al editor técnico de recursos/horarios, sin exponer
asignaciones internas en el nuevo formulario.

Semana de lunes a domingo, abierto/cerrado, añadir/quitar varios tramos por día.
Campos de texto `HH:mm` con patrón de 24 h explícito, no un selector nativo que
pueda mostrarse en 12 h según el dispositivo. Se conserva el estilo de
Configuración y su rejilla adaptable de 1/2/3 columnas.

Un día abierto necesita algún tramo; quitar el último lo cierra. Cerrar un día
conserva sus tramos en el borrador por si se vuelve a abrir antes de guardar;
al guardar, los días cerrados no generan reglas. Se puede guardar toda la semana
cerrada. No se añaden horas por defecto al abrir días ni se guardan cambios solos.

Validación cliente y servidor: horas válidas `00:00`–`23:59`, apertura anterior
al cierre y tramos del mismo día sin solapamientos; contiguos permitidos.
No hay tramos que atraviesen medianoche, como en el validador existente.
Mismo máximo heredado de 100 reglas y límite de cuerpo HTTP.

## API y concurrencia

`GET/PUT /api/v1/admin/working-hours`, bajo la guarda admin, comprobación de
origen, cuota y límite de cuerpo actuales. PUT exige `If-Match`.
Su ETag es SHA-256 del estado ordenado de reglas, capacidades/versiones/activación
y zona de clínica. Cualquier cambio concurrente devuelve HTTP412 y pide recargar,
sin sobrescribir; falta de precondición devuelve428.

Lectura y escritura usan el lock transaccional compartido de planificación.
Guardar aplica la semana a todas las capacidades internas actuales (también
inactivas), sin crearlas, activarlas ni cambiar cuántas atenciones simultáneas
admite el centro. Incrementa sus versiones para invalidar formularios antiguos.
Así no quedan huecos por otra capacidad con un horario anterior.

Si antes había horarios diferentes entre capacidades activas, se avisa y se
exige confirmación para unificar. Se muestra el primero ordenado por ID como
punto de partida; no se hace una unión silenciosa de horas. Si no hay ninguna
activa, se informa de que guardar no habilita atención ni reservas. Si no hay
ninguna configurada, se deshabilita guardar. Los endpoints técnicos anteriores
siguen disponibles para administración técnica; no deben emplearse para volver
a introducir horarios distintos si se quiere mantener una semana única.

Auditoría `availability.weekly_replaced`, con actor, sin datos de pacientes.
El trigger de reglas existente invalida la agenda SSE. Tras guardar, el admin
actualiza la agenda y la revisión local del selector; las consultas posteriores
de ambos calendarios usan las reglas nuevas. Una selección abierta en otro
navegador sigue siendo una instantánea: el servidor la revalida al confirmar.

## Citas y efectos

Solo se modifican reglas, versiones internas y auditoría. **No se modifican,
cancelan ni reprograman citas existentes**, aunque queden fuera del nuevo horario.
Se devuelve su recuento informativo. Sin nuevos avisos, eventos Google,
operaciones de outbox, cambios de flags/allowlist, festivos ni excepciones nuevas.

**NO PROBADO:** solo lectura y revisión estática del código. Sin tests, lint,
tipos, build, E2E, arranque, capturas Before/After ni acceso a BD/servidor.
