# PRISMA

Interfaz en español para generar vídeos e imágenes a través de Higgsfield. La página y la galería son públicas. Para generar se necesita la contraseña privada de PRISMA; no es la contraseña de la cuenta de Higgsfield.

| Modo | Modelo asignado en el servidor | Entradas |
| --- | --- | --- |
| Vídeo | Wan 3.0 | Texto, 5 o 10 segundos y, opcionalmente, una imagen inicial JPEG, PNG o WebP de hasta 3 MiB |
| Imagen | SOUL V2 | Texto |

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

Con credenciales reales, pulsar **Generar** envía el texto y, si corresponde, el fotograma al proveedor. Puede consumir saldo. El navegador consulta el estado a través de PRISMA. Los resultados son enlaces temporales del proveedor, no una biblioteca permanente: guardar los archivos que se quieran conservar. Cerrar la pestaña no cancela una solicitud ya aceptada.

## Verificación

- `npm test`: pruebas de servidor con respuestas simuladas, sin consumir créditos.
- `npm run build`: compilar el proyecto.
- `npm run start -- --hostname 127.0.0.1 --port 3000`: servir la compilación local en modo producción.

## Preparación para Vercel

Importar la raíz de PRISMA como proyecto Next.js, sin exportación estática. Configurar las variables en **Settings → Environment Variables** para el entorno correspondiente antes de desplegar. Usar credenciales separadas en Preview o dejar la generación deshabilitada. Tras modificar los valores, crear un nuevo despliegue.

La contraseña compartida es una solución temporal. Antes de abrir el acceso a clientes, configurar protección contra intentos repetidos y límites de gasto, y migrar a cuentas individuales con autorización por usuario. No hay Supabase ni cuotas individuales en esta primera versión.

Referencias: [Wan 3.0](https://docs.higgsfield.ai/docs/models/wan-3), [SOUL V2](https://docs.higgsfield.ai/docs/models/soul-2/generate), [ciclo de solicitudes](https://docs.higgsfield.ai/docs/concepts/requests), [variables en Vercel](https://vercel.com/docs/environment-variables).
# PRISMA
