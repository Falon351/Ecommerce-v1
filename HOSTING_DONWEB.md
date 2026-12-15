# DonWeb: tienda nueva con PostgreSQL e imágenes locales

Configuración elegida el 11/12/2026: Ubuntu 24.04 mínimo, Node.js 24, PostgreSQL 16 y Nginx en un VPS de 1 GB. Se comienza sin importar datos de Supabase. El código reside en `/opt/panales/tienda` y se ejecuta con el usuario de sistema `panales`.

## Fotos en el servidor

No se necesita una cuenta de Cloudinary. Configurar en `.env`:

```env
IMAGE_STORAGE=local
UPLOAD_DIR=/var/lib/panales/products
```

La ruta de producción debe ser absoluta y estar fuera del repositorio. El usuario `panales` debe tener permiso de escritura. Las imágenes se recortan, centran y comprimen a WebP antes de guardarse; la página conserva el mismo aspecto. Cada archivo tiene un nombre aleatorio nuevo, incluso al reemplazar una foto. Se entrega por `/uploads/products/` con caché de un año, sin consultar PostgreSQL ni procesar nuevamente los píxeles.

Después de actualizar el repositorio, ejecutar como root:

```bash
install -d -o panales -g panales -m 750 /var/lib/panales/products
cd /opt/panales/tienda
runuser -u panales -- node scripts/configure-local-images.js /var/lib/panales/products
```

Este comando verifica escritura y actualiza únicamente las variables de almacenamiento. Conserva la conexión local, secretos de sesión y demás configuración existente. No modifica productos, cuentas ni pedidos. No ejecutar `db:seed` en producción.

Las fotos no se incluyen en Git ni en el build. Una actualización del código no elimina `/var/lib/panales/products`. No montar esa ruta sobre un disco temporal. Con Docker se requiere un volumen persistente con nombre o un bind mount; Compose incluye `panales_images`.

## Pendientes antes de abrir al público

- Completar el registro del dominio `pañalesayacucho.com.ar` (`xn--paalesayacucho-rnb.com.ar`) y apuntar DNS al VPS.
- Configurar Nginx y HTTPS; las cookies de producción requieren HTTPS.
- Crear `/var/lib/panales/private` con propietario `panales` y permisos 700. Instalar `deploy/panales.service` en `/etc/systemd/system/`, ejecutar `systemctl daemon-reload` y `systemctl enable --now panales`. El servicio solo escucha en `127.0.0.1:3000`. Verificar con `curl -fsS http://127.0.0.1:3000/api/health` y `ss -lnt sport = :3000`. Nginx debe reenviar Host y X-Forwarded-Proto y permitir 6 MB para las fotos con los campos del formulario.
- Conectar el Hotmail del negocio mediante OAuth2 para la recuperación de contraseña. Ver [CORREO_MICROSOFT.md](CORREO_MICROSOFT.md). No se instala un servidor de correo en este VPS.
- Ejecutar como `panales`: `npm run deploy:prepare`. Valida también la escritura del almacenamiento. No exige claves Cloudinary cuando `IMAGE_STORAGE=local`.
- Probar en el VPS login, alta/reemplazo de foto, catálogo desde celular y pedido a WhatsApp. Medir memoria mientras se suben fotos; 1 GB requiere controlar los picos de uso.

## Copias de seguridad

Respaldar juntos PostgreSQL (incluye usuarios, pedidos y referencias a fotos) y `/var/lib/panales/products` (contiene las fotos). El JSON del panel no incluye los archivos y no reemplaza estos respaldos. Guardar también `.env` de forma privada para recuperar la configuración; nunca subirlo a Git.

Para que la copia de base y fotos sea coherente, detener brevemente la aplicación mientras se generan ambos respaldos. PostgreSQL debe seguir encendido. Cuando exista el servicio `panales`, este bloque crea una copia manual en el VPS y vuelve a iniciar el servicio aunque falle el respaldo:

```bash
bash <<'BACKUP'
set -euo pipefail
umask 077
systemctl is-active --quiet panales
backup_dir="/var/backups/panales/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$backup_dir"
trap 'systemctl start panales' EXIT
systemctl stop panales
runuser -u postgres -- pg_dump -Fc panales > "$backup_dir/database.dump"
tar -C /var/lib/panales -czf "$backup_dir/products.tar.gz" products
cp /opt/panales/tienda/.env "$backup_dir/config.env"
if [ -d /var/lib/panales/private ]; then
  tar -C /var/lib/panales -czf "$backup_dir/private.tar.gz" private
fi
chmod 600 "$backup_dir"/*
BACKUP
```

Copiar el respaldo a otro equipo o almacenamiento privado fuera del VPS; una copia en el mismo disco no cubre pérdida del servidor. Vigilar espacio y establecer retención según la cantidad de fotos. La tarea automática de respaldo y una restauración de prueba aún deben configurarse/verificarse en el servidor. Al restaurar, conservar los nombres de archivo y devolver la propiedad de la carpeta de fotos al usuario `panales`.

## Verificación del cambio

Las pruebas locales cubren imágenes centradas con transparencia, persistencia al recrear el almacenamiento, reemplazos con URL nueva, borrado limitado a archivos válidos, bloqueo de rutas privadas, entrega HTTP con caché y validación de configuración sin Cloudinary. La base de las pruebas es simulada. La instalación en el VPS y sus copias deben verificarse allí.
