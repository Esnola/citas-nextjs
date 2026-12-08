# Decisiones de diseño · 08/12/2026

## 2. Supuestos y decisiones para `docs/DECISIONS.md`

| ID | Decisión |
|---|---|
| D01 | Clínica única; recursos = plazas que pueden atender en paralelo. Valor inicial: un recurso. No se inventa un profesional compartido. |
| D02 | Zona de clínica `Europe/Madrid`; interfaz es-ES y 24 h; UTC para instantes. La zona del paciente solo cambia presentación, nunca el significado de un horario reservado. |
| D03 | Duración inicial 30 min, configurable 5–480; sin buffers ni servicios. Las citas existentes conservan el intervalo y duración originales. |
| D04 | Horario inicial lun–vie 09:00–13:00 y 15:00–19:00; sáb 09:00–13:00; domingo cerrado. Reglas con intervalos locales, sin cruzar medianoche. |
| D05 | Horizonte: instante de evaluación más 60 días naturales conservando la hora local en la zona de clínica, sin extender al final del día. Antelación mínima 120 minutos transcurridos. Intervalos de ocupación siempre `[inicio, fin)`. |
| D06 | Cancelar y reprogramar hasta el instante `starts_at - 24 horas transcurridas`, inclusive. Administración puede omitir esa ventana; no puede solapar citas. |
| D07 | Reserva exige sesión de enlace mágico por correo y al menos un canal de negocio habilitado y autorizado. Nombre y teléfono se completan antes de confirmar. No se reserva antes del login ni se mantiene un hueco bloqueado mientras llega el correo. |
| D08 | El objetivo de 60 s excluye latencia del proveedor de correo; el sistema no garantiza una primera autenticación completa en ese tiempo. La selección de hueco se conserva al volver del enlace y se revalida. |
| D09 | `force` administrativo solo omite antelación mínima. No permite inicio pasado ni omite horario, rejilla, recurso activo, horizonte, bloqueos, intervalo válido ni exclusión. La ventana de cancelación se omite por rol, no por `force`. |
| D10 | Cambios de horarios, duración y desactivación de un recurso no alteran citas confirmadas. Se muestran advertencias y recepción resuelve las excepciones. Un bloqueo puntual nuevo, en cambio, se rechaza si pisa citas confirmadas. |
| D11 | Reprogramar crea una cita nueva y cancela la anterior en una única transacción. Solo una sucesora por cita. Si el destino falla, la cita original sigue intacta. |
| D12 | Recordatorios por defecto: 10080, 1440 y 120 minutos transcurridos; se deduplican, ordenan y fuerzan a contener 120. De 120 a 20160 minutos. |
| D13 | Cambiar offsets afecta a reservas futuras, no reescribe automáticamente el pasado. Bajas y desactivaciones de canal sí bloquean envíos pendientes. No se reactiva automáticamente lo previamente cancelado por una baja. |
| D14 | Una pausa global de canal suspende sus envíos y muestra advertencia operativa; no permite “colar” envíos ya prohibidos. Reservas nuevas exigen al menos otro canal utilizable. Una baja individual marca lo afectado `skipped`, no un fallo a reintentar. |
| D15 | Ningún destinatario ficticio habilitado: contactos de recepción inicialmente vacíos o inactivos. Antes de producción se exige configurar al menos un contacto real validado. No se envían pruebas sin aprobación y número de prueba. |
| D16 | Formulario conserva primera visita y seguro opcionales del brief. Motivo es opcional y limitado; nunca pasa al payload de mensajería, a SSE, a enlaces, al `.ics` ni a logs. |
| D17 | Enlaces de gestión abren la aplicación y requieren sesión del titular. No son secretos que otorguen acceso por sí mismos. El `.ics` también exige autorización y no publica URL privada de calendario. |
| D18 | Plantillas de negocio viven en n8n, con versión identificable registrada por intento; solo variables permitidas. Auth usa su plantilla SMTP separada. |
| D19 | No borrado físico de recursos, pacientes o citas mediante CRUD ordinario. Retención, supresión y anonimización requieren procedimiento aprobado; no se ejecuta borrado automático de datos de salud por una cifra inventada. |
| D20 | Cuentas de administración nominales. `ADMIN_EMAILS` solo puede promover al verificar el correo; nunca confiar en un email declarado sin verificar. Las guardas consultan el rol vigente en base de datos, no una copia obsoleta del navegador. |

