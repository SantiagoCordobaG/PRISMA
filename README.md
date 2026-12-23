# PRISMA

Interfaz en español para generar vídeos e imágenes a través de Higgsfield. La página y la galería de ejemplos son públicas. Para generar o ver el historial se necesita la contraseña privada de PRISMA; no es la contraseña de la cuenta de Higgsfield.

| Modo | Modelo asignado en el servidor | Entradas |
| --- | --- | --- |
| Vídeo · Texto | Wan 3.0 (`text-to-video`) | Texto, 2–30 segundos, 480p/720p/1080p y audio opcional (activado por defecto) |
| Vídeo · Fotogramas | Wan 3.0 (`image-to-video`) | Texto, fotograma inicial obligatorio y final opcional, 2–30 segundos, resolución y audio |
| Vídeo · Referencias | Wan 3.0 (`reference-to-video`) | Texto, de 1 a 10 fotos de referencia en orden, 2–30 segundos, resolución y audio |
| Imagen · Texto | SOUL V2 (`standard`) | Texto |
| Imagen · Desde una foto | SOUL V2 (`image-to-image`) | Una foto de referencia y texto |

Wan 3.0 documenta duraciones enteras de 2 a 30 segundos; la interfaz y la API ofrecen cualquier entero entre 2 y 30 (5 s inicial). Elegir un fotograma final no añade sobrecoste a la estimación: el coste orientativo depende de la duración y la resolución, con las tarifas actuales por resolución. Las duraciones de 45 y 60 s no se ofrecen porque exceden el máximo documentado del proveedor.

## Crear en el chat

Pulsa **Chat** en la cabecera de la portada para entrar sin generar. Si ya escribiste tu primera idea en la portada, con la sesión iniciada también puedes pulsar **Generar**: `/chat` se abre con tu mensaje y el estado de la solicitud.

La imagen se muestra completa y el vídeo se puede reproducir en el hilo. Elige **Vídeo** o **Imagen** en el cuadro inferior. En modo **Vídeo**, elige además un submodo explícito: **Texto**, **Fotogramas** o **Referencias** (Texto al inicio). Solo se muestran los controles del submodo activo y se envía únicamente lo de ese submodo; al alternar se conservan los borradores de los otros. El selector de audio (**Con audio** o **Sin audio**) acompaña a la duración y la resolución. En pantallas de al menos 720 px, el botón de adjuntar (en Referencias), el formato, la duración, la resolución, el audio y **Generar** están directamente en la misma fila que el selector de modo; en pantallas más estrechas, abre **Opciones** para cambiar esos valores (al entrar en Referencias en móvil, Opciones se abre para mostrar el botón de adjuntar). Cada envío solicita una generación independiente.

Puedes escribir hasta **2.000 caracteres** por idea tanto en la portada como en el chat. En **Texto** no se adjuntan fotos. En **Fotogramas** hay dos contenedores discontinuos, **Fotograma inicial** y **Fotograma final**: admite clic, arrastrar y soltar, vista previa, reemplazo y eliminación; el inicial es obligatorio y el final queda deshabilitado hasta que exista un inicial (al quitar el inicial se limpia también el final). En **Referencias** puedes seleccionar fotos JPG, PNG o WebP con el botón de adjuntar o copiar una foto y pegarla en el campo del prompt (`Ctrl+V`, `⌘V` o **Pegar**); si tu navegador solo pega la dirección o no reconoce la foto, usa el selector de archivos. Tanto en la portada como en el chat puedes combinar fotos pegadas y seleccionadas, de **1 a 10** en total, en el orden en que las adjuntas. Las miniaturas aparecen en **Opciones** en pantallas estrechas y, desde 720 px, en una tira horizontal bajo la fila del compositor; puedes quitar cada foto antes de generar.

En modo **Imagen**, **Texto** sigue siendo la opción inicial. Para partir de una foto, elige **Desde una foto** en la portada o en el chat. Selecciona o arrastra **una** foto JPG, PNG o WebP, o pégala en el cuadro de texto. Puedes previsualizarla, reemplazarla o quitarla. Describe el resultado que buscas —por ejemplo, «mantén la taza y cambia el fondo a azul»— y pulsa **Generar**. Se genera una imagen nueva a partir de la referencia; no se modifica el archivo original. El resultado aparece en el chat y se guarda por el flujo normal del **Historial**; la foto de entrada se envía a Higgsfield, pero PRISMA no la archiva.

