# Auditoría de dependencias — Fase 1

08/12/2026. Fuentes primarias: metadata npm (`registry-verification.log`) y respuesta JSON completa de `pnpm audit`. La auditoría detecta vulnerabilidades conocidas del árbol, no prueba ausencia de vulnerabilidades.

## Antes y después

| Ámbito inicial | Críticos | Altos | Medios | Bajos | Total |
|---|---:|---:|---:|---:|---:|
| Producción: Nodemailer y Zod | 0 | 5 | 15 | 1 | 21 |
| Desarrollo: Vitest/mocker/tinypool/esbuild | 3 | 0 | 3 | 1 | 7 |
| **Total inicial** | **3** | **5** | **18** | **2** | **28** |
| **Total final y producción final** | **0** | **0** | **0** | **0** | **0** |

El JSON npm consultado **no aporta identificadores CVE** en estas entradas (`cves` vacío). Se conservan los identificadores GHSA y URLs; no se inventan CVE ni se concluye que no existan.

## Rutas, aplicabilidad y corrección comprobada

| Paquete inicial | Ruta de introducción | Riesgo/aplicabilidad en esta base | Corrección |
|---|---|---|---|
| Nodemailer 7.0.12 | directo; next-auth; next-auth→@auth/core; @auth/pg-adapter→@auth/core | Parsing de destinatarios, SSRF/archivos en opciones raw, CRLF, TLS OAuth y DNS, DoS. Los destinatarios se validan como email simple, el body es ≤4 KiB y el usuario no controla server/envelope/raw; SMTP inicial deshabilitado. Esto limita exposición, no justifica dejar un paquete vulnerable. | 10.6.4 directo + override explícito a todas las rutas; audit final sin avisos; composición en memoria, fallo SMTP local y flujo Auth comprobados. No SMTP real. |
| Zod 4.3.6 | directo; eslint-config-next→eslint-plugin-react-hooks→zod / zod-validation-error→zod | Memoria al validar colecciones grandes. Esta fase valida entorno y filas pequeñas; entrada Auth limitada. Se corrige igualmente. | 4.6.7 directo/override; política, DB, HTTP y typecheck repetidos. |
| Vitest 3.2.4, @vitest/mocker | Vitest directo→mocker | Lectura de archivos/ejecución desde servidor UI/mocks. No se usa servidor UI ni se expone en red, pero es una dependencia de desarrollo vulnerable. | Vitest 5.1.2; suite final 40/40 (incluye endurecimiento del harness) y audit final sin avisos. |
| tinypool 1.1.1 | Vitest→tinypool | Gadgets de contaminación de prototipo y RCE en opciones del worker; desarrollo, no bundle servidor de aplicación. | Nuevo árbol Vitest elimina esa dependencia; audit final sin avisos. |
| esbuild 0.27.7 | tsx→esbuild; Vitest→vite→tsx→esbuild | Lectura arbitraria en dev server Windows. Entorno verificado Linux; destino Mac; no se expone ese servidor. | tsx 4.23.15 resuelve esbuild 0.28.2; scripts CLI comprobados. |

Las tres versiones obligatorias **no se cambian**: Next 16.5.1, next-auth 5.0.0-beta.32, pg-adapter 1.11.3. Runtime mínimo Node 22.12 por Vitest actualizado; worker 22.23.5, Mac 26.2 compatible por rango pero no ejecutado aquí.

## Identificadores conservados

Anteponer `GHSA-` a cada identificador de la tabla para obtener la URL `https://github.com/advisories/GHSA-<ID>`. El JSON conserva título, rango vulnerable/parcheado y todos los `findings.paths`.

