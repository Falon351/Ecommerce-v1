# Pañales Ayacucho — versión preparada para producción

Esta carpeta reemplaza la maqueta basada en `localStorage` por una aplicación con servidor y base de datos real.

## Qué cambió

- Node.js + Express sirve la web y la API.
- PostgreSQL guarda usuarios, mayoristas, productos, categorías, solicitudes y configuración.
- Las contraseñas se guardan con `bcrypt`, nunca en texto plano.
- Las sesiones se guardan del lado del servidor con cookie `httpOnly`.
- El rol de dueño/mayorista se valida en el backend, no solo ocultando botones.
- El servidor vuelve a validar stock, precios y mínimos mayoristas antes de crear una solicitud.
- Las fotos se guardan en el servidor, en una carpeta persistente fuera del código. Cloudinary queda como alternativa opcional.
- SMTP envía códigos reales de recuperación de contraseña.
- El carrito sigue en `localStorage` porque es información temporal y no sensible.
- La compra sigue terminando por WhatsApp: la web registra la solicitud, calcula el total en el servidor y abre el chat del negocio.

## Estructura

```text
Ecommerce-v1-produccion/
├─ public/
│  ├─ index.html
│  ├─ styles.css
│  ├─ app.js
│  └─ img/
├─ db/
│  └─ schema.sql
├─ lib/
│  ├─ db.js
│  ├─ cloudinary.js
│  └─ email.js
├─ scripts/
│  ├─ migrate.js
│  └─ seed.js
├─ server.js
├─ package.json
├─ .env.example
├─ render.yaml
├─ Dockerfile
└─ docker-compose.yml
```

## Requisitos

- Node.js 24.x (la misma versión principal en local, Render y Docker).
- Una base PostgreSQL.
- Almacenamiento persistente y escribible para fotos (o Cloudinary opcional).
- Un proveedor SMTP para recuperación de contraseña.

## Ejecutar localmente

1. Copiá `.env.example` como `.env`.
2. Completá `DATABASE_URL`, `SESSION_SECRET`, `RECOVERY_PEPPER`, datos del dueño y servicios externos.
3. Instalá dependencias:

```bash
npm install
```

En PowerShell, si vuelve a aparecer el bloqueo de `npm.ps1`, usá:

```powershell
npm.cmd install
```

4. Creá las tablas:

```bash
npm run db:migrate
```

5. Creá el dueño sin productos de ejemplo (contraseña inicial de al menos 12 caracteres):

```bash
npm run db:init
```

6. Iniciá la aplicación:

```bash
npm start
```

7. Abrí `http://localhost:3000`.

## Generar secretos

Podés generar un secreto fuerte desde Node:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Usá uno distinto para `SESSION_SECRET` y `RECOVERY_PEPPER`.

## Variables importantes

### Base de datos

```env
DATABASE_URL=postgresql://...
DATABASE_SSL=true
```

Para Render Postgres usando la conexión interna, `DATABASE_SSL=false` funciona con la configuración incluida en `render.yaml`.

Con `DATABASE_SSL=true` se verifica el certificado del servidor. Si el proveedor usa una autoridad privada, configurá su certificado PEM en `DATABASE_SSL_CA` (admite saltos de línea reales o `\n`). Esta configuración tiene prioridad sobre los parámetros SSL dentro de `DATABASE_URL`, para impedir que el driver desactive la verificación del certificado.

### Dueño inicial

```env
ADMIN_NAME=Dueño Pañales Ayacucho
ADMIN_EMAIL=tu-correo@dominio.com
ADMIN_DNI=
ADMIN_PASSWORD=una-clave-fuerte
```

`ADMIN_PASSWORD` se usa al ejecutar `npm run db:init` únicamente si todavía no existe un dueño. No modifica contraseñas, permisos ni cuentas existentes, y no se envía al navegador. El DNI del dueño es opcional. `db:seed` carga datos de demostración solo en desarrollo y está bloqueado en producción; reutiliza la misma inicialización segura y conserva productos ya cargados.

### WhatsApp

```env
STORE_WHATSAPP=5493624662654
```

