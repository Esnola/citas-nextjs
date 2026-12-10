# HANDOVER: app de citas dental (citas.xade.es)

Documento para que otro agente Viktor continúe el proyecto desde `main` (último estado desplegado: ver `git log -1`). **No contiene secretos**: solo dónde están. Nunca los imprimas, copies al repo ni pegues en chats.

## 1. Qué es
App de citas para clínica dental: Next.js (App Router) + PostgreSQL + n8n (solo email y espejo Google Calendar) + Wawp (WhatsApp directo desde Next). UI es-ES, hora 24 h, sin zona horaria visible (toggle oculto en Configuración). Brief original: `prompt-sistema-citas.md`. Diseño: `DESIGN.md`. Fases: `docs/PHASE*.md`.

Reglas del brief: Next es el único que escribe en tablas de negocio; n8n devuelve resultados por callback firmado (HMAC). Outbox `notifications` con `dedupe_key` único, entrega at-least-once. `EXCLUDE` por recurso da `409 SLOT_TAKEN`. UTC en BD. Wawp 200 = aceptado, no entregado. Sin datos clínicos en mensajes (solo fecha, hora, enlace; el nombre del paciente en Google Calendar está permitido). Mensajes <1000 caracteres. Recordatorio de 120 min siempre incluido. Nunca «sillón/recurso/profesional» en UI pública. Sin servicios, buffers, ORM, Supabase ni Prisma. Migraciones SQL inmutables. El rol `citas_app` solo tiene DML. Commits convencionales.

## 2. Cómo trabaja Juan (IMPORTANTE)
- Escribe en español. Mensajes MUY cortos, resultado primero. Se enfada con retrasos y gasto de tokens.
- **«Ni un test ni prueba más»**: sin tests, lint, build, E2E ni auditorías. Toda entrega se marca **NO PROBADO**.
- Cambios directos a `main`, desplegar y avisar (cada cambio: commit, push, deploy, un mensaje de una línea con el sha).
- No enviar WhatsApps/emails de prueba sin petición explícita cada vez. Nunca a números/emails de seed. Número de prueba autorizado: +34618287914 (paciente «PRUEBA WhatsApp Juan», usuario id 10).
- No importar/activar/reiniciar nada en n8n sin su sí explícito. Su n8n es versión nueva: el botón es **Publish** (no Save/Activate).
- Pregunta en sus palabras (qué hace algo), no con nombres de archivo/flags.
- `~/Webs/citaswawp` (otro Mac, Viktor Desktop) es SOLO LECTURA de referencia; nunca leer su `.env` ni modificarlo.

## 3. Repositorio
GitHub `Esnola/citas-nextjs`, rama `main`. Push directo a main. Un agente Viktor necesita la integración GitHub de la cuenta del equipo (`coworker_git` / `coworker_github`) con acceso a ese repo; si no la tiene, pídele a Juan que la conecte.

## 4. Servidor Oracle
- Host `129.151.232.204`, usuario `ubuntu`, sudo sin contraseña. Solo clave SSH (sin contraseña).
- Acceso para un agente nuevo: la clave privada de este agente vive en su sandbox y NO se transfiere. El nuevo agente debe generar su par (`ssh-keygen -t ed25519`), dar la **pública** a Juan, y Juan la añade a `/home/ubuntu/.ssh/authorized_keys` (Juan ya lo hizo antes con otras claves; sabe cómo). Después: `chmod 600 clave; ssh -i clave -o StrictHostKeyChecking=no ubuntu@129.151.232.204`.
- App: https://citas.xade.es, servicio systemd `citas.service`, código `/srv/citas` (git como usuario `citas`), entorno `/etc/citas/citas.env` (**nunca imprimir valores**; para inspeccionar usa `sed` que oculte valores o `grep -c`).
- PostgreSQL local: `sudo -u postgres psql citas`. En one-liners ssh usa `$$texto$$` para literales.
- Backups: `/var/backups/citas/pre-fase*.dump` (haz `sudo -u postgres pg_dump -Fc citas | sudo tee /var/backups/citas/pre-faseX.dump` SOLO si hay migración).
- Sitio de Juan en el mismo servidor: `/srv/sites/xade.es/`; Mailpit en https://mail.xade.es (correo de pruebas).

