# Software · PRISMA · v11 cerrada · Duraciones de 15 y 30 s

Objetivo: permitir generar vídeos Wan 3.0 de 15 y 30 segundos además de 5 y 10, manteniendo intacto el resto del producto.

**Alcance:** validación de duración en API y módulo compartido, opciones de duración en portada y `/chat`, pruebas y documentación (`README.md`, `PRODUCT.md`). **Fuera de alcance:** 45 y 60 s (Wan 3.0 admite 2–30 s; Happy Wan Prime 2–45 s; ningún modelo de Higgsfield documenta 60 s), cambio de modelo/endpoint, fusión de clips, resolución, tarifas, referencias, sesión, historial/Supabase, dependencias, despliegue, commit/push y generaciones reales de pago.

1. **R49.** La API de generación acepta duración de vídeo 5, 10, 15 o 30 (entero o cadena entera). Rechaza con 400 cualquier otro valor, incluidos 45 y 60, sin llamar al proveedor; mensaje accionable: «La duración debe ser 5, 10, 15 o 30 segundos.». Conserva 5 y 10 por compatibilidad. El entero elegido viaja en `duration` al endpoint Wan 3.0 de siempre; duración forma parte de la huella de idempotencia (cambiar duración con la misma Idempotency-Key → 422 sin reenviar).
2. **R50.** Portada y `/chat`, modo Vídeo: selector de duración con opciones 5 s, 10 s, 15 s y 30 s, en ese orden, valor inicial 5 s. En modo Imagen sigue oculto y fuera del envío. La estimación de coste acompaña a la duración elegida (720p: 5 s → 0,38 USD; 10 s → 0,75 USD; 15 s → 1,13 USD; 30 s → 2,25 USD). Sin cambios de maquetación ni desborde a 320/390/1440 px. Compartir la lista de duraciones desde `lib/video.ts` para evitar que API y UI diverjan.
3. **R51.** Actualizar `README.md` y `PRODUCT.md`: duraciones ofrecidas 5, 10, 15 y 30 s. Indicar que Wan 3.0 documenta 2–30 s y que 45/60 no se ofrecen porque exceden el máximo del proveedor. No cambiar el resto de la documentación ni la arquitectura.
4. **R52.** Pruebas nuevas o extendidas en `tests/generate.test.ts`: 15 y 30 son aceptadas (200) y llegan al proveedor como número (`duration: 15` / `30`); 5 y 10 siguen aceptadas; 45, 60 y 7 se rechazan con 400 sin llamar al proveedor; cambiar solo la duración con la misma Idempotency-Key responde 422 y no duplica llamada.

### Aceptación ejecutable

- **A11.1.** `npm test` → exit 0, `# fail 0`; los casos de R52 aparecen y pasan. `git diff --check` → sin salida.
- **A11.2.** En copia aislada sin `.env*`: `npm run build` → exit 0, compila `/`, `/chat` y `/api/generate`.
- **A11.3.** `PRISMA_TEST_BASE=http://127.0.0.1:3252 node /tmp/opencode/prisma-durations-20261221/browser.cjs` → `RESULTADO: OK`. Chromium aislado sobre build local con API interceptada: en `/` y `/chat`, modo Vídeo, el selector ofrece exactamente `5 s`, `10 s`, `15 s`, `30 s` con inicial `5 s`; elegir 15 s y 30 s actualiza el coste a `1,13 USD` y `2,25 USD`; un envío simulado con 30 s llega al POST con `duration=30` y con 15 s con `duration=15`; en modo Imagen no se envía duración; sin desborde horizontal ni inalcanzabilidad de controles a 320, 390 y 1440 px; cero POST reales.
- **A11.4.** `git status --short` y `git diff --stat` → solo archivos previstos y notas `.ai/`; sin dependencias, backups ni artefactos.

Archivos previstos: `lib/video.ts`, `lib/validation.ts`, `app/components/GeneratorForm.tsx`, `app/chat/page.tsx`, `tests/generate.test.ts`, `README.md`, `PRODUCT.md`, `.ai/`. Base limpia `7454b6b`. Riesgo: 30 s a 1080p cuesta ~4,50 USD y puede tardar más que 5/10 s (el sondeo del chat corta a los 15 min y ofrece reconsultar); no se verificará con una generación real de pago. Pestañas abiertas antiguas conservan las opciones 5/10 hasta recargar, y el servidor las seguirá aceptando.

