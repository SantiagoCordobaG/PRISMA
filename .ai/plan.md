# Software · PRISMA · v3 vigente

Objetivo: migrar el diseño de PRISMA a Next.js y TypeScript, con generación privada de vídeo Wan 3.0 e imagen SOUL V2 a través de Higgsfield y preparada para Vercel.

## Alcance aprobado

1. R11. Conservar R6–R10 de la v2 (salvo el carácter de demo, tecnología estática y no transmitir al generar). App Router, TS y React reales, componentes e interacciones sin usar HTML inyectado. Hero de pantalla completa y DotGrid, navegación, editor reducido, galería responsive. Estáticos servidos desde `public/`.
2. R12. Landing pública; generación y estado protegidos con contraseña compartida `PRISMA_PASSWORD` solo en servidor, sesión firmada y expirable HttpOnly/SameSite, Secure en producción, salida, comprobación de origen y errores seguros. Sin valor por defecto ni claves públicas. Ausencia de configuración: cerrar acceso, no gastar.
3. R13. API privada vía HTTPS a `api.higgsfield.ai`, con `HF_API_KEY_ID` y `HF_API_KEY_SECRET`. Wan 3.0 por texto o fotograma inicial opcional JPEG/PNG/WebP de hasta 3 MiB, 5/10 s; SOUL V2 por texto sin adjunto ni segundos. Proporciones 16:9, 9:16, 1:1, 4:3. Endpoints fijos sin URL/modelo libres. Generación asíncrona con consultas breves, idempotencia, estados de espera, resultado y error, sin enviar credenciales al almacenamiento externo.
4. R14. Contrato: `GET /api/session` → `{authenticated:boolean}`, `POST /api/session` con JSON `{password}` → `{authenticated:true}`, `DELETE /api/session` cierra. `POST /api/generate` con FormData `mode=video|image`, `prompt`, `ratio`, `duration` si vídeo, `image` solo si hay fotograma, `Idempotency-Key` UUID; `GET /api/generate?ticket=…` consulta autorizada con ticket firmado. Ambas devuelven `{status:'queued'|'in_progress', ticket:string}` o `{status:'completed',url:string}` o error HTTP con `{error:string}`. Sin reenvío automático de POST. Sin exponer claves, texto o contenidos privados en logs.
5. R15. Comandos aprobados del usuario, lockfile, `.env.example`, `.gitignore`, README para configurar en local y Vercel. No instalar otros paquetes. Respaldo de v2 fuera del proyecto antes de retirar la versión antigua. Solo una web activa.

Fuera de alcance: publicación, cambios de cuenta o infraestructura en Vercel, llamadas reales de pago, configurar Supabase, historial permanente, cuentas individuales o facturación.

## Archivos, riesgos y aceptación v3

- Bloque servidor: manifiesto, lock, TS, ignore, plantilla de entorno, `app/api/`, `lib/`, pruebas. Bloque interfaz: `app/layout.tsx`, `app/page.tsx`, estilos, componentes, `public/`, retirar originales tras respaldo. Director: documentación.
- `npm test` → código 0, sesiones, validación servidor, rutas, modelos, resultados, errores e aislamiento de secretos con proveedor simulado. `npm run build` → 0, rutas `/`, `/api/session`, `/api/generate`. `npm run start -- --hostname 127.0.0.1 --port 3000` y `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/` → `200`.
- `node /tmp/opencode/prisma-next-ueeEHnBd/browser.cjs` → 0, marca, navegación, DotGrid/fallback, opciones y controles, sesión, vistas 390 y 1440 sin desbordes. Conservar capturas y logs. Verificar que las rutas privadas no generan sin autorización.
- Riesgos: disponibilidad/credenciales del proveedor, tiempos de generación, caducidad del resultado, recorte por tamaño, protección temporal con contraseña compartida sin cuota persistente. No usar el servidor estático de v2 con secretos presentes.

## Operación v3 · 502 en SOUL V2

- R16. Corregir el diagnóstico del `502` reportado al generar imagen: diferenciar rechazo HTTP, respuesta no válida, conexión y tiempo de espera. Mensaje útil al usuario autenticado y registro de servidor limitado a etapa, categoría y código HTTP. Mantener contrato y proteger secretos, URLs firmadas, prompts, adjuntos y sesiones.
- R17. Proporcionar una comprobación local opcional con `scripts/check-soul.mjs`, solo para el endpoint oficial de **estimación** de SOUL V2. No crea trabajos ni usa prompts de usuario. No incluir secretos en argumentos, código, logs o chat. No cambiar modelos ni páginas; fuera de alcance desplegar, abrir sesiones del usuario o ejecutar una generación real.
- Aceptación: `npm test` → 0 con cobertura de errores en SOUL V2 y consulta exclusiva al estimador simulado. `node scripts/check-soul.mjs` sin variables → código distinto de 0 y aviso de configuración, sin tráfico. `npm run build` → 0. Sin verificación real de credenciales hasta que el titular ejecute la comprobación.
- Archivos previstos: `lib/higgsfield.ts`, `app/api/generate/route.ts`, `scripts/check-soul.mjs`, `tests/` y README. Riesgo: estimación aceptada valida acceso al endpoint de estimación, no confirma saldo suficiente ni la generación.

