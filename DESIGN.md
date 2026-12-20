# Diseño de PRISMA

## Identidad existente

La portada y el chat comparten el fondo grafito, las superficies oscuras, los textos claros, el triángulo de PRISMA y el lima para acciones, foco y archivos guardados. Archivo se reserva para marca y titulares; Inter, para controles y lectura. Los colores y familias compartidos viven en `app/globals.css`.

## Chat de creación

- **Conversación:** cabecera discreta, burbuja de la idea a la derecha y archivo o estado a la izquierda, en una columna centrada. El hilo se desplaza por separado; el compositor queda debajo en una sola superficie, con opciones secundarias plegables. El medio conserva sus proporciones sin quedar bajo la caja de texto.
- **Marco de espera:** la trama de puntos y la neblina adaptan el `RefineFrame` de referencia a los tonos de PRISMA. La etiqueta comunica «Enviando», «En cola» o «Generando» sin inventar porcentajes. El archivo cargado se revela brevemente y conserva sus proporciones. Si se prefiere movimiento reducido, se mantienen la trama y el estado sin animación.
- **Navegación e historial:** «Chat» abre el hilo sin generar; «Abrir en el chat» funciona tanto en la portada como en el panel lateral. La vista del archivo conserva la escala del chat y permite regresar al hilo actual. Las miniaturas son recortadas solo en la lista; se mantiene el acceso al archivo guardado aunque no haya vista previa. `Escape` cierra el panel y devuelve el foco.
- **Recursos:** el chat no añade fotografías, vídeos ni fuentes de producción. Las capturas de prueba usan un JPG de ejemplo de la galería y un MP4 sintético local; no representan resultados de una generación facturada.

Referencias técnicas: `app/chat/chat.css`, `app/components/RefineFrame.tsx` y `.ai/review.md`.