Después también se puede modificar desde Panel del dueño > Resumen. El flotante, el pie de página y los pedidos usan esa misma configuración. La migración del 11/11/2026 aplica el número solicitado una única vez y conserva cambios posteriores del dueño.

### Solicitudes y pedidos pagados

Las cuentas particulares se crean sin DNI y acceden con correo y contraseña. El DNI continúa siendo parte del acceso mayorista. Cada pedido requiere un nombre de entre 2 y 100 caracteres; si hay sesión iniciada, se propone el nombre de la cuenta y se puede editar. Se guarda en la solicitud y aparece junto al código de pedido en WhatsApp. El buscador de **Solicitudes** consulta por nombre o código en la base de datos y se puede combinar con el filtro de estado.

En **Panel del dueño → Solicitudes**, el botón **Marcar como pagado** registra el cobro manualmente y el filtro **Pagados** permite consultar esos pedidos. También se puede cambiar el estado desde el selector si hubo un error. Los pedidos pagados se conservan al limpiar confirmados/cancelados. El detalle separa datos del cliente, cantidades, precios unitarios, subtotales y total.

Al actualizar una instalación existente, `npm run db:migrate` aplica también las migraciones de `db/migrations/`, incluida la ampliación de estados para aceptar `Pagado`, sin cambiar los pedidos existentes.

### Fotos de productos

La configuración elegida usa el disco del VPS, sin cuenta ni pago de Cloudinary. Ver [instalación y copias en DonWeb](HOSTING_DONWEB.md).

```env
IMAGE_STORAGE=local
UPLOAD_DIR=/var/lib/panales/products
```

En desarrollo se puede dejar `UPLOAD_DIR` vacío; se usa `uploads/products`, excluido de Git. En producción la ruta debe estar fuera del proyecto y persistir entre despliegues. El respaldo de PostgreSQL debe acompañarse de una copia de esta carpeta.

Para usar Cloudinary como alternativa, elegir `IMAGE_STORAGE=cloudinary` y completar:

```env
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
CLOUDINARY_FOLDER=panales-ayacucho
```

Las claves privadas quedan únicamente en el servidor.

En **Cargar producto** y **Cambiar foto**, elegí una foto fija JPG, PNG o WebP de hasta 5 MB y 25 megapíxeles. El navegador conserva las fotos con transparencia. Para paquetes rectangulares sobre fondo liso quita el fondo desde los bordes. En otras fotos opacas usa IA local. Revisá los bordes sobre el cuadriculado y elegí **Usar foto** o **Cancelar**. Si hay dos recortes disponibles podés alternarlos. El servidor valida la transparencia, centra el producto en 800 × 800 y lo comprime a WebP. Las fotos existentes se conservan hasta que las reemplaces.

La IA se descarga a demanda desde la propia tienda y corre en un Web Worker. Requiere un navegador moderno con WebAssembly SIMD. El catálogo no carga el modelo. El primer recorte con IA descarga unos 8 MB comprimidos, con caché por versión. No se envían fotos a terceros. Para probar con datos simulados, usá `npm run build` y `node scripts/check-cutout.cjs` con Playwright y Chromium disponibles.