# Software · PRISMA · v10 cerrada · Varias referencias desde portada

Objetivo: permitir generar desde la portada en modo Vídeo con hasta diez fotos, igual que en el chat.

**Alcance:** formulario de portada, selección y pegado de fotos y miniaturas. Se puede extraer la lógica de referencias del chat para que ambos formularios la compartan sin cambiar el comportamiento del chat. **Fuera de alcance:** rediseñar la portada, cambiar modelos, API, WebP, estados, precio, límite del prompt, sesión, dependencias, modo Imagen, lectura programática del portapapeles o despliegue.

1. **R46.** Portada, modo Vídeo: aceptar hasta diez fotos reales JPG, PNG o WebP pegadas de una vez o en tandas, combinadas con el selector múltiple. Pegar otra añade al final, no sustituye a la anterior. Mantener orden, miniaturas y eliminación individual; al alcanzar diez, avisar sin perder el borrador. Validar antes de ocupar una plaza. El modo Imagen conserva pegado de texto y no envía referencias.
2. **R47.** No subir ni generar al seleccionar o pegar. Al pulsar Generar, la portada envía la lista ordenada al proveedor compartido, que prepara WebP y despacha un único POST de generación tras las subidas. Mantener la navegación a `/chat`, la guarda de envío, el login y la conservación del borrador ante fallo previo. Sin indicador de subidas, porcentaje o tiempo estimado.
3. **R48.** Reutilizar la validación, el límite compartido y la presentación de referencias existentes. Liberar URLs de miniaturas al quitar, limpiar y desmontar. Con diez fotos, el editor conserva foco, botones alcanzables y diseño sin recorte ni desbordamiento en 320/390/1440 px. Actualizar el README.

### Aceptación ejecutable

- **A10.1.** `npm test` → exit 0, `# fail 0`; `npm run build` en copia sin `.env*` → exit 0; `git diff --check` → sin salida.
- **A10.2.** `PRISMA_TEST_BASE=http://127.0.0.1:3248 node /tmp/opencode/prisma-home-refs-20261221/browser.cjs` → `RESULTADO: OK`. En Chromium aislado, portada en modo Vídeo: pegado múltiple, pegados sucesivos, selector múltiple, fotos reales en orden, quitar/reponer y 11.ª rechazada; texto y modo Imagen no interceptados; diez subidas WebP en orden y un solo POST de generación simulado después del clic, navegación a `/chat`, sesión y borrador ante error, recepción de puntero a 320/390/1440 px. Cero POST antes de Generar. Si el atajo nativo no está disponible para lotes, usar eventos de pegado con archivos válidos en el harness.
- **A10.3.** `PRISMA_TEST_BASE=http://127.0.0.1:3248 node /tmp/opencode/prisma-references-20261221/browser.cjs` → `RESULTADO: OK`, y GET locales de `/` y `/chat` → `200`.

Archivos previstos: `app/components/GeneratorForm.tsx`, auxiliares compartidos de referencias, `app/chat/page.tsx` solo para reutilizar lo existente, `app/globals.css` si la lista de portada lo necesita, pruebas y `README.md`. Base `34532f8`. Riesgos: acumular pegados y selección no debe duplicar subidas ni perder fotos; el límite de diez no cambia en el servidor y la pestaña antigua mantiene el comportamiento hasta recargar el nuevo despliegue.

# Software · PRISMA · v9 cerrada · Pegar fotos de referencia

Objetivo: añadir fotos copiadas al portapapeles pegándolas en el prompt de Vídeo, sin cambiar el envío de las referencias.

**Alcance:** prompt de Vídeo en `/chat` y en el formulario de portada, selección, vista previa y mensajes de validación de los adjuntos. **Fuera de alcance:** pegar mediante permiso de lectura del portapapeles, interceptar el pegado fuera del prompt, importar imágenes por URL/HTML, cambiar el modo Imagen, aumentar los límites, cambiar API, modelo, historial, estados, precios, dependencias o publicar.

