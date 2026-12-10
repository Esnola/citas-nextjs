# Dirección visual provisional — Citas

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

## Kit — hora 24 h (Fase 8c, NO PROBADO)

`ui/TimeInput` es un solo campo de texto `HH:mm` corto, con `inputMode="numeric"`
y datalist de sugerencias cada cinco minutos (00:00–23:55). Sustituye los dos
selects de 8b. La lista nativa depende del navegador; escribir siempre está
habilitado, incluidos minutos fuera de las sugerencias, sin redondeo.
Al teclear solo dígitos se inserta `:` (0930 → 09:30) para el teclado móvil.
Al salir se valida HH:mm y se muestra error accesible en español; el patrón y
la validación existente impiden guardar valores inválidos. Etiquetas, foco,
paleta, tipografía y estilos de campo existentes, ancho máximo de 8 rem.
Se usa para apertura y cierre de todos los horarios laborables.
Sin cambios de API, validación servidor, BD ni citas. NO PROBADO; sin capturas.
