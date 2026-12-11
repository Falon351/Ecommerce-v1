# Revisión de rendimiento — 11 de noviembre de 2026

Se revisaron servidor Express, acceso a PostgreSQL y esquema, autenticación y pedidos, gestión del dueño, frontend, HTML/CSS, utilidades de imágenes y correo, build, scripts de inicialización y archivos de despliegue. Se optimizaron los puntos con trabajo evitable sin modificar el diseño, las imágenes ni los textos de la tienda. No se modificaron datos remotos ni se desplegó en un hosting.

## Cambios aplicados

- **Compresión durante el build:** HTML, CSS y JavaScript se generan también como Brotli y gzip. El servidor transmite esos archivos directamente, evitando comprimirlos de nuevo por cada visita. Respeta los formatos aceptados por el navegador, sus prioridades, ETag/304, HEAD y el tipo de contenido original. Las respuestas API siguen usando compresión dinámica y `no-store`.
- **Recursos idénticos:** las dos rutas del logo apuntan al mismo archivo WebP versionado. Se conserva la compatibilidad con rutas antiguas de productos.
- **Catálogo:** “Ver más” añade únicamente las 24 tarjetas siguientes; conserva los elementos e imágenes ya dibujados. El texto usado para buscar se normaliza una vez por descarga del catálogo, en lugar de hacerlo en cada búsqueda.
- **Carrito:** el contador y los importes se actualizan de inmediato, pero sus filas e imágenes se crean cuando se abre. Los cambios efectuados con el carrito cerrado se aplican al abrirlo; las modificaciones dentro del carrito siguen siendo inmediatas.
- **Contacto:** con el catálogo sano, la carga inicial pasa de dos solicitudes API a una y de cuatro lecturas de contenido a tres. El contacto independiente se consulta únicamente si falla el catálogo; el flotante conserva el respaldo durante una caída de la base de datos. Las consultas de sesión de usuarios autenticados son adicionales.
- **Pedidos:** se reutiliza el formateador de moneda del servidor y el INSERT devuelve solamente el ID necesario, evitando traer nuevamente los datos y la lista de artículos recién guardados. Stock, precios y mínimos se siguen validando al crear el pedido.
- **Docker:** se separó la construcción de la imagen de ejecución. La imagen final copia las dependencias de producción y los archivos necesarios, sin arrastrar las capas de instalación de herramientas de build ni su caché npm. No se pudo medir ni ejecutar la imagen Docker en este equipo porque Docker no está instalado.

## Medidas reproducibles

Los valores son bytes de contenido transferido, sin cabeceras HTTP. Antes se midió el build previo comprimido con gzip (configuración anterior). Después se midieron los archivos Brotli del build nuevo. Son medidas locales, no tiempos de respuesta de un hosting.

| Recurso | Antes, gzip | Ahora, Brotli |
| --- | ---: | ---: |
| HTML | 7.212 | 6.101 |
| JavaScript | 11.316 | 10.278 |
| CSS | 11.210 | 9.846 |
| **Total texto inicial** | **29.738** | **26.225** |

La reducción de texto es **11,8 %** para navegadores que acepten Brotli. Para otros clientes se conserva gzip o la versión sin compresión. El banner WebP pesa 54.158 bytes y el logo 7.642; sumados a esos tres archivos dan **88.025 bytes**. Este total no incluye el catálogo JSON, imágenes de productos, cabeceras ni transferencias de servicios externos. La calidad y dimensiones de las imágenes no se alteraron en esta revisión.

## Comprobaciones

- `npm test`: **18 pruebas aprobadas**, con base de datos y servicios externos simulados. Incluyen compresión/negociación HTTP, caché, sesiones, permisos, precios, pedidos, recuperación, transparencia de productos y contacto con fallo de base.
- `CHECK_PRODUCTION=true node scripts/check-ui.cjs`: formularios, cuenta particular/mayorista/dueño, cinco anchos de pantalla (320–1440 px), catálogo de 500 productos, búsqueda, paginación visual, carrito y panel. También comprueba que “Ver más” conserva los nodos existentes, que el carrito cerrado no crea imágenes y que el contacto de respaldo funciona sin catálogo.
- Comparación de las capturas anteriores/posteriores: escritorio 1440 px idéntico píxel a píxel; móvil 390 px presentó únicamente 56 píxeles de borde con una diferencia máxima de 1/255 por canal. HTML y CSS de la página no se modificaron.
- `npm audit --omit=dev`: **0 vulnerabilidades conocidas** informadas por el registro al realizar esta revisión. No se cambiaron versiones de dependencias.
- Las medidas y capturas están en `artifacts/performance-before.json`, `artifacts/performance-after.json`, `artifacts/before-optimization-*.png` y `artifacts/home-*.png`.

## Preparación para hosting y límites

Generar con `npm ci --include=dev` y `npm run build`; después se puede ejecutar `npm prune --omit=dev`. Arrancar con `NODE_ENV=production`. Mantener juntos el HTML, el manifest y los archivos de `dist/`, incluidas las variantes `.br` y `.gz`. Render y Docker ya usan el build; en otro host debe incorporarse a su proceso de despliegue. El modo local `development` sirve los archivos originales para permitir ediciones inmediatas.

La conexión real con Supabase seguía fallando (`tenant/user ... not found`). Por ello no se midieron consultas reales, concurrencia real ni tiempos del proveedor, ni se aplicaron migraciones remotas. La optimización de código no resuelve esa configuración. El cambio pendiente del WhatsApp guardado en la base deberá completarse cuando vuelva a estar accesible.

Se conservaron las lecturas actuales de stock/precios, sin introducir caché de catálogo que pudiera mostrar datos desactualizados. La API todavía devuelve el catálogo completo y el panel limita la consulta de solicitudes a 500 registros; la paginación existente reduce el DOM. Para catálogos de muchos miles de productos, el siguiente paso debería ser paginación y búsqueda en el servidor, con sus pruebas de integración. El respaldo JSON también reúne los datos completos en memoria y puede requerir exportación por lotes si el historial crece mucho. No se prometen tiempos ni capacidad de usuarios sin medir el hosting y la base definitivos.
