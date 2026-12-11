# Dirección visual provisional — Citas

## Cambio limitado desde el aviso — NO PROBADO

`/c` (enlaces nuevos) y `/cambiar-cita` (compatibilidad) muestran el mismo panel
sin redirección. Reutiliza `AppointmentCalendar`, `Button`, `booking-panel`,
`selection` y los mensajes accesibles existentes. Muestra clínica y horario
actual; los datos personales y notas se conservan en servidor y no se muestran.
Una única acción «Confirmar cambio», con selección de nuevo horario, espera,
error, recuperación de hueco ocupado y confirmación local sin entrar en la cuenta.
No ofrece navegación a otras citas desde este panel. El encabezado global conserva
«Mis citas», que sigue exigiendo su propia sesión y no recibe la autorización
del enlace. No se añaden identidad visual, tokens ni dependencias.
Sin arranque, revisión visual ni capturas por la restricción de HANDOVER §2.

No hay identidad de clínica facilitada ni marca de workspace. Estos tokens son exclusivamente una base funcional provisional, no una propuesta de identidad aprobada. No se inventan nombre, dirección, logo ni fotos de una clínica.

## Estructura y dirección

Superficie de aplicación, no landing comercial. Inicio: estado de preparación → alcance actual → acceso. Acceso: explicación de enlace → bloqueo de configuración visible → campo/acción → feedback en línea. Cuenta/admin: guarda servidor → estado honesto de próxima fase → cierre de sesión.

Se consideraron tres direcciones: institucional fría, bienestar muy redondeado y competencia serena. Se eligió competencia serena por las expectativas de una interfaz sanitaria y el escaso alcance de esta fase.

Referencias de patrones, no de identidad:
- GOV.UK/institucional: etiquetas explícitas, jerarquía de tareas, texto de limitaciones; no se toman sus colores/logo.
- Cal.com/soft consumer app: separación por superficie y controles cómodos.
- Desviación propia: la preparación, no una agenda ficticia, domina la primera pantalla; no hay capturas simuladas ni testimonios.

## Tokens

| Rol | Valor |
|---|---|
| Fondo | `#f2f6f4` |
| Texto principal | `#17332e` |
| Texto secundario | `#4b635b` |
| Acción | `#135e50` |
| Texto sobre acción | `#f6fbf9` |
| Superficie secundaria | `#e2eeea` |
| Campo/panel | `#fbfdfc` |
| Tipografía | UI sans del sistema, sin fuentes remotas |
| Escala | 14/16/20/30/36/48 px |
| Pesos | 400/500/600 |
| Espaciado | múltiplos de 4 px; margen lateral 24 px |
| Radio | controles 8 px, superficies 16 px; sin contorno con radio |
| Ancho | contenido 1152 px; acceso 512 px |
| Focus | 2 px primario, separación 4 px |
| Interacción | 44 px mínimo; feedback visible y aria-live |

Contraste dominante de valor con neutros verdosos coherentes y una acción verde profunda. Sin gradientes, ilustración decorativa, fotos de stock ni fuentes externas: esta fase prepara acceso, no comercializa atención. Solo tema claro en Fase 1; no se afirma modo oscuro.

## Revisión visual

Capturas Chromium a 375/768/1440 px. Primera revisión: jerarquía del aviso de acceso desactivado y ruido del indicador de desarrollo eran los puntos débiles; el aviso se mantiene visible antes del campo y el indicador Next se desactiva. Segunda revisión: títulos legibles, sin desplazamiento horizontal, superficies sin borde+radio y CTA de 44 px. La baja opacidad del botón desactivado no comunica una acción disponible. El texto operativo permanece con contraste suficiente.

La fotografía y una identidad definitiva se decidirán cuando existan marca y contenido de clínica. No bloquean esta base técnica.

## Kit — calendario de citas (Fase 7, NO PROBADO)

| Componente | Uso | Estados |
|---|---|---|
| `AppointmentCalendar` | Reserva y cambio de horario, pacientes y administración | Mes es-ES de lunes a domingo, hoy con punto, día seleccionado, hora seleccionada, días sin huecos y horas ocupadas deshabilitados, carga, error recuperable y mes vacío |

Reutiliza `Button`, la paleta clínica, tipografía del sistema, foco y controles
de al menos 44 px de alto. Mes a la izquierda y horas a la derecha cuando el
panel tiene 480 px disponibles; en paneles estrechos, horas debajo.
La imagen facilitada solo aporta la composición: no se adopta su tema oscuro.
Sin nueva identidad, fuentes ni colores. Sin revisión visual ni capturas por
orden de no arrancar ni probar la aplicación.

## Kit — horario laborable (Fase 8, NO PROBADO)

`WorkingHoursEditor` reutiliza campos, checkboxes, botones y la rejilla de
Configuración (1/2/3 columnas). Cada día de lunes a domingo ofrece abierto/cerrado
y uno o más tramos. Horas `HH:mm` explícitas de 24 h, sin depender del formato
12/24 h del sistema operativo. Paleta y tipografía existentes, sin nuevos tokens.
Estados: carga, vacío/no configurado, cerrado, edición, error, conflicto,
confirmación de unificación si procede y guardado. Sin revisión visual ni
capturas por orden de no arrancar ni probar la aplicación.

## Kit — hora 24 h y jornada (Fase 8d, NO PROBADO)