Al pulsar **Generar**, el navegador prepara las fotos en WebP y, si el navegador no puede codificar WebP, las prepara automáticamente en PNG; después las sube por separado. El límite es de 20 MiB por original y 3 MiB por foto preparada (hasta 2048 px de lado). Si una foto no se puede preparar o subir, revisa el mensaje antes de intentarlo de nuevo. Si tenías el chat abierto antes de la actualización, recarga la página para adjuntar fotos.

La conversación actual se conserva en la pestaña. Después de recargar, abre el **Historial** para recuperar las generaciones registradas.

### Continuidad y fotogramas de un vídeo

En un vídeo completado del hilo o de la vista del historial aparecen cuatro acciones: **Continuar vídeo**, **Extraer fotograma inicial**, **Extraer fotograma final** y **Descargar fotograma**. La extracción se hace en el navegador con Canvas; **Continuar vídeo** toma el último fotograma real como fotograma inicial en una nueva generación de **Fotogramas** y conserva la relación de aspecto, la resolución y el audio del vídeo anterior. **Extraer fotograma final** necesita un fotograma inicial ya cargado. No se genera ni se gasta al extraer o descargar. Para evitar problemas de CORS y no depender de FFmpeg en Vercel, el vídeo se lee en el mismo origen a través de `/api/video/source` (por sesión, con ticket o identificador del historial y soporte de `Range`); si el archivo guardado ya no está disponible o el navegador no puede decodificar el códec, se muestra un mensaje claro. **Descargar fotograma** guarda un JPEG del instante actual del reproductor.

El streaming desde `/api/video/source` consume ancho de banda y tiempo de función en Vercel; los vídeos archivados sin metadatos deducen proporción y resolución de sus dimensiones.

## Historial compartido

Abre la misma web en el móvil o el PC, inicia sesión y entra en **Historial** desde la portada o desde el panel izquierdo del chat. Las generaciones guardadas muestran una miniatura de la imagen o un fotograma del vídeo, cuando el archivo se puede cargar. Usa **Abrir en el chat** para revisar un trabajo sin generar otra vez y **Volver al chat actual** para regresar a tu conversación.

Todos los que conocen la contraseña de PRISMA pueden leer los textos y abrir los archivos del grupo. No hay cuentas individuales. No compartas la contraseña con quien no deba tener ese acceso.

Espera a que PRISMA confirme el envío antes de cerrar la página o apagar el PC. El identificador del trabajo queda registrado en Supabase. Una tarea en la nube consulta a Higgsfield y copia el vídeo o la imagen a almacenamiento privado aunque todos los navegadores estén cerrados. Puedes volver a iniciar sesión desde otro dispositivo sin repetir la generación ni conservar el ticket del primero.

El resultado recién generado que aparece en el chat usa un enlace **temporal**. Solo el estado **Guardado** en el historial confirma la copia. Si caduca un enlace de acceso al archivo guardado, vuelve a abrirlo desde el historial. No se importan automáticamente trabajos anteriores a la activación. Los archivos ocupan espacio en tu proyecto de Supabase; vigila el uso y conserva una copia independiente de lo importante.

Si la conexión se corta antes de la confirmación, revisa el historial y la cuenta del proveedor antes de volver a generar. Una aceptación en Higgsfield seguida de un fallo al registrar su identificador requiere comprobación manual. No pulses **Generar** para consultar el progreso: sería otra solicitud de pago.

## Desarrollo local

Usar Node.js 22 y npm. En una copia nueva, instalar desde el archivo de bloqueo con `npm ci`. No usar un servidor de archivos estáticos sobre la raíz del proyecto: expondría archivos privados y no ejecutaría la API.

1. Crear `.env.local` a partir de `.env.example` sin sobrescribir una configuración existente.
2. Configurar las variables de la tabla en privado. No usar el prefijo `NEXT_PUBLIC_`, no subir el archivo a Git ni enviar secretos por chat.
3. Ejecutar `npm run dev` y abrir `http://localhost:3000`. Reiniciar el proceso tras cambiar variables.

