# Diseño de PRISMA

## Identidad existente

La portada y el chat comparten el fondo grafito, las superficies oscuras, los textos claros, el triángulo de PRISMA y el lima para acciones, foco y archivos guardados. Archivo se reserva para marca y titulares; Inter, para controles y lectura. Los colores y familias compartidos viven en `app/globals.css`.

## Chat de creación

- **Conversación:** cabecera discreta, burbuja de la idea a la derecha y archivo o estado a la izquierda, en una columna centrada. El hilo se desplaza por separado; el compositor queda debajo en una sola superficie, con opciones secundarias plegables. El medio conserva sus proporciones sin quedar bajo la caja de texto.
- **Compositor:** el texto se puede revisar en varias líneas con el contador de caracteres a la vista. En modo **Vídeo** hay un selector explícito **Texto / Fotogramas / Referencias** visible también en móvil, con solo los controles del submodo activo y el selector de audio (**Con audio / Sin audio**). **Fotogramas** usa dos contenedores compactos de borde discontinuo, inicial y final, con vista previa, reemplazo y eliminación; el final queda deshabilitado sin inicial. **Referencias** permite pegar o seleccionar de 1 a 10 fotos en orden con miniaturas numeradas que se pueden quitar; en escritorio los controles del submodo y audio comparten fila con modo y Generar, y las miniaturas ocupan una tira horizontal en la segunda fila. En móvil, las opciones siguen plegadas en **Opciones** y los fotogramas quedan visibles fuera de ese pliegue. No se añade un contador de subidas ni cambia la espera de generación.
- **Continuidad de vídeo:** los vídeos completados ofrecen acciones discretas (Continuar vídeo, Extraer fotograma inicial, Extraer fotograma final, Descargar fotograma) con botones de estilo fantasma, estado ocupado y mensajes accesibles. La extracción usa Canvas sobre el vídeo servido en el mismo origen y no introduce marcos falsos ni animaciones nuevas; continuar conserva proporción, resolución y audio en el compositor de Fotogramas.
- **Marco de espera:** la trama de puntos y la neblina adaptan el `RefineFrame` de referencia a los tonos de PRISMA. La etiqueta comunica «Enviando», «En cola» o «Generando» sin inventar porcentajes. El archivo cargado se revela brevemente y conserva sus proporciones. Si se prefiere movimiento reducido, se mantienen la trama y el estado sin animación.
- **Navegación e historial:** «Chat» abre el hilo sin generar; «Abrir en el chat» funciona tanto en la portada como en el panel lateral. La vista del archivo conserva la escala del chat y permite regresar al hilo actual. Las miniaturas son recortadas solo en la lista; se mantiene el acceso al archivo guardado aunque no haya vista previa. `Escape` cierra el panel y devuelve el foco.
- **Recursos:** las cuatro portadas públicas reutilizan las fotos de la galería, ahora en WebP; no se reemplazan el contenido ni sus proporciones. Las capturas de prueba con fotos de ejemplo o vídeo sintético no representan resultados de una generación facturada.

Referencias técnicas: `app/chat/chat.css`, `app/components/RefineFrame.tsx` y `.ai/review.md`.
