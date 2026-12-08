# Operación · borrador de Fase 0

Estado: plan, no procedimiento probado. Se completará con comandos y evidencias en las fases siguientes.

## Antes de abrir a pacientes

- PostgreSQL 15+, extensiones, roles separados y red privada; no 5432 público.
- Versiones fijadas y migraciones reproducibles con checksum, lock y transacción por archivo.
- Next persistente con HTTPS; pool y LISTEN dimensionados por número de instancias.
- SMTP de Auth y contactos reales configurados sin secretos en repositorio ni chat.
- n8n/Wawp configurados mediante conexiones y credenciales seguras; probar solo con destinos autorizados.
- No abrir inbound de Wawp sin autenticar su origen; HMAC n8n→Next no reemplaza esa protección.
- Privacidad y retención revisadas por la clínica.

## Caída de WhatsApp o n8n

Conservar outbox. Reintentar rechazos transitorios inequívocos con backoff del servidor, nunca desde el nodo de envío.
Un timeout ambiguo o lease vencido después del permiso queda unknown y no se reenvía automáticamente.
Reenviar un callback conocido no repite el envío al proveedor. No reiniciar manualmente una ejecución desde su nodo de envío.

## Copias y recuperación

Plan: pg_dump diario cifrado con retención por confirmar y restore en entorno aislado.
RPO provisional máximo 24 h; RTO pendiente de medición. No se ha realizado aún una restauración.
Si se exige RPO menor, preparar WAL/PITR antes de comprometerlo. Registrar conteos, integridad y prueba de acceso/agenda.
No restaurar un backup antiguo para corregir un bug sin valorar pérdida de reservas.

## Cambios y reversión

Migraciones aplicadas inmutables, correcciones hacia delante. Rollback de código solo compatible con esquema vigente.
Promoción admin por script auditado y correo verificado; credenciales nominales.
Pausar transporte o reserva ante incidente sin descartar outbox. Rotación de secretos mediante gestión segura.

## Entorno inspeccionado

08/12/2026: Node v26.2.0, pnpm 12.21.0; Docker CLI instalado, pero el daemon/socket de OrbStack no disponible.
No hay repositorio Git/remoto configurado. No se han ejecutado lint, tipos, tests de producto ni envíos reales en Fase 0.