Se usa [U²-Net de Qin et al.](https://github.com/xuebinqin/U-2-Net) en su variante pequeña [u2netp.onnx distribuida por rembg](https://github.com/danielgatis/rembg/releases/tag/v0.0.0), sin modificar, y [ONNX Runtime Web](https://github.com/microsoft/onnxruntime). Las licencias y avisos se incluyen en `public/cutout/`. La compilación verifica el SHA-256 del modelo antes de publicarlo.

### Recuperación de contraseña

Para el Hotmail del negocio se implementó OAuth2: [conectar Microsoft y verificar recuperación](CORREO_MICROSOFT.md). Los códigos se envían al correo registrado de cada cliente; no al dueño. La conexión de la cuenta real aún requiere registro de aplicación y consentimiento en Microsoft. El ejemplo siguiente corresponde a proveedores SMTP con contraseña (`SMTP_AUTH=password`).

```env
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_FROM=Pañales Ayacucho <no-reply@tudominio.com>
```

Podés usar cualquier proveedor que entregue credenciales SMTP.

## Despliegue elegido: DonWeb

Se utiliza Ubuntu con PostgreSQL y fotos locales. Seguir [HOSTING_DONWEB.md](HOSTING_DONWEB.md). Se inicia una tienda vacía sin migrar Supabase.

## Alternativa: Render

El Blueprint selecciona `IMAGE_STORAGE=cloudinary` porque el disco estándar del servicio web es efímero. El proyecto incluye `render.yaml`, que puede crear:

- el Web Service Node;
- la base PostgreSQL;
- `DATABASE_URL` automáticamente;
- secretos de sesión generados automáticamente;
- migraciones al iniciar;
- el seed inicial en el primer despliegue.

### Flujo

1. Subí esta carpeta a un repositorio de GitHub.
2. En Render elegí **New Blueprint** y conectá el repositorio.
3. Render detectará `render.yaml`.
4. Completá las variables que aparecen como `sync: false`.
5. Aplicá el Blueprint.
6. Cuando finalice, tendrás una dirección `https://...onrender.com`.
7. Probá login, alta de producto con imagen, mayorista y solicitud por WhatsApp.
8. Para uso comercial real, pasá el Web Service y la base de datos a planes persistentes adecuados al tráfico del negocio.

## Dominio propio

Cuando tengas por ejemplo `panalesayacucho.com.ar`:

1. Abrí tu Web Service en Render.
2. Entrá a **Settings > Custom Domains**.
3. Agregá el dominio.
4. Render te mostrará qué registros DNS cargar donde compraste el dominio.
5. Esperá la propagación y verificá el dominio.
6. Render gestiona HTTPS/TLS del dominio.

## Antes de abrir al público

- Cambiar la contraseña del dueño por una contraseña única y fuerte.
- Configurar la carpeta persistente de imágenes y sus copias (o Cloudinary si se eligió ese proveedor).
- Configurar SMTP y probar recuperación de contraseña.
- Configurar el WhatsApp real.
- Probar la tienda desde celular y computadora.
- Crear una cuenta mayorista de prueba y verificar sus precios/mínimos.
- Cargar productos reales y stock.
- Probar el pedido por WhatsApp.
- Probar respaldo JSON desde el panel.
- Configurar dominio y HTTPS.
- Añadir textos legales/política de privacidad según los datos personales que recopile el negocio.
- Usar backups administrados de PostgreSQL además del JSON exportable.

## Seguridad implementada

- `helmet` y Content Security Policy.
- Rate limiting en login, recuperación y pedidos.
- Contraseñas bcrypt.
- Cookies `httpOnly`, `sameSite=lax` y `secure` en producción.
- Sesiones persistidas en PostgreSQL.
- Validación del rol superadmin en el servidor.
- Validación del origen para operaciones de escritura.
- Límites y validación de tipo/tamaño en imágenes.
- Precios y stock recalculados en el backend.
- Claves privadas solo mediante variables de entorno.

## Nota sobre pagos

La web no procesa tarjetas ni transferencias. El cliente arma el carrito y continúa por WhatsApp. Si más adelante querés cobrar dentro de la página, la integración debe hacerse desde el backend con Mercado Pago u otra pasarela y con webhooks para confirmar el pago.

## Ajustes recientes

- Gestión de categorías visible desde **Panel del dueño → Categorías**: crear, renombrar y eliminar categorías sin tocar código.
- En **Panel del dueño → Productos**, el selector de categoría incluye un acceso **+ Nueva categoría** que lleva directamente al alta del nuevo rubro.
- Hero compacto: 400 px de altura mínima en escritorio, tipografía más pequeña y foto debajo del texto en celular.

## Verificación de correcciones

La [revisión del 10/12/2026](REVISION_CODIGO_2026-12-10.md) documenta las correcciones de concurrencia, validaciones, sesiones y conexiones, con sus pruebas y límites.

- `npm test`: genera el build y verifica pedidos, precios, sesiones, recuperación, imágenes de Cloudinary, generación de correo y entrega HTTP de producción con base simulada.
- `node scripts/check-ui.cjs`: requiere Playwright disponible (`npm install --no-save playwright` y `npx playwright install chromium`, o `BROWSER_EXECUTABLE` apuntando a Chrome). Prueba siete formularios con respuestas simuladas, cinco anchos de pantalla y carritos dañados; guarda capturas en `artifacts/`.
- Las pruebas no crean usuarios ni pedidos en la base real. Correo SMTP, subida a Cloudinary y envío efectivo de WhatsApp requieren una comprobación con los servicios configurados.
- En Docker Compose local se usa `NODE_ENV=development` para permitir cookies de sesión en HTTP. El despliegue de producción conserva cookies seguras para HTTPS.

## Pruebas mediante un túnel local

Cloudflared puede apuntar a `http://localhost:3000` mientras el visitante entra por una URL HTTPS. En desarrollo, Express reconoce las cabeceras del proxy únicamente cuando la conexión proviene de loopback (127.0.0.1 / ::1). Esto permite validar el origen HTTPS sin aceptar orígenes externos ni confiar en proxies remotos. La cookie usa `Secure` automáticamente en el túnel y permite HTTP en localhost.

Después de actualizar el servidor, reiniciá `npm start` (o usá `npm run dev`). La terminal del túnel puede permanecer abierta y conservar el mismo enlace. El modo producción continúa confiando en un salto de proxy, como en la configuración de Render.

## Build y rendimiento en producción

La revisión del 11 de noviembre agrega archivos HTML/CSS/JS precomprimidos en Brotli y gzip, reutilización de tarjetas al cargar más productos, renderizado del carrito al abrirlo y contacto independiente solo cuando falla el catálogo. El build debe desplegarse completo, incluidas las variantes `.br`/`.gz`. Docker usa una etapa de construcción separada. Ver [medidas, validación y límites](REVISION_RENDIMIENTO_2026-11-11.md).

Ejecutá `npm ci --include=dev` y `npm run build` antes de iniciar con `NODE_ENV=production`. Render y Docker ya incluyen estos pasos. El build crea `dist/` con imágenes WebP, JavaScript/CSS minificados y nombres que cambian cuando cambia el contenido. Conservá las dependencias de desarrollo durante el build; después podés ejecutar `npm prune --omit=dev`.

En desarrollo se sirve `public/` directamente para que los cambios sean inmediatos. En producción se sirve el build y es necesario volver a generarlo después de editar los archivos. No se modifica ninguna imagen original ni se requiere cambiar las rutas de imágenes guardadas en PostgreSQL.

Los archivos versionados tienen caché de un año; el HTML se revalida y la API usa `no-store`. La portada y los archivos estáticos no consultan sesiones ni PostgreSQL. El catálogo mantiene precios y stock actualizados, agrupa la lectura de configuración y dibuja 24 productos por tanda. El panel carga únicamente la sección abierta y muestra sus listas de productos, mayoristas y solicitudes de a 30 elementos. Los filtros buscan en la lista completa descargada.

`npm run db:migrate` agrega índices para catálogo, categorías, pedidos y vencimiento de códigos. Registra las migraciones aplicadas en `schema_migrations`, utiliza una transacción y bloquea ejecuciones simultáneas. Render ejecuta `npm run deploy:prepare` antes de publicar; Docker lo ejecuta al iniciar. Este comando valida la configuración, migra la base e inicializa al dueño sin datos de demostración. Ver [pasos y pendientes para publicar](HOSTING_RENDER.md).

Para verificar la interfaz del build, ejecutá `CHECK_PRODUCTION=true node scripts/check-ui.cjs` (en PowerShell: `$env:CHECK_PRODUCTION='true'; node scripts/check-ui.cjs`). La prueba usa 500 productos simulados, comprueba búsqueda y carga por tandas, siete formularios y cinco anchos de pantalla. Ver [RENDIMIENTO.md](RENDIMIENTO.md) para resultados y límites de la comprobación.
