# Agenda, administración y operación

## Entrega y límites

Se conserva Next16.5.1, Auth5 beta.32, pg-adapter1.11.3 y todas las migraciones001–006.
009 añade permisos mínimos de administración, baja lógica de paciente y leases SSE.
No Git/remoto: entrega por manifiesto y copia incremental; no se inventa PR.
No se habilitan reservas, contactos ni transporte real en seeds. La interfaz de configuración
es de administración autorizada: activar reservas exige completar primero los gates siguientes.

## Operación de recepción

- `/admin`: agenda día/semana, recurso y búsqueda; horas de clínica explícitas.
  SSE invalida y reconsulta, con respaldo15s y al recuperar foco. Cambios de otra
  instancia llegan por LISTEN/NOTIFY. No hay replay durable ni recuperación por Last-Event-ID.
  Listener dedicado, cierre por abort, máximo3 streams/usuario, cuotas IP/usuario compartidas,
  revalidación de sesión/rol cada25s y conexión máxima60s. El objetivo<2s solo aplica con SSE sano.
- Recursos nuevos inactivos: añadir recurso → editar horarios → guardar → activar.
  Varios recursos representan capacidad simultánea real, no profesionales públicos.
- Cambios de horario/duración/desactivación preservan citas existentes e informan su cantidad;
  la recepción revisa excepciones. Un bloqueo solapado con citas se rechaza íntegro.
- Alta manual: paciente existente por ID o datos nuevos. Email coincidente reutiliza identidad
  sin sobrescribirla; no se verifica email ni se inicia sesión como paciente. Canales requieren
  autorización vigente o procedencia registrada por recepción. Una baja de proveedor no se
  revierte desde aquí. Sin canal, razón administrativa explícita obligatoria.
  `force` solo omite antelación, nunca pasado, rejilla, horario, bloqueo o exclusión.
- Cancelación/reprogramación reutilizan transacción y outbox existentes; notas libres fuera
  de mensajes/logs/SSE. `completed/no_show` solo tras inicio. Configuración y detalle administrativo
  usan If-Match;412 exige recargar,428 exige versión. No reintentar escrituras con contenido distinto.
- Pacientes: búsqueda paginada, alta, actualización de nombre/teléfono/zona y desactivación lógica.
  Email requiere verificación, no edición administrativa. Baja revoca sesiones sin borrar historial
  ni cancelar citas. Retención, anonimización y supresión requieren procedimiento clínico aprobado.
- Ajustes: duración global, zona, ventanas, offsets con120 obligatorio, canales y contactos.
  Zona no cambia con citas futuras confirmadas. Contactos omitidos se desactivan sin borrar.
  Pausar ambos canales muestra advertencia; nunca se afirma que avisos sin canal serán enviados.
- Notificaciones y reintentos: conservar `PHASE3_RUNBOOK.md`. `unknown` nunca vuelve a pendiente
  automáticamente; accepted no equivale a entrega. No reiniciar un nodo de envío detenido.

## Instalación / despliegue persistente

1. Node>=22.12 LTS compatible, pnpm12.26.0; `pnpm install --frozen-lockfile`.
2. PostgreSQL15+, bases/roles separados `citas_migrator` propietario y `citas_app` sin
   DDL/superuser/BYPASSRLS. Revocar CREATE/TEMP de PUBLIC y schema CREATE; DBA provisiona
   btree_gist/pgcrypto. Consultar README y runner para preflight. No acceso SQL n8n.
3. Configuración privada fuera del árbol entregado; `.env.example` no es configuración real.
   Usar TLS verify-full con CA/hostname para DB remota; no deshabilitar verificación.
4. `pnpm db:migrate && pnpm db:seed` con credencial migratoria segura, después `pnpm build`.
   Migraciones aplicadas inmutables; los huecos numéricos no importan. No reescribir checksums.
5. Ejecutar `pnpm start` como usuario sin privilegios bajo supervisor Node persistente.
   Proxy HTTPS, Host fijo AUTH_URL, sin CORS abierto; x-real-ip REEMPLAZADO por proxy si
   TRUST_PROXY=true. SSE `/api/v1/admin/agenda/stream`: buffering off, read timeout>75s.
   Ajustar límite de conexiones global con pools10–20 por instancia + listeners + migraciones.
6. Monitor externo de `/api/health`200/503 y salud operativa autenticada de F3;
   alertar sobre DB caída, ausencia de dispatch/sweep, cola vencida, unknown y espacio en disco.
   No incluir URLs privadas/tokens/teléfonos/notas en logs. Correlación mediante requestId.