1. **R43.** Al enfocar el prompt de modo Vídeo y pegar una foto real con el atajo o el menú de pegado, añadirla como referencia. Aceptar los archivos del evento de pegado, no enlaces, texto o HTML; seguir pegando texto de forma nativa incluso en modo Imagen. Con carga mixta en Vídeo, una imagen real se interpreta como adjunto y no sustituye el texto del borrador. Sin permisos adicionales de portapapeles ni listener global.
2. **R44.** En el chat, poder combinar selección por archivo y pegados sucesivos, mantener el orden y las miniaturas removibles, revelar las fotos tras pegar aunque Opciones estuviera cerrado y respetar el máximo de diez. En la portada, un único adjunto: pegar una foto válida sustituye la anterior; varias juntas, un formato no admitido o una foto demasiado grande muestran aviso sin perder la que ya estaba. Reusar validación, limpieza de miniaturas y guarda de preparación existentes. Pegar no sube ni genera; al pulsar Generar sigue el mismo flujo WebP.
3. **R45.** La indicación de uso no oculta el campo, las acciones ni las miniaturas a 320/390 px; los mensajes de error siguen anunciándose. Documentar en el README cómo copiar una foto, pegarla en el prompt y usar el selector como alternativa si el navegador no entrega la foto como archivo.

### Aceptación ejecutable

- **A9.1.** `npm test` → exit 0, `# fail 0`; `npm run build` en copia sin `.env*` → exit 0; `git diff --check` → sin salida.
- **A9.2.** `PRISMA_TEST_BASE=http://127.0.0.1:3245 node /tmp/opencode/prisma-paste-20261221/browser.cjs` → exit 0, `RESULTADO: OK`. Navegador aislado: pegado de una o varias imágenes (atajo real en Chromium si está disponible y eventos reproducibles para lotes), opciones visibles, combinación con selector, rechazo de la 11.ª y eliminación; texto pegado en ambos modos, sin adjuntos en Imagen; límite y sustitución en portada; cero POST por pegar y flujo WebP al enviar con API interceptada. Si es necesario, la misma prueba podrá ejecutarse con Playwright MCP. Comprobar al menos vista móvil y escritorio.
- **A9.3.** Repetir `PRISMA_TEST_BASE=http://127.0.0.1:3245 node /tmp/opencode/prisma-references-20261221/browser.cjs` → `RESULTADO: OK`, para no romper el selector, los límites de referencias/prompt ni la sesión. GET local de `/` y `/chat` → `200`.

Archivos previstos: `app/chat/page.tsx`, `app/components/GeneratorForm.tsx`, auxiliar compartido de pegado y pruebas si corresponde, `README.md`, `.ai/`. Base `300d445`. Riesgo: la disponibilidad de una foto como archivo depende de lo que entregue el navegador y la aplicación al copiarla (copiar la dirección solo pega texto). Nunca leer el portapapeles normal del titular para probar.

# Software · PRISMA · v8 cerrada · Referencias y portadas WebP

Objetivo: generar vídeos desde `/chat` con hasta diez fotos, aligerar las fotos de entrada y las portadas públicas, y aceptar prompts de hasta 2.000 caracteres.

**Alcance:** compositor del chat, envío compartido con la portada, API de referencias de vídeo y portadas de la galería pública. **Fuera de alcance:** porcentaje, contador de subidas, ETA o cambios de estados de generación; referencias en modo Imagen; adjuntos múltiples en el formulario de la portada; conversión de resultados o miniaturas privadas del historial; nuevos modelos, dependencias, cambios de configuración/SQL, push/despliegue y generaciones de pago.

