# PRISMA

## Platform
Web en español, de escritorio a móvil, con destino Vercel.

## Propósito
Quien quiere probar una idea visual puede escribirla, elegir el formato y explorar el catálogo. La generación será privada con contraseña compartida. Vídeo con Wan 3.0 en tres submodos explícitos —Texto (`text-to-video`), Fotogramas (`image-to-video`, con fotograma inicial obligatorio y final opcional) y Referencias (`reference-to-video`, de 1 a 10 fotos en orden)— con duración entera de 2 a 30 segundos, resolución 480p/720p/1080p y audio opcional (Con audio por defecto). Imagen con SOUL V2: Texto al inicio, o Desde una foto con una referencia seleccionada, arrastrada o pegada y una instrucción, tanto en portada como en el chat. Ambos por Higgsfield, sin selección de modelo en la interfaz. Wan 3.0 documenta 2–30 s; 45 y 60 s no se ofrecen porque exceden el máximo del proveedor. El fotograma final no añade sobrecoste a la estimación orientativa.

La foto de entrada solo se sube al pedir la generación; el historial de PRISMA guarda el texto y el resultado, no el adjunto de entrada.

Los vídeos completados permiten continuar la generación desde su último fotograma real, extraer fotograma inicial o final y descargar un JPEG. La extracción ocurre en el navegador con Canvas leyendo el vídeo same-origin por `/api/video/source` (autenticado, con ticket o identificador del historial y soporte de `Range`), para evitar CORS y no depender de FFmpeg en Vercel. El historial conserva `mode=video|image` sin migración; los trabajos archivados sin metadatos deducen proporción y resolución de las dimensiones del vídeo.