### Configuración temporal y cambios de hora

- Una regla semanal guarda `weekday` de 0 a 6 y horas locales sin zona. Se expande para cada fecha usando la zona IANA de la clínica.
- La rejilla se ancla al comienzo de cada tramo semanal. Para duración 45 min y tramo 09:00–13:00: 09:00, 09:45, 10:30, 11:15, 12:00; no se ofrece 12:45.
- Un inicio local inexistente durante el salto de primavera se omite; no se desplaza silenciosamente a otra hora. Si el límite local del tramo no existe, se toma el primer instante válido posterior, se registra la resolución y se siguen descartando los inicios nominales inexistentes.
- Un inicio local ambiguo en otoño puede producir dos instantes distintos. Se ofrecen ambos si su duración real cabe en el tramo. Etiquetas con zona/offset distinguen las dos ocurrencias de la misma hora.
- Para límites ambiguos del tramo: apertura usa la primera ocurrencia y cierre la última. Para cada inicio válido, el fin se obtiene añadiendo la duración en minutos **transcurridos**. Nunca se crea una cita cuya duración real difiera del snapshot.
- Se deduplica por instante UTC, no por texto local. Dos etiquetas locales iguales en un cambio de hora no implican el mismo hueco.
- La implementación elegirá primitivas de la librería que permitan detectar ambigüedad explícitamente; no confiar en la conversión silenciosa por defecto. Si `date-fns` + `@date-fns/tz` no ofrecen esa detección de forma segura en las versiones fijadas, se justificará un adaptador de zona compatible antes de codificar, no aritmética manual.
- Horizonte por días naturales en la zona de clínica; ventanas de 2/24 h y offsets por duración transcurrida. Las pruebas documentarán esta diferencia en días de 23 y 25 horas.
- Cambiar la zona horaria de clínica se permite solo sin citas futuras confirmadas. Si las hay, `409 TIMEZONE_CHANGE_REQUIRES_REVIEW`: no reinterpretar masivamente reglas, bloqueos ni citas.


## 10. Preguntas que realmente bloquean

**No hay preguntas clínicas necesarias para terminar este diseño.** Se aplican todos los valores por defecto y se avanza con documentación.

### Antes de implementar

No se necesita aprobación adicional para Auth: se respeta v5 explícita, con `5.0.0-beta.32` fijada y el riesgo de prerelease registrado. Next queda en estable `16.5.1`. Se valida compatibilidad con la versión LTS de Node elegida para despliegue antes de instalar; el coordinador ha encontrado Node 26.2.0 y pnpm 12.21.0 en el Mac, que no obligan a adoptar ese runtime en producción. Para ejecutar integración local hace falta arrancar un daemon Docker: existe CLI, pero el socket de OrbStack estaba indisponible en la comprobación. Esto bloquea ejecutar esas pruebas, no el diseño ni la escritura de documentación.

### Antes de activar producción, no antes de diseñar

- Credenciales SMTP, n8n y Wawp; dominio HTTPS, teléfono de prueba autorizado y contactos reales. Sin ellos se implementa y prueba el adapter con error claro, pero no se afirma entrega real.
- Confirmar que los recursos activados representan atención simultánea real. Por defecto solo uno; no activar dos si una sola persona debe atenderlos sin otra restricción de capacidad.
- Aprobar documentos de privacidad, base jurídica, encargados/transferencias, opt-out, retención y tratamiento de notas/seguro. No afirmar que el consentimiento explícito sea la única base posible del artículo 9; corresponde revisar la aplicable con la clínica.
- Si se exige **cero duplicados externos incluso tras timeout**, comprobar idempotencia/consulta del proveedor. Sin soporte verificable, esa garantía bloquea la salida con tal criterio; se propone aceptar cola con estado desconocido y resolución manual.
- Si pacientes sin correo deben reservar en v1, cambia la autenticación; el valor por defecto exige correo. No añadir OTP o enlaces WhatsApp portadores de acceso sin decisión.

Horarios, sábados, textos, ventana de cancelación y volumen no detienen el trabajo: ya tienen supuestos. Nombre/dirección reales y destinatarios se configuran antes de abrir a pacientes, nunca se convierten en seeds enviables inventados.

