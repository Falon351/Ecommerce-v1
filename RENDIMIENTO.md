# Revisión de rendimiento — 28 de octubre de 2026

Informe histórico. Para los cambios y medidas actuales, ver [revisión del 11 de noviembre de 2026](REVISION_RENDIMIENTO_2026-11-11.md).

Se revisaron servidor, frontend, estilos, HTML, esquema SQL, utilidades de correo/imágenes y configuración de despliegue. Las mejoras están en el código local y en el build de producción; no se desplegó ni se modificó la base de datos real.

## Tamaño de los recursos

Medidas en bytes, sin redondeo. La columna de transferencia usa gzip para archivos de texto y WebP para imágenes; no representa un tiempo medido en el hosting.

| Recurso | Fuente | Build | Transferencia comprimida |
| --- | ---: | ---: | ---: |
| Logo | 1.060.268 | 9.872 | 9.872 |
| Foto del hero | 71.829 | 41.598 | 41.598 |
| JavaScript | 44.283 | 31.767 | 9.544 |
| CSS | 51.576 | 45.964 | 9.755 |

Las imágenes originales se conservan. La optimización de imágenes y la minificación ocurren durante el build, no mientras el servidor atiende visitas. Las imágenes de productos subidas a Cloudinary se solicitan en una variante de hasta 640 × 640, con calidad/formato automático y la versión original de la URL.

## Trabajo evitado

- Los archivos estáticos y la portada se atienden antes del middleware de sesiones: no leen ni actualizan sesiones en PostgreSQL.
- Los recursos tienen nombres con hash y caché inmutable; el HTML se revalida para descubrir las nuevas versiones. La API conserva `no-store` y no comparte precios personalizados entre usuarios.
- `/api/store` pasa de cinco a tres consultas de contenido. La validación de la cuenta y el mantenimiento de la sesión son adicionales cuando hay una sesión iniciada.
- El resumen del panel pasa de seis consultas de estadísticas a una; productos, stock y stock bajo se calculan en una misma lectura.
- Abrir el resumen solicita dos endpoints del panel, en lugar de seis. Las otras listas se descargan al abrir sus secciones.
- El catálogo renderiza 24 productos inicialmente y el panel 30 filas de sus listas grandes. La búsqueda no queda limitada a las tarjetas visibles.
- Se reutiliza el formateador de moneda y se indexan los productos del carrito por ID; se evita reconstruir todas las tarjetas por cada pulsación rápida de búsqueda.
- Los formularios bloquean envíos simultáneos y las previsualizaciones de imagen liberan sus URLs temporales.
- Se agregaron índices para la próxima migración. Los índices no se aplicaron a la base remota durante esta revisión.

## Validación

- Build de producción generado con esbuild y Sharp; capturas revisadas en escritorio y celular.
- Pruebas HTTP de gzip, cache-control, ETag/304, WebP, rutas antiguas de imágenes, 404 y API sin caché. Se comprueba que servir archivos no llama a sesiones ni a la base.
- Pruebas funcionales de pedidos, precios minoristas/mayoristas, cuentas desactivadas, códigos de recuperación, generación local del correo y URLs de Cloudinary.
- Chrome con 500 productos simulados: búsqueda de productos fuera de la primera tanda, carga de más tarjetas, carrito, siete formularios y anchos de 320, 390, 768, 1024 y 1440 px.
- Tres consultas SELECT validadas mediante EXPLAIN en PostgreSQL, sin escribir datos ni ejecutar migraciones.
- Nodemailer actualizado a 10.2.1; la instalación informó cero vulnerabilidades conocidas. No se enviaron correos de prueba reales.

## Despliegue y límites

Render y Docker construyen los recursos antes del arranque. En otro hosting ejecutar `npm ci --include=dev`, `npm run build`, `npm run db:migrate` y arrancar con `NODE_ENV=production`. No ejecutar el seed nuevamente si la base ya está configurada.

No se hizo una prueba de carga contra el hosting ni se midieron sus tiempos reales. La CPU disponible, la distancia entre aplicación y base, la concurrencia y un eventual arranque después de suspensión afectan la respuesta. Las pruebas de interfaz usan una API simulada; SMTP y las transformaciones remotas de Cloudinary siguen requiriendo una prueba real del servicio.

El catálogo todavía descarga la lista completa de productos; la carga por tandas limita el DOM, no el volumen de la API. Para catálogos de muchos miles de productos convendría paginar también la API y buscar en PostgreSQL. El límite existente de 500 solicitudes del panel se conserva. Estas decisiones evitan cambiar el alcance funcional del catálogo y el historial durante esta optimización.
