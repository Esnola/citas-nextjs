# Fase 7 — Calendario gráfico — NO PROBADO

## Interfaz compartida

`src/components/appointment-calendar.tsx` integra un mes gráfico y los horarios
del día seleccionado. Lunes primero, meses/días en español, horas de 24 h,
flechas de navegación, hoy marcado y selección explícita de hora.
Paleta, tipografía, botones y estados de foco existentes. Paneles mes/horas
en paralelo a partir de 480 px de ancho del contenedor y apilados por debajo.

Se utiliza en:
- `/reservar` y la portada de reserva.
- `/mis-citas/[id]/reprogramar`, conservando sesión y límites actuales.
- Administración → Cita manual.
- Administración → Agenda → Gestionar cita → Cambiar día y hora.

El selector no muestra asignaciones internas, capacidad ni nombres de recursos.
Se elimina la asignación manual de la creación desde esta pantalla: el servicio
existente asigna automáticamente. La configuración avanzada de horarios y los
bloqueos previos se conservan, no se rediseñan en esta fase.

## Disponibilidad y concurrencia

Una consulta mensual al endpoint existente `/api/v1/availability`, con
`includeTaken=true`: no se hacen 31 peticiones por mes. Rango desde el primer
día incluido hasta el primero del mes siguiente excluido (28–31 días).
Se respeta la zona de clínica también al agrupar días; `publicReadiness` la
transmite al asistente, sin publicar datos nuevos de pacientes.

Días sin horas disponibles deshabilitados; horas ocupadas visibles pero
deshabilitadas en los días seleccionables. No se generan huecos localmente.
Durante la carga, las horas del mes anterior no se reutilizan. AbortController
descarta respuestas obsoletas. Carga, mes sin huecos, error y reintento explícitos.
Las selecciones restauradas tras login se contrastan con la disponibilidad
antes de habilitar Continuar.

El servidor continúa siendo autoritativo: antelación, horizonte, horarios,
bloqueos, ocupación y ventana de cambio intactos. `SLOT_TAKEN` al confirmar
devuelve al paciente al calendario y lo actualiza sin perder la cita anterior.
Administración también limpia y actualiza el selector tras errores.
La creación manual gráfica usa la disponibilidad normal y `force=false`;
ya no ofrece saltarse antelación desde este formulario. La API no cambia.

## Efectos y entrega

Reprogramar llama exactamente a los endpoints/servicios actuales: conserva el
flujo transaccional de cancelación y sucesora. Sin avisos nuevos ni cambios al
outbox, Wawp, n8n, Google Calendar, flags o allowlist.

Sin dependencias nuevas, migración ni cambios de esquema. No necesita pg_dump
por cambios de BD; se aplica el despliegue habitual del código.

**NO PROBADO:** solo lectura y revisión estática; sin tests, lint, tipos, build,
E2E, arranque, capturas Before/After ni envíos reales.