1. **R38.** Chat en modo Vídeo: de cero a diez fotos JPG, PNG o WebP, seleccionables juntas o en tandas, miniaturas en orden de selección y eliminación individual accesible. Un intento de superar diez debe mostrar un error sin perder la selección previa. Modo Imagen sigue solo con texto; la portada conserva su único adjunto opcional. Cero fotos: Wan 3.0 texto a vídeo; una: fotograma inicial (`image_url`); dos a diez: [Wan 3.0 Reference-to-Video](https://docs.higgsfield.ai/docs/models/wan-3/reference-to-video), `image_urls` en el mismo orden. Mantener coste orientativo, formatos y duración.
2. **R39.** Preparar cada foto para enviar en WebP real en el navegador, con compresión, proporción y límite de 3 MiB de salida; mantener un WebP válido ya optimizado cuando corresponda. Mensaje recuperable si no se puede leer, convertir o subir; no enviar el original en otro formato. Sin peticiones al seleccionar: al pulsar Generar, subir cada foto por separado, con concurrencia acotada, a `POST /api/references` (`Content-Type: image/webp` binario → `{reference:string}`). Cada referencia emitida tras el PUT es firmada, de corta duración y ligada a la sesión; sin persistirla en el cliente ni ponerla en URLs o logs. El servidor valida origen, sesión, tipo, firma binaria y tamaño antes de acudir a Higgsfield. `POST /api/generate` recibe campos `reference` repetidos, no ficheros ni URLs arbitrarias. El cliente anterior debe recargar para volver a adjuntar; sin referencias conserva el contrato. Sin POST de generación si la preparación falla; conservar borrador ante ese fallo. Ante envío incierto, conservar el tratamiento existente y no reintentar automáticamente.
3. **R40.** Un único límite compartido de 2.000 caracteres en ambos formularios y API, con contador de texto y aviso si se excede. Contar y validar el mismo texto; enviar y guardar el prompt íntegro sin `slice(0, 600)` ni truncado silencioso. Preservar saltos de línea del contenido. Mantener la reserva antes del único POST facturable, el guardado del ID remoto y la separación de sesiones. Idempotencia basada en contenido y orden de fotos, no en la URL ni en el token temporal.
4. **R41.** Convertir `anime`, `cine`, `producto` y `scifi` de `public/assets/photos/` a WebP más pequeños, mismas dimensiones e imagen, y usar únicamente los nuevos archivos en las tarjetas y sus detalles. Los JPG fuente quedan en Git, no duplicados en los estáticos desplegables.
5. **R42.** Mantener «Enviando», «En cola», «Generando», resultado y tratamiento actual de fallos/consulta; sin texto de progreso de subida, ni porcentajes ni temporizador. Conservar el diseño y comprobar escritorio y móvil (poco alto, sin desborde ni bloqueo de Generar). El primer envío exitosamente despachado desde la portada abre `/chat` sin esperar a que el proveedor confirme.

### Aceptación ejecutable

- **A8.1.** `npm test` → exit 0, `# fail 0`; dobles locales comprueban límites 2.000/2.001, mensaje íntegro guardado y enviado, flujos de 0/1/10 fotos, orden y resolución, rechazo de 11/modo Imagen/archivo falso o demasiado grande/token inválido, caducado o de otra sesión, fallo de subida sin generación y repetición con misma clave sin doble cobro.
- **A8.2.** `npm run build` en copia sin `.env*` → exit 0, incluye `/chat`, `/api/references` y `/api/generate`. Servir el build local con entorno de prueba sin credenciales reales; GET `/` y `/chat` → `200`.
- **A8.3.** `PRISMA_TEST_BASE=http://127.0.0.1:3241 node /tmp/opencode/prisma-references-20261221/browser.cjs` → exit 0, «RESULTADO: OK». Navegador aislado con API interceptada: seleccionar/remove/reponer hasta diez, impedir once, WebP comprobado por firma binaria, diez PUT al proveedor simulados en A8.1 y diez envíos individuales de navegador en A8.3, un solo POST de generación con texto de 2.000 caracteres; probar fallo previo, reinicio manual y ausencia de recuento de subidas. Portada → chat con una sola referencia, Imagen sin adjuntos, etiquetas reales y controles alcanzables a 320/390/1440 px. Capturas y logs en el directorio temporal. Si no hay binario local, ejecutar la misma matriz con el navegador MCP y archivar su salida donde sea posible.
- **A8.4.** `file public/assets/photos/*.webp` → cuatro WebP; `ffprobe` para cada uno → mismas dimensiones que `git show HEAD:public/assets/photos/<nombre>.jpg`. Cada tamaño nuevo menor que el original; en navegador las cuatro portadas y al menos un detalle cargan desde WebP. `git diff --check` → sin salida.

Archivos previstos: `app/chat/{page.tsx,chat.css}`, `app/components/{ChatProvider,GeneratorForm,Gallery}.tsx` y auxiliares del compositor, `app/globals.css` si se necesita, `app/api/{references,generate}/route.ts`, `lib/{generation-limits,references,validation,higgsfield}.ts`, pruebas de servidor, `public/assets/photos/`, `README.md`, `DESIGN.md`, `.ai/`.

Riesgos: las diez fotos no caben juntas en el límite predeterminado de la función de Vercel; dividir la subida sin trasladar secretos al navegador. Las subidas previas se almacenan temporalmente en Higgsfield incluso si una posterior falla; no constituyen solicitudes de generación. El proveedor no documenta un máximo de prompt en los esquemas consultados; las pruebas deben probar que PRISMA no lo acorta, pero no afirman aceptación de 2.000 caracteres en producción. Mantener historial y credenciales intactos. Base `ff26f23`; no restaurar la eliminación preexistente de `.~lock.README.md#` ni sobrescribir notas anteriores.

# Software · PRISMA · v7 cerrada · Acceso y chat compacto

Objetivo: abrir el chat desde la portada o desde un trabajo del historial sin generar, y dar prioridad a la conversación y a los medios en la vista móvil.

**Alcance:** navegación Inicio/Historial → `/chat`, vista activa y archivada, y ajuste proporcional del compositor, la cabecera y los medios. La quinta captura define la organización, no la marca ni las funciones: interfaz oscura, cabecera discreta, burbuja a la derecha, archivo a la izquierda y un único cuadro inferior. Conservar la identidad PRISMA. Publicación autorizada solo después de aprobar la auditoría. **Fuera de alcance:** rediseñar la portada o la galería, copiar controles ajenos, conversaciones persistentes, cambiar backend, modelos, precios, políticas de sesión, dependencias, recursos de producción, configuración de servicios, credenciales o generación real.

1. **R33.** La portada ofrece un acceso visible «Chat» a `/chat` en móvil y escritorio, sin rellenar el generador ni hacer un POST. Desde «Historial», «Abrir en el chat» selecciona el trabajo en la misma pestaña; conservar el acceso al archivo original. «Volver al chat actual» recupera los turnos de la pestaña. Abrir la portada y entrar por «Chat» vuelve a la vista actual, no a un archivo anterior. Historial y generación mantienen su requisito de sesión.
2. **R34.** Secciones diferenciadas: cabecera compacta, hilo con desplazamiento propio y compositor fuera de ese desplazamiento. Sin superposición sobre imágenes, mensajes ni controles de vídeo; sin relleno artificial fijo. Burbuja de ancho limitado, medio completo y de tamaño moderado, imagen y vídeo vertical u horizontal sin recorte, vídeo con controles nativos. En el archivo, usar la misma jerarquía con un regreso compacto.
3. **R35.** Un compositor redondeado y agrupado: prompt legible, fila de acciones compacta y opciones secundarias plegables. Vídeo/Imagen, formato, duración, resolución, adjunto y coste conservan su comportamiento y valor inicial; el coste de vídeo sigue a la vista antes del envío. El compositor de vídeo cerrado, sin adjunto ni error, mide como máximo 156 CSS px a 390×844, fuera del área segura. Se mantiene el aviso accionable ante envío incierto, la consulta de estado y la guarda de un solo POST.
4. **R36.** No se salen de pantalla los controles entre 320 y 1440 px. Mantener teclado, etiquetas, foco visible, cierre del historial con `Escape` y restitución de foco, operación con movimiento reducido y acceso al contenido con poca altura. El historial cerrado no se pinta ni ocupa el hilo a ningún ancho; al seleccionar un archivo el hilo empieza arriba sin desplazar el documento. Los controles principales del compositor (modo, opciones y generar) tienen un blanco táctil de al menos 44 px de alto a 390 px. No cargar medios privados tras cerrar sesión. Actualizar las instrucciones de uso y registrar la evidencia.
5. **R37.** Tras aprobar A1–A4, registrar solo la interfaz y su documentación en un commit, avanzar `origin/main` sin forzar, y comprobar que el dominio público sirve el cambio. Las notas `.ai/`, evidencias y credenciales no se publican. No modificar Vercel, Supabase ni las claves si algo falla.

### Aceptación ejecutable

- **A1.** `npm test` → exit 0, `# fail 0`; `npm run build` en copia sin `.env*` → exit 0, incluye `/chat`.
- **A2.** Servir esa compilación en `127.0.0.1:3236` (3235 para la auditoría independiente); `for route in / /chat; do curl -fLsS -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:3236$route"; done` → `200`, `200`.
- **A3.** `PRISMA_TEST_BASE=http://127.0.0.1:3236 node /tmp/opencode/prisma-chat-mobile-20261220/round2-browser/chat-mobile.cjs` → exit 0. Entrada directa y apertura del historial con cero POST; primer envío desde portada y siguiente desde chat (un POST interceptado por acción y payload correcto); regreso al hilo, portada y archivo decodificados, imagen temporal y vídeo de retrato reales de fixture con controles, fallo de medio, modo y parámetros plegables, coste, foco y cierre del lateral, historial cerrado invisible en escritorio, scroll de archivo al inicio, y fronteras hilo/compositor sin solapamiento/desborde a 320/390/1440 y con poca altura. Comprobar rectángulos y recepción de puntero de cada acción, no solo el ancho del documento, y pulsar Generar en el viewport móvil con un evento real del navegador. Medición de compositor y blancos táctiles y capturas estables de actual y archivado. Navegador local aislado; ningún POST llega al servidor.
- **A4.** `git diff --check` → sin salida. Inspeccionar capturas a 390 y 1440 y revisar las diferencias con el alcance y el informe de pruebas.
- **A5.** `git diff --cached --check` → sin salida; `git push origin main` → avance; `git ls-remote --exit-code origin refs/heads/main` → coincide con `git rev-parse HEAD`. GET de `https://prisma-dun-nine.vercel.app/` y `/chat` → dos `200`, `/api/history` sin sesión → `401`. Comprobar en la respuesta pública el nuevo enlace «Chat» y el compositor de esta revisión y, si es posible, pulsar ese enlace en navegador sin sesión y sin POST. No abrir historial real con credenciales del titular.

Archivos previstos: `app/page.tsx`, `app/chat/{page.tsx,chat.css}`, `app/globals.css` (solo acceso en portada); `app/components/{History,RefineFrame}.tsx` solo si la presentación lo necesita; `README.md`, `DESIGN.md`, `.ai/`. Las pruebas de navegador y capturas quedan en `/tmp/opencode/prisma-chat-mobile-20261220/`.

Riesgos: no duplicar operaciones con coste al navegar, no perder la conversación de la pestaña o exponer trabajos sin sesión, y no confundir una emulación de móvil con una prueba en Safari físico. El layout de poca altura debe permitir alcanzar controles aunque el teclado reduzca el espacio.

# Software · PRISMA · v6 anterior · Publicación del chat

Objetivo: publicar la versión v5 aprobada en `https://prisma-dun-nine.vercel.app` y confirmar el recorrido desde su portada a su chat.

1. **R31.** Confirmar que el código publicado coincide con el validado en v5. Registrar en Git solo la interfaz y su documentación (`app/chat/`, los componentes editados, `app/{globals.css,layout.tsx,page.tsx}`, `README.md`, `DESIGN.md`). Enviar a `origin/main` como avance normal, sin alterar la historia.
2. **R32.** Verificar `/` y `/chat/` en el dominio público y ejecutar una comprobación de navegador sobre ese dominio: primer envío desde la portada → `/chat`, una sola solicitud simulada, burbuja y estado. Las API de sesión, generación e historial se simulan exclusivamente dentro del navegador de prueba; no se hace un POST real ni se comparte contraseña.

Fuera de alcance: nueva implementación o corrección de v5, forzar Git, incluir notas locales o secretos, instalar CLI, cambiar variables/despliegues de otros proyectos, modificar Supabase/SQL y consumir créditos.

- `git diff --cached --check` → sin salida; `git push origin main` → avance sin force; `git ls-remote --exit-code origin refs/heads/main` → coincide con `git rev-parse HEAD`.
- `for path in / /chat/; do curl -fsSL -o /dev/null -w '%{http_code} %{url_effective}\n' "https://prisma-dun-nine.vercel.app$path"; done` → dos `200`, en el mismo dominio. `curl` sin sesión a `/api/history` → `401`.
- Comprobación aislada del navegador público → ubicación `/chat`, burbuja y estado «Generando imagen»; `1` POST interceptado, `0` POST reales. El resto de la matriz se conserva en v5 y no se repite.

Riesgo: un avance de Git por sí solo no acredita el despliegue. Si el dominio conserva la versión anterior, informar por separado el estado de Git y el de Vercel; no cambiar vinculación o credenciales sin confirmación.

# Software · PRISMA · v5 cerrada localmente · Chat y portadas

Objetivo: iniciar una generación desde la portada y continuar en `/chat` con la idea enviada, el estado, el resultado y acceso visual al historial privado.

Alcance: interfaz de la portada, chat y vista del historial existente. Fuera de alcance: desplegar o publicar, gastar créditos, modificar las API, Supabase/SQL o la autenticación del servidor, crear cuentas o conversaciones persistentes, cambiar modelos o enviar al proveedor mensajes anteriores como contexto.

1. **R26.** Con sesión activa, el primer envío válido en `/` navega a `/chat` en el mismo origen y dispara un solo POST. El chat muestra esa idea y admite envíos siguientes sin perder los turnos de la pestaña. Conserva tipo, formato, duración, resolución, coste indicativo y adjunto válido. Si falta sesión, conservar el borrador al pedir acceso y no enviar automáticamente tras autenticación. La entrada directa a `/chat` funciona sin reenvíos.
2. **R27.** Burbuja del usuario a la derecha; al lado izquierdo de la conversación, marco de generación inspirado en el `RefineFrame` aportado: neblina/barrido suave, puntos y etiqueta inferior para el estado real de envío/cola/generación. Al cargar el archivo, transición breve a imagen completa o vídeo con controles y enlace. No simular porcentaje, refinado del proveedor, fotogramas adelantados ni cancelación. El compositor queda visible al pie. Conservar consulta por ticket, límite de espera y advertencia de envío incierto sin auto-reenvío. Al salir o caducar, ocultar y limpiar turnos, tickets/medios e historial; abortar consultas obsoletas. No poner datos privados en URL, almacenamiento persistente ni logs.
3. **R28.** Historial desplegable a la izquierda (adaptable a móvil) con filas seleccionables para abrir el trabajo sin generar de nuevo; volver al chat actual conserva el trabajo en curso. La vista de la portada conserva el acceso actual a historial y galería. Ambas vistas muestran miniatura de imagen o fotograma del vídeo guardado desde `/api/history/file?id=…` con sesión; sin reproducción automática ni descargas masivas de vídeo. Mantener paginación, refresco, estado vacío, pendiente/error y enlaces privados. Si el fichero no carga, mostrar alternativa que permita abrirlo sin fingir que hay portada.
4. **R29.** 320–1440 px sin recortes ni desbordamiento horizontal, incluyendo controles de vídeo. Navegación, menú y compositor accesibles con teclado, foco visible, estados anunciados y respeto a movimiento reducido. No copiar marcas ni controles ajenos de la referencia.
5. **R30.** Ajustar el README si cambia el recorrido documentado; no tocar configuración, dependencias, datos ni la galería. Adjuntar evidencia reproducible con respuestas locales simuladas.

### Direction contract · `/chat` (Operate)

- **THESIS:** la idea enviada y su resultado son el centro; las generaciones previas no ocupan el lienzo principal.
- **OWN-WORLD:** fondo oscuro mate, controles compactos, tipografía y triángulo de PRISMA, lima para la acción, contraste claro entre burbuja propia, archivos y fondo.
- **STORY:** enviar una idea, ver en qué estado está, abrir la pieza sin recortarla; recuperar otras piezas desde el lateral.
- **FIRST VIEWPORT:** rail estrecho a la izquierda con historial expandible, título corto arriba, columna central de chat (aprox. 900 px máximo), burbuja alineada a la derecha, marco de puntos durante la espera y compositor anclado abajo. En móvil, historial como panel; ni el panel ni el teclado deben ensanchar la ventana.
- **FORM:** referencia visual y `RefineFrame` del titular, adaptados a la identidad existente; trabajo code-led, `seed: none (unavailable)`. El gesto distintivo es la neblina que recorre el campo de puntos y da paso al archivo real. La trama se queda estática con movimiento reducido y la etiqueta sigue anunciando el estado; no se añade WebGL ni dependencias al proyecto.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance. No se reemplaza el sistema visual existente ni se añaden recursos raster de producción.

### Aceptación ejecutable

- **A1.** `npm test` → exit 0, `# fail 0`. `npm run build` en copia sin `.env*` → exit 0 y ruta `/chat`, además de las API existentes.
- **A2.** Servir esa compilación local con `npm run start -- --hostname 127.0.0.1 --port 3217`; `curl -fsSL -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3217/chat/` → `200`. No es un despliegue.
- **A3.** Contra esa instancia, `node /tmp/opencode/prisma-chat-srCbpR66/chat-browser.cjs` → exit 0: inicio sin sesión y borrador, transición desde home y un POST con los parámetros, estados de imagen/vídeo y segundo envío, medios decodificados, portadas privadas de ambos tipos, selección/paginación y alternativa de error, nuevo acceso a chat y cierre/expiración sin filtración ni reenvíos. Medir 320/390/1440 px y capturar escritorio (en curso y resultado) y móvil (historial).
- **A4.** `git diff --check` → sin salida; inspección de cambios, render de capturas y contraste/foco del panel. No hay cambios ni peticiones de generación remotas.

Archivos esperados: `app/page.tsx`, `app/layout.tsx`, `app/chat/`, `app/components/GeneratorForm.tsx`, `app/components/History.tsx`, nuevos componentes/estado cliente en `app/`, CSS acotado al chat y a miniaturas, `README.md`, `DESIGN.md`, notas `.ai/`. Evidencia separada en `/tmp/opencode/prisma-chat-srCbpR66/`.

Riesgos: cada envío es una operación con coste; evitar bucles, dobles POST y nuevos envíos al navegar o reabrir. Un vídeo puede no dar fotograma si falla el enlace o códec: no sustituirlo por una portada falsa. Los turnos de la pestaña no son persistentes; tras recarga la fuente durable sigue siendo Historial. El guardado de la copia sigue dependiendo de la infraestructura preexistente y no se verifica en producción en este bloque.

# PRISMA · v4 anterior · Historial compartido

Objetivo: recuperar las generaciones desde ambos móviles y el PC, copiando los archivos sin depender de una pestaña ni del equipo encendido.

Alcance: mismo espacio privado para quienes conocen la contraseña. Sustituye la exclusión de Supabase e historial de v3, mantiene R11–R20 salvo exigir el registro previo a generar. Fuera: despliegue, aplicar SQL remoto, cuentas individuales, configurar servicios del titular, cobros, importar resultados antiguos, borrado y cambios de modelo.

1. R21. Reservar en Supabase antes de enviar al proveedor; si falta configuración o falla la reserva, no gastar. Registrar tipo, prompt, fecha, estado e ID remoto antes de confirmar aceptación; conservar validación e idempotencia, sin reenvíos automáticos. Tratar explícitamente el envío incierto.
2. R22. Sin navegador: tarea de Supabase Cron con Vault → POST protegido `/api/history/sync` en la web desplegada. Procesar pendientes por lotes acotados sin tickets; persistir estados terminales y copiar bytes a Storage privado con ruta determinista. No marcar guardado antes de la copia. Fallos transitorios recuperables, evitar carreras, no guardar enlaces temporales como resultado. Proteger destinos HTTPS, tipos, tamaño y tiempos.
3. R23. Historial compartido paginado solo con sesión activa y sin caché. `GET /api/history?offset=0` → `{items:[{id,mode,prompt,createdAt,status}],hasMore}` (UUID, video/image, texto, ISO, submitting/queued/in_progress/completed/failed/unknown). `GET /api/history/file?id=<uuid>` → redirección temporal privada solo para guardados. No exponer secretos, rutas arbitrarias ni datos privados en logs. Tabla con RLS y privilegios restringidos. Migración no destructiva, instrucciones de reversión conservando datos.
4. R24. Acceso «Historial» en móvil y escritorio tras entrar. Estado vacío, carga, errores, actualizar, anteriores y abrir archivos. Refrescar pendientes y tras aceptación sin repetir generación; limpiar al salir. Conservar aspecto, accesibilidad y flujo del generador. Diferenciar copia guardada de resultado temporal.
5. R25. Documentar configuración, comprobaciones y límites. Archivos: `app/api/{generate,history}/`, `lib/`, `supabase/`, `tests/`, `.env.example`, `app/page.tsx`, `app/components/`, `app/globals.css`, `README.md`, `.ai/`.

Aceptación local: `npm test` → 0 incluyendo dobles de proveedor, persistencia, archivo sin sesión de navegador, nueva sesión y límites de acceso; `npm run build` → 0 con las rutas anteriores, en copia sin secretos. `npm run start -- --hostname 127.0.0.1 --port 3196` y `curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3196/` → 200. `node /tmp/opencode/prisma-history-6Ymr2vs2/history.cjs` → 0 con API simulada a 320, 390 y 1440, recuperación, logout y sin desbordamiento. `git diff --check` → sin salida.

Aceptación operativa, posterior a esta entrega en código: aplicar migración, configurar Vercel y Vault, y activar Cron según README; comprobar `GET /api/history` sin sesión → `401` y lectura autenticada. Con la siguiente generación que el titular decida pagar, cerrar la página tras confirmación y abrir el archivo guardado en otro dispositivo. La comprobación local no sustituye esta prueba.

Riesgos: no hay configuración local de Supabase, no se puede validar la infraestructura remota con las pruebas locales. Depende del despliegue, Cron, secretos, almacenamiento disponible y plazo del proveedor. No hay transacción distribuida entre aceptación y guardado del identificador. La contraseña compartida da acceso a todos los textos y archivos. No prometer recuperación de trabajos previos o no confirmados.

# Software · PRISMA · v3 anterior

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
