# Decisiones adicionales — Fase 1

Complemento de implementación. **No reemplaza ARCHITECTURE.md, DECISIONS.md ni ningún documento normativo de Fase 0.**

## Entorno y dependencias

1. Base construida desde cero sin Git/remoto, en worker privado; no hay commit, PR ni despliegue que referenciar.
2. Next `16.5.1`, Auth v5 `5.0.0-beta.32`, pg-adapter `1.11.3` se mantienen exactamente como se pidió. Auth sigue siendo prerelease.
3. Worker Node `22.23.5` LTS y pnpm `12.26.0`; mínimo Node `22.12` por herramientas de test actuales. El runtime del Mac no se ha modificado ni probado.
4. Next/React/Tailwind, `@next/env`, pg, Zod y server-only son la infraestructura de aplicación. Nodemailer transporta únicamente acceso Auth. Radix Slot/CVA/clsx/tailwind-merge son el soporte mínimo del Button shadcn; lucide mantiene un solo juego de iconos.
5. ESLint/TypeScript verifican fuentes; Vitest prueba política/DB/HTTP, tsx ejecuta CLI, Playwright prueba interfaz responsive. No se añade ORM, Redis, SDK externo, Supabase ni servicio de envío. Nuevas versiones auxiliares de seguridad se justifican en PHASE1_SECURITY_AUDIT.
6. Solo se autoriza el script de instalación `esbuild` en pnpm-workspace.yaml. Instalación con lockfile e integridades verificadas; no `--ignore-scripts`, no audit fix forzado ni excepciones de antigüedad de publicación.
7. `postgres:17.9` en Compose, puerto solo loopback. Docker no está instalado en worker; se verificó PostgreSQL nativo `15.20` compatible con el SQL usado. **Compose no se ejecutó**. No inferir equivalencia de despliegue.
8. El harness tiene un helper de seguridad único: valida ambas URLs TEST antes de construir pools, exige sufijo `_test`, misma base/host/puerto, roles dedicados y ausencia de query/fragment. Comprueba current_database() real de ambas conexiones antes de autorizar cualquier migración/seed/fixture. Variables parciales o vacías fallan; solo ausencia de ambas permite modo unitario sin DB. Playwright exige la pareja, fuerza DATABASE_URL fixture y hace preflight antes de iniciar servidor; no hereda la DB de producto. Este ajuste afecta solo al harness, no al runtime ni a las migraciones.

## Identidad y seguridad

- El adaptador devuelve IDs serial numéricos aunque su contrato TS use string. Se normalizan las lecturas/escrituras de usuario y sesión; las guardas aceptan solo serial positivo válido.
- `createUser/updateUser` upstream no devuelven rol. La sesión lee explícitamente DB y las guardas vuelven a consultar el rol al autorizar cada acceso; no dependen de un dato del navegador.
- El callback recibe una sesión DB con `sessionToken`/`userId`; su respuesta usa allowlist completa de `expires` y usuario público, sin spread del registro de sesión. El test HTTP verifica que el token nunca aparece en JSON.
- `updateSession` upstream realiza UPDATE sin RETURNING y no entrega la sesión esperada. Se corrige en el wrapper con SQL parametrizado y devolución del ID normalizado.
- La promoción por allowlist ocurre en el evento `signIn`, **después** de que Auth consuma el token y actualice `emailVerified`. Un UPDATE condicional vuelve a exigir correo verificado; auditoría y promoción se confirman juntas.
- Magic link: 24 h; consumo atómico del token con `DELETE RETURNING`; Auth comprueba expiración. Sesión de base de datos: 30 días. La revocación de sesión o rol se observa en la siguiente petición.
- Cuotas en DB con HMAC (sin email/IP en claro en la tabla), contadores separados por IP y email, lock transaccional y ventana fija de 15 min. No es una ventana deslizante. Caducan a partir de la primera solicitud; los registros de más de un día se purgan durante solicitudes, no por rutina.
- Las peticiones POST de Auth exigen Host/Origin configurados y CSRF nativo Auth.js. Los intentos de magic link cuentan contra la cuota antes de validar CSRF, deliberadamente conservador. El body de Auth se acota por streaming a 4 KiB. Campos ajenos como `role` se rechazan.
- La ruta Auth rechaza paths no canónicos para impedir eludir el wrapper con separadores extra. Auth conserva sus redirects/códigos propios de protocolo; las APIs de la aplicación usan el contrato de error con requestId.
- SMTP requiere TLS y certificados válidos. Auth desactivado por defecto; no hay contacto real, envío ni verificación de entrega implícita. Mensajes de log redactados y logging de peticiones Next desactivado para no registrar query strings de enlaces.

## Persistencia y alcance

- Migraciones: lock `(731042,0)` de sesión; cuota Auth `(731042,2)` transaccional; futuro protocolo de agenda `(731042,1)`. Espacios de clave separados y documentados.
- El migrador no crea extensiones ni roles. El DBA/bootstrap los provisiona primero. Runtime solo `citas_app`, sin DDL; privilegios explícitos en cada migración, sin defaults globales para tablas futuras.
- Se revoca también TEMPORARY de la base a PUBLIC: «sin DDL» incluye tablas temporales. El runner comprueba privilegios CREATE/TEMP de citas_app antes de aplicar SQL y exige corregirlos como DBA si siguen abiertos.
- Fase 1 crea únicamente identidad, auditoría, cuotas, ajustes, recursos, reglas y contactos. No se adelantan citas/outbox incompletas que aparenten un producto funcional. Se incorporarán antes de confirmar reservas en fases posteriores.
- Plantillas de contacto con valor NULL e inactivas: representa «sin configurar», no un destinatario ficticio. El CHECK impide activarlas sin valor.
- Seeds no destructivos y serializados; solo se crean horarios si se inserta por primera vez el recurso estable. Un segundo seed nunca restaura ni sobreescribe una configuración de usuario.
- Las reglas tienen exclusión SQL para impedir tramos activos superpuestos y precisión de minuto; no se implementa todavía cálculo de huecos ni DST.

## Pendiente antes de producción

Prueba SMTP autorizada, revisión del peer de Nodemailer/Auth, prueba real de Compose/restore, runtime del Mac y entorno objetivo, canales/contactos reales, legal y siguientes fases. Un build o audit sin avisos no sustituye estas puertas.