| Variable de servidor | Valor |
| --- | --- |
| `PRISMA_PASSWORD` | Contraseña compartida de acceso. Usar un valor aleatorio largo y exclusivo de PRISMA. |
| `HF_API_KEY_ID` | Identificador de la clave de la API de Higgsfield. |
| `HF_API_KEY_SECRET` | Secreto de esa misma clave. |
| `SUPABASE_URL` | URL del proyecto Supabase, no la URL de PostgreSQL. |
| `SUPABASE_SECRET_KEY` | Clave de servidor `sb_secret_…` de **Settings → API Keys**. Si el proyecto usa claves antiguas, configurar `SUPABASE_SERVICE_ROLE_KEY` en su lugar. No usar `anon` ni `publishable`. |
| `CRON_SECRET` | Secreto aleatorio de al menos 32 caracteres, exclusivo de esta tarea. El mismo valor debe configurarse en Vault. No usar la contraseña de PRISMA. |
| `HISTORY_RESULT_HOSTS` (opcional) | Sustituye los dominios permitidos por defecto (`higgsfield.ai` y sus subdominios) por una lista de hosts exactos separados por comas. Añade solo CDNs confirmados por Higgsfield, sin protocolo, puerto ni ruta. |

Con credenciales reales, pulsar **Generar** envía el texto y, si corresponde, las referencias al proveedor. Las fotos se suben a Higgsfield antes de solicitar la generación; el historial registra el texto, no las fotos de entrada. Generar puede consumir saldo. Para probar sin gastar usa `npm test`. No conectes una instancia de pruebas a la base de datos de producción.

