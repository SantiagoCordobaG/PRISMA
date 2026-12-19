# Auditoría

- 2026-12-19 · Base: carpeta vacía, sin `AGENTS.md` local, README, manifiesto ni pruebas. `git status --short` → `fatal: no es un repositorio git (ni ninguno de los directorios superiores): .git`. Se comparará con el inventario vacío y se revisarán archivos con `git diff --no-index`.

## 2026-12-19 · Primera auditoría

Inventario y `git diff --no-index --stat` contra vacío: HTML/CSS/JS y 12 recursos. `node --check app.js` sin salida, HTTP `200`. Evidencia del navegador en `check.log` y capturas de 1672, 1440 y 390 en la carpeta indicada en decisiones. El test de flujo termina `RESULTADO: OK, todas las comprobaciones pasan.` pero las capturas revelan estados no cubiertos. Aviso de plazo retirado.

- **Mayor · abierto · assets/photos/*.jpg:1, styles.css:503–528**. Se ven esquinas duplicadas y parches rectangulares junto a las duraciones y a los botones. Reconstruir la zona de las incrustaciones sin restos y dimensionar los controles según referencia.
- **Mayor · abierto · styles.css:165–206, 242–275**. Los arcos quedan casi fuera del héroe, puntos apenas visibles, selector demasiado pegado al editor. Usar recortes aislados del adorno y recuperar contraste, separación e iconos.
- **Mayor · abierto · styles.css:692–695,347**. Se pierden Creaciones, Explorar y Documentación en móvil; selectores sin foco visible. Añadir menú compacto y foco; revisar botones táctiles.
- **Mayor · abierto · app.js:135–157,187,292–299; index.html:106–112**. Mensaje de error obsoleto en las capturas móvil/1440 tras reutilizar, estilo Ciencia ficción ausente y duración improcedente en modo imagen. Sincronizar campos y estados y probarlos.
- **Menor · abierto · styles.css:112,367–380,449–481**. Marca, acción principal, subtítulo de galería, filtros e iconos menores y con menos contraste que el original. Ajustar sin mover la galería.
- **Menor · abierto · index.html:26, app.js:327**. Documentación apunta a inicio, desplazamiento fuerza animación. Verificar enlace específico y respetar movimiento reducido.
- **Menor · abierto · assets/fonts/OFL-NOTICE.txt:4**. Solo enlaces genéricos. Adjuntar textos de licencia de ambas familias.
- **Sugerencia · app.js:36–50,193**. Filtrar entradas de borradores no válidas y distinguir persistencia solo en memoria.

Control complementario no disponible: `GATE: ERROR (consistency.mjs gave no report (exit 1: Error: No Chrome, Edge or Chromium found; set CHROME_PATH.); check.mjs could not run (exit 2: no Chrome found (set CHROME_PATH)))`. No repetir; el navegador del test de aceptación usa ruta explícita.

## 2026-12-19 · Cierre visual de v1 y transición a v2

- `assets/photos/*.jpg:1, styles.css:503` · mayor resuelto en captura `shot-1672x941.png`: ya no hay controles duplicados ni rectángulos. Controles y contraste de escritorio mejorados. Retirado el aviso de la ronda.
- Los requisitos sobre arcos, créditos, ejemplos, guardar, documentación, selector de estilo y Creaciones quedan sustituidos por v2, no se exigirán al integrarla. Se revalidan interfaz reducida, galería, foco y recursos con ambos bloques de v2.

## 2026-12-19 · Motor v2

- `dot-grid.js:1–620` · Revisión del cambio aislado y recursos al perder contexto. `node --check dot-grid.js` → 0. `grid.log` → `RESULTADO: OK, todas las comprobaciones pasan.` con fixture, DPR 1, cambios por movimiento y onda, resize a 640x480, movimiento reducido y ausencia de WebGL. No prueba aún la integración en Next.js. Aviso retirado.

## 2026-12-19 · v3, auditoría de servidor y web antes de integración

Inventario comparado con `git diff --no-index` (sin repo): 8 módulos de servidor, 2 rutas, 2 archivos de tests, 7 de app visual, activos idénticos al respaldo v2. TSX del usuario diff mínimo de clases y estado. `server.log`: 24 pruebas, 24 pass, 0 fail, `tsc exit: 0`. Versiones directas autorizadas en manifiesto. Sin credenciales locales. Se retiraron ambos temporizadores. Se leyeron AGENTS y guías instaladas de Route Handlers, variables y componentes cliente.

- **Bloqueante · pendiente de revalidación · lib/higgsfield.ts:181–184**. Build inicial durante edición de servidor: `lib/higgsfield.ts(184,5): error TS2769: No overload matches this call.` Ahora envía ArrayBuffer y pasó tsc; repetir build al integrar.
- **Mayor · abierto · lib/session.ts:9, lib/ticket.ts:10**. La contraseña conocida por usuarios no debe ser suficiente para firmar autorizaciones. Incorporar material exclusivo de servidor con separación de usos y conservar invalidación al rotar.
- **Mayor · abierto · app/api/generate/route.ts:103–108,127–128; tests/generate.test.ts:181–192**. Caché global por UUID entrega el ticket de otra sesión a quien repite la clave (inutilizable por sid), sin TTL; riesgo de carreras en envíos concurrentes. Separar por sesión también en proveedor, coalescer mismo envío y expirar.
- **Mayor · abierto · app/components/GeneratorForm.tsx:13,57–90,134–136**. Se pierde el ticket a los 60 s o ante error de red; no afirmar que no se envió, preservar la consulta y evitar duplicar cargos. Limpiar temporizadores y solicitudes en curso.
- **Mayor · abierto · app/page.tsx:22–25, app/components/Gallery.tsx:121**. Cierre fallido simulado como éxito; la interfaz afirma incorrectamente que la generación no envía datos a terceros. Confirmar cierre y aclarar destino antes de enviar.
- **Mayor · abierto · app/page.tsx:57–66, app/globals.css:187,371,668, app/components/GeneratorForm.tsx:155**. Capturas de desarrollo 1440/390: puntos casi invisibles por overrides, flecha desplazada a la derecha, selector dentro del panel, botón pequeño y títulos de galería truncados en móvil. Restaurar valores del usuario y alineaciones del diseño.
- **Mayor · abierto · /tmp/opencode/prisma-next-ueeEHnBd/browser.cjs:161–180, app/components/Gallery.tsx:123**. `RESULTADO: FALLO (1): detalle de galería con copia y sin elegir estilo`. El test busca identificadores inexistentes y consulta filtros antes de que React actualice el DOM. Verificar por rol/texto con esperas y aserciones, no asumir defecto del diálogo.

## 2026-12-19 · v3 servidor, corrección 1

- `lib/crypto.ts:18, lib/session.ts:10, lib/ticket.ts:11` · mayor resuelto. Firmas ligadas a material privado de servidor además de contraseña y propósito. Sin nueva variable ni secreto cliente. Las tres variables son obligatorias para habilitar el acceso.
- `app/api/generate/route.ts:116–175, tests/generate.test.ts:182–237` · mayor resuelto. Aislamiento por sesión en caché y proveedor, expiración y agrupación de envíos concurrentes; revisión de diferencias reales contra respaldo. `npm test` del director → `# tests 29`, `# pass 29`, `# fail 0`, `# skipped 0`. Log del dev `server-final.log` → `tsc exit: 0`. Aviso retirado. Persistencia multiinstancia y API en vivo fuera de esta prueba.
- `README.md:1` · observación de entorno: ahora existe Git local, `git log -1 --oneline` → `4ca5e7e first commit`; `git ls-files` solo lista `README.md`. No se modifica el historial. `git check-ignore` confirma exclusión de `.env.local`, `.env`, `.next/`, `.vercel/` y `node_modules/`.
