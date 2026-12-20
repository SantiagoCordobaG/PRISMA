# Diseño de PRISMA

## Identidad existente

La portada y el chat comparten el fondo grafito, las superficies oscuras, los textos claros, el triángulo de PRISMA y el lima para acciones, foco y archivos guardados. Archivo se reserva para marca y titulares; Inter, para controles y lectura. Los colores y familias compartidos viven en `app/globals.css`.

## Chat de creación

- **Conversación:** la idea va a la derecha; su estado o resultado, a la izquierda. El formulario se mantiene al pie. La portada sigue siendo el punto de entrada; abrir un trabajo anterior no envía una solicitud.
- **Marco de espera:** la trama de puntos y la neblina adaptan el `RefineFrame` de referencia a los tonos de PRISMA. La etiqueta comunica «Enviando», «En cola» o «Generando» sin inventar porcentajes. El archivo cargado se revela brevemente y conserva sus proporciones. Si se prefiere movimiento reducido, se mantienen la trama y el estado sin animación.
- **Historial:** panel desplegable a la izquierda, con miniaturas recortadas solo para la lista. El resultado completo se abre al seleccionar una fila; si el navegador no puede mostrar la portada, se mantiene el acceso al archivo guardado. `Escape` cierra y devuelve el foco.
- **Recursos:** el chat no añade fotografías, vídeos ni fuentes de producción. Las capturas de prueba usan un JPG de ejemplo de la galería y un MP4 sintético local; no representan resultados de una generación facturada.

Referencias técnicas: `app/chat/chat.css`, `app/components/RefineFrame.tsx` y `.ai/review.md`.
