# Publicar Pañales Ayacucho en Render

> Alternativa histórica. El 11/12/2026 se eligió DonWeb, una base vacía y fotos locales. Seguir [HOSTING_DONWEB.md](HOSTING_DONWEB.md) para el despliegue actual. No trasladar datos de Supabase.

Preparación revisada el 10/12/2026. Las 35 pruebas automatizadas y las pruebas de interfaz pasan con datos simulados. El código está en GitHub; no hay despliegue en Render confirmado. Falta ingresar al hosting, conectar el repositorio y configurar/verificar los servicios y el traslado de datos. Ver [revisión de código](REVISION_CODIGO_2026-12-10.md).

## Configuración elegida

El usuario eligió Render de pago. `render.yaml` define:

- Web Service `0.5c-512mb` (antes Starter): desde US$7/mes.
- PostgreSQL `0.1c-256mb` (antes Basic-256mb): desde US$6/mes.
- 1 GB de almacenamiento: US$0,30/mes según tarifas actuales. Total base estimado US$13,30/mes, sin impuestos ni consumo adicional. No incluye dominio ni eventuales cargos de correo o imágenes.
- Node 24, región Virginia, HTTPS mediante Render y conexión interna a PostgreSQL. La base no permite conexiones públicas (`ipAllowList: []`).

Verificar el importe que muestra Render antes de contratar. Referencias: [precios](https://render.com/pricing), [planes](https://render.com/docs/compute-plans), [Blueprint](https://render.com/docs/blueprint-spec). Supabase no es necesario si se usa PostgreSQL de Render.

## 1. Conservar los datos actuales

El 29/11/2026 se confirmó que el proyecto Supabase estaba pausado. Después de reactivarlo, volvieron a cargar sus cuatro productos y se aplicó la configuración pendiente de WhatsApp. Antes de trasladar datos, verificar nuevamente su disponibilidad y obtener un respaldo completo de PostgreSQL.

El backup JSON del panel de dueño no incluye todas las cuentas, contraseñas y tablas: no reemplaza un respaldo completo para una migración. No borrar el proyecto anterior. Si se decide comenzar con una tienda vacía, confirmar expresamente esa decisión antes de hacerlo.

Restaurar los datos en Render antes del primer despliegue que ejecuta `deploy:prepare`, usando un mecanismo autorizado. Si hiciera falta acceso externo para restaurar, habilitar únicamente la IP necesaria y retirarla al terminar. En una base restaurada, `db:init` conserva el dueño existente. Las imágenes de Cloudinary necesitan conservar el acceso a la cuenta que las aloja.

## 2. Cuenta y repositorio

1. Crear o iniciar sesión en [Render](https://dashboard.render.com/).
2. Usar el repositorio existente [Falon351/Ecommerce-v1](https://github.com/Falon351/Ecommerce-v1), rama `master`. Su raíz contiene **Ecommerce-v1-produccion**: `package.json` y `render.yaml` están en la raíz, sin una carpeta adicional.
3. Incluir `public`, `lib`, `db`, `scripts`, `tests`, configuración y documentación. Excluir `.env`, cualquier `.env.*` salvo `.env.example`, `node_modules`, `dist`, `artifacts`, logs y backups. `.gitignore` ya los excluye; revisar antes de subir.
4. En Render, elegir **New > Blueprint**, conectar ese repositorio y revisar los dos servicios y sus importes.

Las contraseñas de las cuentas y los datos de pago se ingresan en los sitios correspondientes, nunca en el repositorio.

## 3. Variables privadas

El Blueprint solicita:

| Variables | Uso |
| --- | --- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Crear al dueño solo si todavía no existe; contraseña de al menos 12 caracteres. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Subir imágenes de productos. Actualmente faltan en la configuración local. |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Recuperación de contraseñas. Actualmente faltan las credenciales SMTP locales. Usar un remitente autorizado. |

Render genera secretos distintos para `SESSION_SECRET` y `RECOVERY_PEPPER`, conecta `DATABASE_URL` a su PostgreSQL y configura `NODE_ENV=production`. La conexión interna usa `DATABASE_SSL=false`; esto no es una indicación para conexiones públicas de otros proveedores.

El WhatsApp inicial es **+54 9 362 466-2654** (`5493624662654`). El flotante, el pie y los pedidos comparten la configuración guardada. Cambiarla desde **Panel del dueño > Resumen** actualiza los tres. `STORE_WHATSAPP` provee el respaldo si la base no responde; mantenerlo actualizado al cambiar de número.

SMTP usa inicialmente puerto 587 y `SMTP_SECURE=false` (STARTTLS). Si el proveedor indica puerto 465, ajustar ambos valores según sus instrucciones. Las claves privadas permanecen exclusivamente en el servidor.

## 4. Despliegue

El Blueprint ejecuta:

```text
Build:      npm ci --include=dev && npm run build && npm prune --omit=dev
Pre-deploy: npm run deploy:prepare
Start:      npm start
Health:     /api/health
```

`deploy:prepare` verifica variables y build, migra las tablas e inicializa al dueño. Si faltan servicios, falla antes de publicar. La validación de variables no confirma que sus credenciales sean válidas; eso se comprueba con los servicios reales.

Las migraciones se registran y aplican una sola vez, con transacción y bloqueo entre despliegues. La migración de WhatsApp instala el número solicitado; despliegues posteriores conservan cambios del panel. La inicialización no cambia contraseñas, no promueve cuentas existentes y no agrega productos ficticios. Si el correo inicial ya pertenece a otra cuenta, detiene la inicialización.

`dist` se genera en el hosting. Conservar las dependencias de desarrollo durante el build. No ejecutar `db:seed` en la tienda real; está bloqueado en producción.

## 5. Verificación antes de compartir el enlace

Usar la URL exacta asignada por Render, no una URL de ejemplo. Comprobar sobre HTTPS:

- `/api/health` devuelve `{"ok":true}` y el catálogo contiene los productos esperados.
- Inicio de sesión del dueño y de una cuenta particular; solo el dueño ve su panel.
- Subida de PNG/WebP transparente, imagen centrada y proporciones correctas.
- Pedido de prueba con nombre y código, total correcto y destino WhatsApp **5493624662654**. Revisar el mensaje sin enviarlo a terceros automáticamente.
- El flotante abre el mismo número; cambiar la configuración también actualiza los pedidos.
- Solicitud visible en el panel y cambio de estado a pagado.
- Recuperación de contraseña recibe el correo real.
- Después de un reinicio/despliegue, siguen cuentas, productos, pedidos y configuración.

Las pruebas locales usan PostgreSQL simulado: no reemplazan estas comprobaciones. Docker no pudo ejecutarse localmente porque no está instalado. Verificar los backups del plan elegido y documentar la restauración.

## 6. Dominio opcional

La URL de Render permite empezar sin comprar un dominio. Para uno propio, agregarlo en **Settings > Custom Domains** y aplicar los registros DNS indicados por Render. Comprobar HTTPS antes de usar el acceso de clientes.