`ui/TimeInput` es un solo campo de texto `HH:mm` corto, con `inputMode="numeric"`.
Al enfocar abre un panel propio con título «Horario», rango 08:00–20:00 y
49 botones de cuartos de hora, en cuatro columnas, con la selección resaltada.
Sustituye el datalist de 8c. La imagen aporta composición, contornos suaves y
estado seleccionado, conservando la paleta clara/verde de la aplicación.
Escribir siempre está habilitado (00:00–23:59), sin redondear ni limitarlo a
las sugerencias. Campo de 8 rem, panel de hasta 20 rem y 560 px de altura,
desplazable y ajustado al espacio libre de la ventana, arriba o abajo del campo.
Usa portal para no quedar recortado por tarjetas; el estilo inline se limita a
coordenadas/tamaño calculados. Reutiliza Button y los tokens de la app.
Flecha abajo entra al panel; flechas y Home/End recorren horas, Enter/espacio
eligen; Escape, salida de foco o pulsar fuera lo cierran, sin atrapar el foco.
Al teclear solo dígitos se inserta `:` (0930 → 09:30) para el teclado móvil.
Al salir se valida HH:mm y se muestra error accesible en español; el patrón y
la validación existente impiden guardar valores inválidos.

Cada día tiene switch Abierto/Cerrado con la misma estructura y clases que el de
zona horaria. Mañana es el primer horario, siempre exigido en días abiertos;
switch Tarde controla exclusivamente el segundo, sin botones Añadir/Quitar.
Apagar Tarde excluye el segundo horario del guardado y preserva su borrador
solo hasta recargar. Si se reactiva sin valores previos se muestran campos vacíos,
sin inventar horas. La tarde debe empezar a partir del cierre de mañana.
Si el horario legado tiene más de dos intervalos por día se avisa y se bloquea
guardar desde este editor para evitar borrados silenciosos; requiere revisión.
Se conserva el formato de API de uno/dos intervalos activos por día abierto.
Sin cambios de contrato de API, BD ni citas. NO PROBADO; sin capturas.

## Ajuste de jornada — Fase 8e (NO PROBADO)

Switches Abierto y Tarde juntos en una fila; pistas de 40×24 px y pulgares de
16 px, manteniendo el área de botón de 44 px. Tarde queda deshabilitado si el día
está cerrado. Zona horaria conserva su tamaño anterior.

La apertura de tarde exige al menos 60 minutos de pausa después del cierre de
mañana. Su panel filtra sugerencias por ese mínimo; el cierre de tarde solo
ofrece horas estrictamente posteriores a su apertura (precisión de un minuto).
Escritura manual siempre disponible con los prerrequisitos completos, validación
al salir y comprobación al guardar. Si el mínimo queda fuera de 08:00–20:00,
no se inventan sugerencias fuera de ese rango: se informa de que se puede
escribir una hora válida del mismo día. No se envuelve a medianoche.

Cambiar un cierre de mañana válido, activar Tarde o reabrir el día ajusta una
apertura de tarde anterior al mínimo (o vacía) a cierre + 60 min, sin redondeo.
Si un cierre existente queda a la misma hora o antes, se ajusta a apertura + 1
minuto, el mínimo estricto, y se avisa de revisar el horario. Un cierre vacío
permanece vacío para que se elija expresamente. Si no cabe una tarde y un cierre
en el mismo día, se avisa y se impide guardar un horario inválido, sin cambiar
fechas ni desactivar Tarde silenciosamente. No se alteran datos al cargar.

La misma pausa se valida también en servidor tanto en el guardado global como
en el endpoint técnico previo por capacidad, antes de modificar tablas.
El cierre estrictamente posterior ya lo exige la validación existente. Sin
migración ni modificación de citas o avisos. Solo revisión estática; sin pruebas
ni capturas.

## Etiquetas de hora — Fase 8h (NO PROBADO)

Apertura/Cierre usan 12 px (escala del Badge existente), peso 500 y color
secundario. Se alinean a la izquierda, en la misma fila que su campo HH:mm,
con columna de etiqueta de 3,5 rem y selector de hasta 8 rem. Cada pareja
etiqueta/campo ocupa una fila para caber también en las tarjetas estrechas.
Asociación accesible, mensajes de error y validaciones intactos. Solo CSS y
documentación; sin pruebas ni capturas.

## Rótulos y fila compacta — Fase 8i (NO PROBADO)

Los dos rótulos de franja del componente compartido `WorkingHoursEditor`
(Configuración y pestaña Horario laborable) usan `Badge` con CSS explícito,
sin depender de la generación de utilidades. En el código base revisado eran
encabezados de texto sin Badge; no se ha determinado por qué faltaban.
Mañana reutiliza la paleta ámbar existente: fondo `#fef3c7`, borde `#fcd34d`,
texto `#78350f`; Tarde, la azul: `#dbeafe`, `#93c5fd`, `#1e3a8a`.
Pastilla con borde de 1 px, radio completo, texto de 12 px y peso 600.

Apertura y Cierre: etiqueta de 3,25 rem y campo de 5,5 rem, texto de 12 px,
altura interactiva mínima de 44 px. Las cuatro piezas quedan en una fila cuando
el interior de la tarjeta alcanza 18,5 rem; debajo se apilan las parejas.
La rejilla adapta el número de días por fila a tarjetas de al menos 22 rem
(o el ancho disponible en móvil), evitando estrecharlas en escritorio.
Se mantienen etiquetas accesibles, errores, panel horario y validaciones.
Solo revisión estática del código y diff; sin ejecución ni capturas.

## Casillas de jornada — NO PROBADO

Abierto/Cerrado y Tarde usan casillas nativas con la clase `check` existente,
etiquetas accesibles por día y área de etiqueta de al menos 44 px. Conservan
la fila compacta, el foco y los colores existentes. Tarde sigue deshabilitada
si el día está cerrado. Sin cambios en estado, horas, validación ni guardado;
el interruptor de zona horaria no cambia. Sin pruebas ni capturas por orden
de Juan. Sustituye los switches diarios descritos en las fases anteriores.
