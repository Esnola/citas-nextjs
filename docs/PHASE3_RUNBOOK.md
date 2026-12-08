# Fase 3 — operación cerrada y recuperación honesta

## Estado y puertas

Esta entrega **no instala ninguna rutina**, no configura credenciales, no
despliega, no escribe el Mac y no envía mensajes. Mantener todos los gates off.
Antes de una prueba real hace falta autorización separada de número/destino/textos
y completar revisión legal/operativa, SMTP Auth y peers históricos.

1. Aplicar006 con citas_migrator y verificar001–005 inmutables.
2. Configurar secretos ≥32 caracteres distintos por dirección y clave estable
   RECIPIENT_HASH_SECRET en archivo privado; no pedirlos ni copiarlos en chat.
3. Configurar clínica, dirección, zona, contactos activos y permisos reales
   solo mediante operación autorizada. No encender seeds.
4. Revisar/importar exports inactivos según PHASE3_N8N.md; verificar raw bytes,
   permisoscrypto, referencia Error Workflow e IDs de importación reales.
5. Wawp permanece bloqueado en código hasta fixture real autorizado. SMTP
   permanece cerrado hasta deadline completo15s acreditado; flag no lo implementa.
6. Inbound y ACK continúan503 hasta guard de origen Wawp real y normalización
   probada; no asumir HMAC que Wawp no publica.
7. Solo después de todo ello y aprobación de pruebas reales, activar transporte
   gradualmente y observar salud privada; no equivale a activar reservas públicas.

## Rutina del host (ejemplos, NO instalada)

Se usa POST porque ambos endpoints mutan estado. Guardar origen HTTPS y
`header = "Authorization: Bearer <secreto>"` en configuraciones curl separadas,
propiedad del usuario del servicio y modo0600, fuera del repositorio. No usar
secretos en URL, línea de procesos, repositorio ni logs. Ejemplo conceptual:

```ini
# /etc/citas/dispatch.curl (0600)
url = "https://SU_ORIGEN/api/cron/dispatch"
request = "POST"
header = "Authorization: Bearer VALOR_PRIVADO"
fail-with-body
silent
show-error
max-time = 25
```

Otro archivo igual para `/api/cron/sweep`. La sustitución segura del secreto se
hace en el host, no desde este documento. Dos entradas de cron cada minuto:

```cron
* * * * * /usr/bin/curl --config /etc/citas/sweep.curl >/dev/null
* * * * * /usr/bin/curl --config /etc/citas/dispatch.curl >/dev/null
```

Alternativa systemd: dos unidades oneshot `ExecStart=/usr/bin/curl --config ...`
con `User=citas`, `NoNewPrivileges=true`, `ProtectSystem=strict`,
`ProtectHome=true`, `TimeoutStartSec=30`, más timers
`OnCalendar=*-*-* *:*:00`, `Persistent=true`, `RandomizedDelaySec=2`.
Un timer puede ejecutar sweep y luego dispatch en una unidad con script del host;
no habilitarlo mientras transporte está cerrado. Son ejemplos para revisar, no
evidencia de instalación. El barrido cada minuto se elige por lease60s;15min
atascado debe alertar, no ser el primer momento de recuperar.

## Diagnóstico y recuperación

- Consultar GET privado health con Bearer desde archivo protegido: ejecución
  reciente, due, leases vencidos y unknown. Público health nunca expone esos datos.
- Sin n8n antes del permiso: claim expira y reencola con próximo minuto, sin
  consumir presupuesto del proveedor. Investigar red/configuración sin reenviar
  manualmente una ejecución completa.
- Tras permiso con respuesta perdida: unknown, sin retry automático; no deducir
  “no enviado” de timeout, crash,5xx,429 o ausencia de ACK.
- Si el efecto se conoce pero falla callback, repetir **solo el callback**
  normalizado con mismo eventId/bytes y firma recién calculada. Nunca el nodo
  proveedor, authorize ni «Retry failed execution». Conservar evidencia mínima
  cifrada/restringida: exports no la guardan automáticamente.
- Aceptado no significa entregado. No marcar manualmente delivered/read sin
  origen acreditado y correlación por ID exacto. Buscar texto/hora/teléfono en
  historial Wawp puede ayudar a investigar, pero ausencia no acredita no envío.
- Rechazo inequívoco temporal acreditado: política permite5 permisos totales
  con1/5/15/60min+jitter y Retry-After acotado6h. No convertir cualquier5xx a retry.
- Credencial inválida/número inválido/baja: terminal o skipped y visible. Corregir
  causa privadamente. No saltar baja con OTP ni `respect_opt_out=false`.
- Unknown: revisar evidencia; si no puede acreditarse resultado, no prometer que
  reenviar sea inocuo. El botón admin exige razón y reconocer riesgo; nuevo
  presupuesto auditado con techo20. No reenviar accepted ni eventos invalidados.
- Cancelación en vuelo puede llegar al proveedor después del cambio. Historial
  conserva accepted_after_cancellation y alerta. No ocultarlo ni afirmar orden
  de llegada de mensajes de redes diferentes.
- Leases huérfanos por aceptación tardía: sweep termina intento huérfano
  unknown/libera exclusión; mantiene resumen accepted, sin reclamar de nuevo.

## Incidentes, retención y rotación

Los fallos terminales/unknown producen auditoría durable y alerta genérica en
outbox para contactos activos, sin notas/destinatarios de pacientes. Fallo de
system_alert no se alerta a sí mismo. Error Workflow de n8n envía incidente mínimo
a Next con dedupe por hora/contacto. Si Next o n8n están caídos se requiere
monitorización independiente del host (pendiente Fase5), no ese mismo circuito.

Retener inbox como mínimo30d; esta fase no borra automáticamente ledger/inbox.
Definir retención y archivo12meses de avisos con clínica y revisión legal antes
de implantar purgas. Backups/restore y RPO/RTO siguen Fase0/Fase1; Docker y restore
de producción no se verificaron aquí.

Rotar HMAC por dirección coordinando key-id: primary/previous temporal para
callbacks en Next, actualizar n8n que ahora acepta primary y retirar vieja clave
tras ventana/runs retenidos. RECIPIENT_HASH_SECRET no se rota en caliente: cerrar
dispatch, resolver/drain todos los leases y coordinar migración de claves; cambiarla
durante envíos activos permitiría dos claves para el mismo destinatario.
No imprimir secretos ni cuerpos para diagnóstico. Cuenta admin nominal, sesiones
con caducidad, acceso a n8n/reporter/DB restringido, TLS validado y5432 privado.