## 5. Receta de despliegue (probada)
1. Push a `main`.
2. `sudo sed -i "s/^NOTIFICATIONS_ENABLED=true/NOTIFICATIONS_ENABLED=false/" /etc/citas/citas.env` (deploy.sh se niega a desplegar con true).
3. `sudo -u citas bash /srv/citas/scripts/deploy.sh` (si `.env.example` está sucio, `git stash` como usuario citas).
4. Volver a true: `sudo sed -i "s/^NOTIFICATIONS_ENABLED=false/NOTIFICATIONS_ENABLED=true/" /etc/citas/citas.env`.
5. `sudo systemctl restart citas`.
6. Comprobar: `systemctl is-active citas`, `sudo grep -c "^NOTIFICATIONS_ENABLED=true" /etc/citas/citas.env` = 1, `curl` a https://citas.xade.es = 200.
Flags actuales: `NOTIFICATIONS_ENABLED=true`, `GCAL_MIRROR_ENABLED=true`, `N8N_GCAL_WEBHOOK_URL=https://n8n.juanjota.eu/webhook/citas-gcal`. WhatsApp sale directo de Next a Wawp (credenciales en `citas.env`). Email del centro: `CLINIC_NOTICE_EMAIL` (sin configurar aún).

## 6. n8n
- URL https://n8n.juanjota.eu. Docker compose en `/home/ubuntu/apps/n8n/compose.yaml`, servicio `n8n`, variables en `/home/ubuntu/apps/n8n/citas.env` (incluye `CITAS_GCAL_MIRROR_ENABLED=true`, claves HMAC y base URL interna). Logs: `sudo docker logs n8n --since 5m`.
- Acceso a la UI de n8n: login de Juan (no tengo credenciales; pídele que haga los cambios en la UI y te describa/pegue lo que ves). Flujos en el repo: `automation/n8n/*.json`.
- Activos: `citas-phase3-dispatch` (email; el flujo vivo rechaza `change_requested`/`clinic_notice`: el `citas-dispatch.json` actualizado del repo NO está importado, requiere sí de Juan) y «Citas | Google Calendar espejo (Fase6)» (funciona, 10 filas `accepted`). `citas-phase3-alerts` inactivo.
- El nodo «Prepare calendar» fue editado a mano por Juan (una línea de comprobación en lugar de `new URL`); el JSON del repo ya coincide.
- Google Calendar: espejo de solo escritura; el paciente no accede; el evento muestra el nombre del paciente.

## 7. Dispatch / sweep
- `POST https://citas.xade.es/api/cron/dispatch` con `Authorization: Bearer $CRON_SECRET` (cargar env como root: `set -a; . /etc/citas/citas.env`). Devuelve `{"claimed":N}`.
- `/api/cron/sweep` NO está programado: los leases caducados en `sending` no se recuperan solos. No uses sweep en filas `calendar` (las deja «unknown»). Para reencolarlas: `notification_attempts` outcome null → `skipped`; `notifications` (`channel='calendar'`, `status='sending'`) → `pending` con `lease_expires_at`, `current_attempt_id`, `lock_token`, `next_attempt_at` a null; luego dispatch.
- Pendiente razonable: programar dispatch/sweep periódico (cron o n8n) si Juan lo aprueba.

## 8. Estado funcional (todo NO PROBADO salvo lo indicado)
Hecho: pacientes (tarjetas 3 por fila, arrastrables), estados en español con badges, notificaciones WhatsApp/email (crear, modificar, anular, recordatorios 1-8 h / 1-7 días), botones Cambiar/Anular, aviso al WhatsApp del centro (vía Wawp `/v2/session/info`, respaldo env `CLINIC_NOTICE_WHATSAPP`) y email si hay config, plantillas editables, conversaciones, webhook Wawp, calendario gráfico (mes, lunes primero; días/horas ocupados deshabilitados; paciente y admin), horario laborable por día (Abierto/Tarde toggles, selector 08:00–20:00 cada 15 min escribible, tarde ≥ cierre mañana + 1 h, badges Mañana/Tarde), espejo Google Calendar (confirmado funcionando por Juan), admin cambia email sin verificación. WhatsApp de prueba llegó (confirmado por Juan).
Sin confirmar por Juan: si el botón de la lista de WhatsApp llega al webhook y cambia la cita.
Pendiente/abierto: email del centro y flujo de dispatch actualizado en n8n; consecuencias de editar citas desde el calendario admin (avisos + espejo GCal; Juan: «más adelante»); ventana de 24 h, retención de conversaciones, orden de tarjetas en BD; nombre y dirección de la clínica (placeholders); sweep sin programar.

## 9. Flujo de desarrollo recomendado
Edita en el repo, commit convencional, push a `main`, despliega con la receta, avisa a Juan en una línea («Desplegado (main `sha`): … **NO PROBADO.**»). Para trabajo grande, delega a un subagente con worker sandbox (commit local, tú haces push/deploy). Docs por fase en `docs/`; actualiza `DESIGN.md` cuando cambies UI.

## 10. Secretos (solo ubicación)
Wawp (token/instance), `CRON_SECRET`, HMAC Next↔n8n, `DATABASE_URL`: todos en `/etc/citas/citas.env` (y los de n8n en `/home/ubuntu/apps/n8n/citas.env`). Si alguna vez se necesitan nuevos, Juan los edita en el servidor (también hay copia editable en files.xade.es/xade.es-compartido/.env que NO es la usada por la app). Nunca los pidas por chat.