7. Rutina de host por minuto: POST dispatch y sweep autenticados, secreto en cabecera,
   nunca URL. Workflows n8n inactivos hasta verificación real de transporte e ingress.
8. Antes de exponer: prueba SMTP Auth autorizada (Nodemailer10 fuera peer), parser real Wawp,
   deadline15s de correo nativo n8n acreditado, protección de origen Wawp→n8n, contactos/textos
   aprobados, aviso legal/encargados/retención y clínica configurada. Acceso seguro a secretos,
   nunca pedir sus valores por chat. Entonces demo real autorizada por canal y destino.

## Backups y restauración aislada

Requisitos: pg_dump/pg_restore/psql compatibles con servidor, openssl y clave privada0600
fuera del árbol. Script no imprime URLs ni errores crudos del cliente.
Configurar BACKUP_DATABASE_URL (identidad con lectura), BACKUP_PASSPHRASE_FILE (ruta, no valor).
`node scripts/backup.mjs --dry-run /secure/citas.dump.enc`
`node scripts/backup.mjs /secure/citas.dump.enc`

Dump custom cifrado AES256/PBKDF2; sin dump plano en disco, temporal cifrado y rename atómico.
Guardar clave por canal independiente y copia cifrada fuera de host, acceso y retención aprobados.
El cifrado no sustituye integridad del almacenamiento: conservar SHA256 del fichero por canal
autenticado y verificarlo antes de restaurar. Ejecutar diario; RPO provisional≤24h, no promesa PITR.

Crear base vacía DISTINTA `*_restore_test`, extensiones provisionadas y roles existentes.
Configurar RESTORE_DATABASE_URL por canal seguro; no puede ser la misma base de origen.
`node scripts/backup.mjs --restore --dry-run /secure/citas.dump.enc`
`node scripts/backup.mjs --restore /secure/citas.dump.enc`

La restauración rechaza tablas existentes; nunca limpia destino automáticamente. Verificar
checksums de migraciones, conteos por tabla, EXCLUDE/permisos y lectura de sesión/agenda en
aislamiento sin abrir transporte. Destruir solo la base de ensayo autorizada.
Un restore no se usa para revertir código si implica perder reservas. Ante desastre: cerrar
reservas/transporte, preservar outbox/evidencias, restaurar y reconciliar citas posteriores al
backup y efectos externos antes de reabrir. RTO se mide en cada ensayo, no se inventa SLA.

## Reversión e incidentes

- Pausar reservas y transporte, no borrar outbox. Copiar evidencia saneada; investigación
  por IDs, no notas o conversaciones. Revocar secreto expuesto mediante canal seguro.
- Rollback de código solo contra esquema compatible; corregir migraciones hacia delante.
- LISTEN caído: polling visible15s; EventSource reconecta, reconsulta rango al reconectar/foco.
  No interpretar falta de NOTIFY como falta de cambios. Reiniciar proceso si listener no recupera.
- Error412 en recepción: recargar antes de repetir.409 en bloqueo: resolver citas primero,
  nunca cancelar implícitamente.503: conservar acción del usuario y revisar salud.
- Resultado de envío desconocido: revisar evidencia/proveedor sin reenviar a ciegas; manual
  exige riesgo de duplicación reconocido. No existe garantía exactly-once externa.

## Verificación y alcance real

`pnpm verify` exige ambas TEST_* explícitas, identidades exactas de base *_test y roles distintos.
Secretos efímeros solo en worker; launchers mantienen NOTIFICATIONS_ENABLED=false y vacían
integraciones salvo receptor loopback deliberado. Reporter Playwright nunca recibe credenciales.
La cadena final y el ensayo restore se registran en evidencia separada.
No se ha ejecutado Docker, Mac runtime, despliegue HTTPS, import n8n, SMTP/Wawp reales ni demo
externa. Código probado localmente no equivale a producción activada o certificación legal.

## Orden de cierre: no más pruebas

Por petición expresa de Juan se han detenido las pruebas y no se ejecutará ninguna más.
La cadena anterior terminó con183tests/10E2E, lint/tipos/build/auditorías verdes; es evidencia
histórica anterior a los últimos cambios del script de backup, NO validación de esos cambios.
El backup cifrado llegó a crearse. La restauración aislada NO se completó: pg_restore encontró
COMMENT de extensiones propiedad del DBA. Se entrega ajuste `--no-comments` y conexión libpq
por variables separadas, sin probar tras la orden. No declarar restore verificado ni RTO medido.
No se repitieron pruebas, build, lint, tipos, auditorías ni ensayos después de la orden.