## Ampliación v3 · Resolución de vídeo

Objetivo: elegir 480p, 720p o 1080p en el generador de vídeo sin cambiar de modelo.

- R18. Mostrar selector nativo **Resolución** en modo Vídeo, junto a formato y duración, con 720p inicial. Solo las tres opciones anteriores; conservar la selección al alternar modos y mantener 5/10 s, acceso por teclado, foco visible y controles sin solapes ni desborde de 320 px a escritorio. Imagen no muestra ni envía resolución.
- R19. Indicar antes de generar un **coste estimado en USD** que se actualice con la duración y la resolución. Cálculo local con tarifa estándar documentada de [Wan 3.0 texto a vídeo](https://console.higgsfield.ai/models/alibaba%2Fwan-3.0%2Ftext-to-video/playground) y [fotograma a vídeo](https://console.higgsfield.ai/models/alibaba%2Fwan-3.0%2Fimage-to-video/playground): 0,0375 / 0,0750 / 0,1500 USD por segundo, respectivamente. No consultar la API para mostrarlo ni presentarlo como cobro garantizado.
- R20. `POST /api/generate` acepta `resolution` opcional solo en vídeo (lista estricta; 400 si es inválida, vacía, repetida o aparece en modo Imagen). Reenviar el valor validado como `resolution` a ambos endpoints Wan 3.0, y tenerlo en cuenta en la idempotencia. El cliente nuevo lo manda siempre en modo Vídeo; si un cliente anterior lo omite, mantener el envío anterior y el 1080p por defecto del proveedor. SOUL V2, sesiones, rutas, respuesta y modelo no cambian.

Aceptación:

1. `npm test` → 0. Proveedor simulado: las tres resoluciones en texto a vídeo, opción explícita con fotograma, validación sin llamar al proveedor, conflicto de idempotencia al cambiar resolución, compatibilidad del cliente anterior e imagen sin cambios.
2. `npm run build` → 0 en copia aislada sin `.env.local`; `/`, `/api/session` y `/api/generate` presentes. `curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3184/` → `200` de ese build.
3. `node /tmp/opencode/prisma-resolution-DLHJB7DV/video-resolution.cjs` → 0, con comprobaciones de navegador a 320, 390 y 1440 px: selector por teclado, 720p por defecto, cambio de coste al editar duración/resolución, modo Imagen sin control ni campo y solicitudes solo simuladas. Guardar evidencias en ese directorio temporal.

Archivos previstos: `app/components/GeneratorForm.tsx`, `app/globals.css`, `app/api/generate/route.ts`, `lib/higgsfield.ts`, módulo compartido `lib/video.ts`, `tests/generate.test.ts` y README. Riesgo: la tarifa del proveedor puede variar; rotular siempre como estimación. Fuera: selector de modelos, cambios en imágenes, facturación, arranque con credenciales reales, despliegue, push y gasto de créditos.

## Histórico · v2

Objetivo: dar todo el primer viewport a la cabecera y el generador con el DotGrid del usuario y reducir las opciones al encargo actualizado.

## Cambios vinculantes sobre v1

1. R6. Cabecera + hero de alto mínimo de pantalla, contenido centrado, flecha de bajada, galería a partir del siguiente pliegue. Permitir crecer para no cortar contenido. Se conservan marca, Generador, Explorar, Iniciar sesión, título, subtítulo, Vídeo/Imagen, prompt, adjunto, relación y Generar.
2. R7. Quitar Documentación, Creaciones, créditos, selectores de modelo y estilo, ejemplos y sus acciones dependientes. Duración solo 5 y 10 s en vídeo. Modelo fijo interno, nada editable ni nombres inventados. No borrar datos previos. Generar valida y explica la demo local sin guardar ni transmitir. La galería permanece con filtros y detalles, sin selector de estilo.
3. R8. Adaptar el `DotGrid.tsx` aportado por el usuario a `dot-grid.js` sin dependencias, usando canvas `#dot-grid` en todo el hero en lugar de la decoración antigua. Intro, física, respuesta a puntero y ondas al pulsar; reposo, redimensionado, alto DPR, movimiento reducido y fondo estático alternativo. No interceptar interacciones.
4. R9. Primero UI (`index.html`, `styles.css`, `app.js`, recursos y prueba de interfaz), en paralelo motor aislado (`dot-grid.js` y prueba del motor). Integración con script clásico diferido tras el DOM, clase `grid-ready` en el canvas cuando dibuja. Los dos se prueban localmente sin paquetes nuevos.
5. R10. La marca se llama **PRISMA**, sin sufijo. Reemplazar la anterior también en el logotipo, favicon, título, metadatos, textos accesibles y aviso de acceso. No enlazar al proveedor como si fuera el servicio de PRISMA.

## Aceptación v2 (sustituye criterios de v1 incompatibles)

- `node --check app.js && node --check dot-grid.js` → 0 sin salida; HTTP local 4173 → `200`.
- `node /tmp/opencode/prisma-grid-aqWcxlc3/ui.cjs` → 0, sin errores ni desbordes de 320 a 1672, galería fuera del primer viewport, solo opciones pedidas, validación, modo y filtros operativos. Capturas limpias de escritorio/móvil.
- `node /tmp/opencode/prisma-grid-aqWcxlc3/grid.cjs` → 0, evidencia de render WebGL2, movimiento y clic, reposo, redimensionado, reducción de movimiento y alternativa sin WebGL. Revisar la integración en el navegador con ambos bloques presentes.
- `rg -in 'higgsfield' index.html styles.css app.js assets` → sin resultados (código 1). `rg -n 'PRISMA' index.html` → título y marca, corroborados con captura.
- Riesgos: aceleración gráfica del navegador, legibilidad central sobre la cuadrícula y vistas de poca altura. No conectar ningún backend.

## Historial v1 (supeditado a v2)
Dirección fijada por la captura: negro, blanco y lima para separar acción y selección; títulos geométricos extendidos, texto sans, tiempos monoespaciados.

Objetivo: reproducir como página web interactiva en español la referencia de 1672 × 941 px, también usable en móvil.

## Alcance y requisitos
1. R1. Cabecera con marca, navegación y acceso; héroe con puntos y arcos laterales, distintivo, titular, texto y selector Vídeo/Imagen. Igualar proporciones, jerarquía y ritmo del original.
2. R2. Editor real de texto, referencia de imagen local, modelo, formato, duración, estilo, estimación, botón Generar, ejemplos y bajada a Explorar. Validar vacío y responder como demostración sin prometer una generación.
3. R3. Explorar muestra cuatro tarjetas en la primera fila (coche, astronauta, anime y auriculares), con recursos de la captura, filtros de categoría, detalle y acciones locales. Controles y texto en DOM, no una captura de página como fondo.
4. R4. Adaptar escritorio, tableta y móvil sin desbordes, mantener teclado y foco visible, evitar controles inertes y respetar movimiento reducido.
5. R5. HTML, CSS y JS locales, sin compilación, instalación ni secretos. Acceso sin recolectar credenciales. No transmitir los archivos ni el texto del usuario.

Fuera de alcance: API real, cobros, autenticación, creación de vídeos o imágenes, despliegue y pantallas que no sean necesarias para la interacción de esta landing.

## Aceptación
Sin manifiesto, código ni suite de pruebas previos.
- `node --check app.js` → salida vacía, código 0.
- `python3 -m http.server 4173 --bind 127.0.0.1` y `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4173/` → `200`.
- `node /tmp/opencode/prisma-wyWwrnGS/check.cjs` → código 0; carga de miniaturas, sin errores de página ni desbordamiento en 1672, 1440, 1024, 768, 390 y 320; cambio de modo, ejemplo, envío y filtros comprobados. Capturas para contraste visual en el mismo directorio temporal. A 1672 px, cabecera ≈65 px, editor entre y≈356–490, sección de exploración desde y≈603 y tarjetas desde y≈698.

Archivos previstos: `index.html`, `styles.css`, `app.js`, `assets/` y notas de dirección. Pruebas y referencia fuera de la entrega.

Riesgos: la imagen incluye las superposiciones de las miniaturas; extraer el material y reconstruir controles sin duplicar iconos. Las fuentes se aproximarán. Las duraciones son ilustrativas: no hay clips adjuntos.

## Operación local · 2026-12-19 · SSH

Objetivo: permitir `git push` desde `main` sin introducir el token de GitHub.
R1: mantener `origin/main`. R2: aislar la identidad en `.git/config` y el par `~/.ssh/prisma_ed25519{,.pub}` sin reemplazar claves. R3: entregar al titular el alta de la clave pública de escritura para este repositorio. Fuera: código, commits, publicación, configuración global y otros repositorios.
Aceptación: `git rev-parse --abbrev-ref '@{u}'` → `origin/main`; `git remote get-url --push origin` → SSH de PRISMA; después del alta, `git push --dry-run` → salida 0 sin pedir credenciales. Riesgo: proteger la clave privada sin frase de paso y revocar el acceso si se pierde el equipo.
