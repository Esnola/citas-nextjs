# Fase 6b — Email editable por administración — NO PROBADO

Un administrador autenticado puede editar directamente el correo de un paciente
desde su ficha. Se elimina el campo de solo lectura y el texto de verificación.
El guard `admin(actor)`, el tipo de cuenta paciente y la versión del perfil se
mantienen; la fila se bloquea al editar.

El servidor valida formato, máximo 255 caracteres y normalización a minúsculas.
La restricción única existente de PostgreSQL impide usar el correo de otra
cuenta, incluso ante carreras; en edición devuelve HTTP409
`EMAIL_ALREADY_IN_USE` con mensaje en español. No se fusionan ni reasignan
usuarios. Sin migración.

Solo si cambia el correo por esta vía administrativa:

- Se guarda directamente y se marca `emailVerified` con la fecha de aprobación
  administrativa, para que el guard existente de perfil completo no exija
  después una verificación adicional del cambio. **No acredita posesión del
  buzón**: se trata de la excepción de confianza administrativa solicitada.
- Se revocan las sesiones del paciente y los tokens de acceso pendientes de las
  direcciones antigua/nueva para no conservar accesos anteriores al cambio.
  Guardar no manda correo, enlace ni otra notificación. Iniciar sesión después
  sigue usando el mecanismo normal de acceso por email.
- Se audita `patient.email_changed_by_admin` con actor e ID del paciente, sin
  incluir las direcciones en la auditoría. También se conserva `patient.saved`.
  Todo ocurre en la misma transacción.

Si el correo no cambia, no se modifica su marca de verificación ni se revocan
sesiones por este motivo. El alta nueva mantiene su comportamiento anterior.
No se reescriben snapshots de citas o destinatarios pendientes: el dispatcher
existente omite avisos al correo antiguo al detectar el contacto cambiado.

El propio paciente no puede editar email mediante `updateProfile` (schema
estricto sin campo email). Auth y su verificación por enlace no se modifican.

**TODO NO PROBADO:** revisión estática únicamente. Sin tests, lint, tipos,
build, E2E, arranque, capturas ni cambios reales en cuentas. No se ha enviado
ningún correo, leído secretos ni accedido al servidor.