| Paquete | Severidad | GHSA |
|---|---|---|
| nodemailer | baja | c7w3-x93f-qmm8 |
| nodemailer | media | vvjj-xcjg-gr5g, 268h-hp4c-crq3, wqvq-jvpq-h66f, 8m3c-c648-2xjj, wmmp-3585-3rmp |
| nodemailer | media | cc9r-2j5m-2m83, 6vj9-mwq6-2f5v, 8vvx-rff5-p5rq, 39m8-27wv-hr27, 8c8m-p3m8-cjg8 |
| nodemailer | media | m943-m63m-w62w, 85x2-q946-cp5h, 4ffr-jq9g-5ffx, g73g-hqqh-jr95, 4g23-2xm8-66gc |
| nodemailer | alta | p6gq-j5cr-w38f, 2x7j-588g-ccc2, v53p-9fqp-m79j, r7g4-qg5f-qqm2 |
| zod | alta | mrhx-c7xc-m3w5 |
| vitest | crítica | 5xrq-8626-4rwp |
| vitest | media | 82fw-gwwq-j7x9 |
| @vitest/mocker | media | 82fw-gwwq-j7x9, qxg6-89mg-rqv8 |
| tinypool | crítica | 5gmw-xhrv-c9v3, 85c8-ppgw-ccpr |
| esbuild | baja | g7r4-m6w7-qqqr |

## Excepción de compatibilidad, no de auditoría

Auth beta32/@auth-core 0.41.3 declaran peer Nodemailer `^7.0.7 || ^8.0.5`, no 10.x. No hay una versión en ese rango que resuelva todos los avisos encontrados. El override a **10.6.4** se registra en pnpm-workspace.yaml: no se presenta como compatibilidad garantizada por upstream. pnpm trata el override como decisión explícita, por lo que su chequeo final de peers no sustituye esta advertencia.

La aplicación encapsula el envío en `src/server/identity/mail.ts` y utiliza su propia plantilla española con `createTransport/sendMail`; desactiva acceso a URL/archivos y exige TLS. La API de Nodemailer se probó con transporte en memoria y el circuito de error loopback; el flujo Auth completo se probó con tokens fixture sin enviar. **Antes de habilitar SMTP real queda una prueba autorizada de compatibilidad/transporte**, además de seguir la evolución de Auth.

Se descartó 10.6.5 (publicado el mismo día y que provocaba una excepción automática de antigüedad de pnpm); 10.6.4 fue publicado el 06/12/2026. La configuración final **no tiene minimumReleaseAgeExclude** ni reduce verificación de integridad.

No se ejecutó `pnpm audit fix --force`, no se ignoraron scripts/integridades, no se descartaron avisos mediante allowlist. Solo el script de esbuild está autorizado explícitamente. `pnpm install --frozen-lockfile`, la cadena de checks, E2E y ambas auditorías se repitieron tras corregir dependencias.

ESLint 9.39.4 aparece deprecado en metadata de instalación, sin advisory de seguridad en la consulta final. Actualizarlo junto a la compatibilidad de eslint-config-next, no cambiar a ciegas su major por ocultar una advertencia.

## Corrección de seguridad del harness (sin cambio de dependencias)

La primera versión verificaba únicamente el nombre de DB de migrator antes de las pruebas y no evitaba que TEST_DATABASE_URL señalase a otro destino. Además, Playwright podía heredar DATABASE_URL de producto. No se observaron escrituras fuera del worker, pero el diseño permitía una configuración peligrosa y no se consideró suficiente.

El helper `tests/helpers/test-database.ts` valida ambas URLs antes de construir pools, rechaza configuraciones parciales, sufijos no-test, diferencias de host/puerto/base, roles no dedicados y query/fragment. Probes read-only verifican ambos nombres reales antes de autorizar escrituras. Playwright exige la pareja, fuerza la DB fixture, usa secreto Auth efímero propio y ejecuta preflight antes de arrancar Next. La fixture de navegador vuelve a validar ambas conexiones. No hay fallback a DATABASE_URL de producto. Los logs de preflight no imprimen URLs/passwords.

Se añadieron 23 tests específicos, incluidos mocks que prueban ausencia de creación de pools y de escrituras en los casos rechazados, y uno que impide introducir credenciales en la configuración serializable de Playwright. Las URLs y el secreto efímero se inyectan exclusivamente desde el launcher al proceso hijo, no desde webServer.env: el reporter JSON serializa ese objeto. El JSON intermedio detectado por el escáner se eliminó y las credenciales efímeras se renovaron. Cadena completa, E2E y audit se repitieron. No se modificaron runtime de producto, migraciones, versiones ni lockfile. Los artefactos anteriores se conservaron como históricos; no deben usarse para una copia nueva.