En vídeo se selecciona 720p inicialmente y el audio está activado por defecto. La interfaz muestra una estimación en USD basada en la tarifa estándar de Wan 3.0 [para texto](https://console.higgsfield.ai/models/alibaba%2Fwan-3.0%2Ftext-to-video/playground), [para fotograma inicial](https://console.higgsfield.ai/models/alibaba%2Fwan-3.0%2Fimage-to-video/playground) y [para referencias sin vídeo de entrada](https://console.higgsfield.ai/models/alibaba%2Fwan-3.0%2Freference-to-video/playground), sin consultar al proveedor. El coste final lo determina Higgsfield. Un fotograma final opcional no añade sobrecoste a la estimación. En modo Imagen no se elige resolución, duración ni audio.

## Verificación

- `npm test`: pruebas de servidor con respuestas simuladas, sin consumir créditos.
- `npm run build`: compilar el proyecto.
- `npm run start -- --hostname 127.0.0.1 --port 3000`: servir la compilación local en modo producción.

### Diagnóstico de SOUL V2 sin generar

Con las dos variables `HF_API_KEY_ID` y `HF_API_KEY_SECRET` guardadas en el `.env.local` privado, ejecutar:

```bash
node --env-file=.env.local scripts/check-soul.mjs
```

El comando solo pide una estimación a Higgsfield. No genera una imagen ni necesita `PRISMA_PASSWORD`. Un `401` indica que Higgsfield no aceptó las credenciales; con un `403`, comprobar acceso y saldo de la cuenta. Un importe devuelto confirma que el estimador respondió, no que el saldo o la generación estén verificados.

Si el fallo se produce en el despliegue, buscar `provider_failure` en los logs de la función y revisar la etapa, clase y código. No compartir cabeceras ni secretos. Ante un fallo de red al enviar una generación, comprobar si Higgsfield la aceptó antes de enviar otra.

## Preparación para Vercel

Importar la raíz de PRISMA como proyecto Next.js, sin exportación estática. Configurar las variables en **Settings → Environment Variables** para el entorno correspondiente antes de desplegar. Usar credenciales separadas en Preview o dejar la generación deshabilitada. Tras modificar los valores, crear un nuevo despliegue.

La contraseña compartida es una solución temporal. Antes de abrir el acceso a clientes, configurar protección contra intentos repetidos y límites de gasto, y migrar a cuentas individuales con autorización por usuario.

### Activar el historial y el guardado automático

Vincular Supabase a GitHub no basta: PRISMA necesita la conexión de servidor, la tabla y la tarea programada. Usa el proyecto de Supabase que quieres compartir y habilita todo en el mismo entorno de producción.

1. **Supabase → SQL Editor:** aplica [`supabase/migrations/0001_history.sql`](supabase/migrations/0001_history.sql). Crea la tabla `prisma_generations` y el bucket **privado** `prisma-results`. No habilites acceso público. Usa un proyecto de pruebas distinto para Preview.
2. **Vercel → Settings → Environment Variables:** configura `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (o la alternativa indicada arriba) y `CRON_SECRET` en **Production**; conserva la contraseña y las credenciales de Higgsfield. Despliega el código con esas variables. Si un despliegue ya estaba creado, vuelve a desplegar para que reciba los valores. Sin conexión a Supabase, la aplicación no envía generaciones que no pueda registrar.
3. **Supabase → Vault:** crea `prisma_history_url` con la URL completa `https://TU-DOMINIO/api/history/sync` de producción y `prisma_history_secret` con el valor exacto de `CRON_SECRET`. No copies claves al repositorio, al chat ni a un archivo SQL. Usa la URL pública de producción sin barrera de autenticación de despliegue; el endpoint valida su propio secreto.
4. Habilita **Cron** (`pg_cron`) y `pg_net` en ese proyecto si no están disponibles. Ejecuta aparte [`supabase/cron.sql`](supabase/cron.sql) en SQL Editor. Esta tarea, no el PC, copia los resultados. Verifica Cron tras activar y tras rotar el secreto. El script también indica cómo desprogramar la tarea conservando tabla y archivos. No expongas `vault` ni `net` mediante la API de datos.

Supabase debe seguir activo, disponer de espacio y permitir archivos de hasta el tamaño que quieres guardar. PRISMA archiva MP4, JPEG, PNG y WebP de hasta 50 MB por archivo. Comprueba que Vercel admite el tiempo solicitado por las funciones de generación y archivado (por ejemplo, con [Fluid Compute](https://vercel.com/docs/fluid-compute)). Cron revisa trabajos pendientes cada minuto y procesa uno por pasada. Si la copia falla, la fila puede permanecer visible sin archivo; guarda una copia manual antes de que caduque el enlace original. Los enlaces de archivos del historial conceden acceso mientras sean válidos: no los compartas fuera del grupo.

### Comprobar la puesta en marcha

- **Sin gastar saldo**: en una ventana privada, sin iniciar sesión, comprueba que `/api/history` devuelve `401` y que la página pública no muestra el historial. Después de entrar con la contraseña, la sección debe mostrar la lista o el estado vacío, no un aviso de configuración. Esto comprueba la lectura, no la copia automática.
- **Con la próxima generación que quieras pagar**: espera la confirmación de aceptación. Cierra la página y, desde el otro móvil, abre la misma URL de producción e inicia sesión. Busca el texto enviado y abre el archivo cuando figure como **Guardado**. Comprueba en Storage que existe la copia privada. No repitas el envío como prueba.
- **Si sigue pendiente**: en Supabase Cron comprueba que `prisma-history-sync` esté activo. Un registro correcto de Cron solo confirma que se programó la llamada; comprueba también el estado HTTP en `net._http_response` y el estado del trabajo en **Historial**. Un `401` del proceso automático requiere revisar el secreto y la URL de producción; un `503`, las variables y la migración. Si hay un fallo al copiar, revisa los límites del almacenamiento y del archivo antes de que [caduque el resultado de Higgsfield](https://docs.higgsfield.ai/docs/concepts/requests). No publiques en los registros claves, textos ni enlaces firmados.

Referencias: [Wan 3.0](https://docs.higgsfield.ai/docs/models/wan-3), [SOUL V2 Texto](https://docs.higgsfield.ai/docs/models/soul-2/generate), [SOUL V2 Desde una foto](https://open.higgsfield.ai/models/higgsfield-ai/soul/v2/image-to-image/api-reference), [ciclo de solicitudes](https://docs.higgsfield.ai/docs/concepts/requests), [variables en Vercel](https://vercel.com/docs/environment-variables).
