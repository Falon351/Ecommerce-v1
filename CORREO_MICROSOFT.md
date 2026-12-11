# Recuperación automática usando Hotmail

Cada cliente solicita un código desde «Olvidé mi contraseña». El servidor lo envía al correo registrado de esa persona. El código vence a los 15 minutos, se guarda como hash y solo se puede usar una vez. Al cambiar la contraseña se invalidan las sesiones anteriores. El remitente puede ser la cuenta Hotmail del negocio; el dueño no recibe los códigos de los clientes.

La conexión usa OAuth2 para cuentas Microsoft personales. No se guarda la contraseña del buzón y no se solicitan permisos para leer mensajes. Se solicita `https://outlook.office.com/SMTP.Send` y `offline_access`, para enviar y renovar la autorización. Se conserva SMTP con contraseña como opción para otros proveedores mediante `SMTP_AUTH=password`.

## 1. Registrar una aplicación de Microsoft

Se necesita acceso al registro de aplicaciones de Microsoft Entra. Si el portal solicita crear una cuenta/tenant, impide registrar aplicaciones o muestra un requisito de suscripción, revisar ese requisito antes de contratar servicios. El código de esta tienda no crea recursos pagos ni cuenta con un registro de aplicación compartido.

En el portal de Microsoft Entra, abrir **App registrations / Registros de aplicaciones → New registration / Nuevo registro**:

- Nombre: `Pañales Ayacucho - Correo`.
- Tipos de cuenta: permitir **cuentas personales de Microsoft**. El flujo de esta integración utiliza la autoridad `consumers` para Hotmail/Outlook personal.
- Para el flujo de dispositivo no hace falta una URL de redirección ni crear un secreto de cliente.
- En **Authentication / Autenticación**, habilitar **Allow public client flows / Permitir flujos de cliente público**.
- Usar el permiso **delegado** `SMTP.Send`; no permisos de aplicación `SMTP.SendAsApp`. La solicitud de consentimiento también pide `offline_access`.
- Copiar el **Application (client) ID / Id. de aplicación (cliente)**. Es un identificador público, no una contraseña.

## 2. Conectar el buzón desde el VPS

Actualizar el código. Crear la carpeta privada como root:

```bash
install -d -o panales -g panales -m 700 /var/lib/panales/private
```

Ejecutar como `panales`, reemplazando los dos valores de ejemplo por el identificador y correo elegidos:

```bash
cd /opt/panales/tienda
runuser -u panales -- node scripts/connect-microsoft-mail.js ID_DE_APLICACION CORREO_HOTMAIL /var/lib/panales/private/microsoft-mail.oauth.json
```

El script muestra un código temporal para abrir `https://microsoft.com/devicelogin` en el navegador. Iniciar sesión con el buzón elegido y aceptar el permiso para enviar. Dejar la terminal abierta durante la autorización. Las credenciales Microsoft se escriben únicamente en la página de Microsoft; no en este chat ni en el repositorio.

Antes de guardar la configuración, se verifica el acceso SMTP de ese buzón mediante TLS. Esta verificación **no envía correos**. El script escribe la autorización privada con permisos `600`, actualiza las variables de correo en `.env` y conserva la conexión a PostgreSQL, imágenes y secretos de sesión.

Ejecutar `npm run check:production` como `panales` y reiniciar el servicio de la tienda si ya está instalado. La renovación de tokens ocurre automáticamente al enviar, y se guarda el nuevo token de renovación cuando Microsoft lo rota. Esta configuración está pensada para una sola instancia de Node en este VPS.

Si el usuario revoca la autorización o Microsoft solicita iniciar sesión nuevamente, repetir la conexión. Nunca copiar el archivo `.oauth.json` en `public`, la carpeta de imágenes, Git o mensajes. La cuenta Hotmail tiene sus propios límites y filtros de correo; autorizar SMTP no garantiza recepción en la bandeja principal.

## 3. Verificación real pendiente

Las pruebas automatizadas simulan Microsoft y el envío; no sustituyen la conexión de la cuenta real. Después de configurar HTTPS, solicitar recuperación desde una cuenta de prueba propia y verificar llegada del código, vencimiento, cambio de contraseña e imposibilidad de reutilizar el código. Cada cliente usa su correo registrado, independientemente del remitente.

Incluir `/var/lib/panales/private` en las copias privadas del servidor, junto con la base, `.env` y las fotos. Si systemd usa `ProtectSystem=strict`, habilitar escritura en esta carpeta para poder renovar la autorización. En contenedores se necesita un volumen privado persistente separado de las fotos.

## Documentación de referencia

- [SMTP OAuth para Outlook.com](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth)
- [Flujo de autorización por dispositivo](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code)
- [OAuth2 con Nodemailer](https://nodemailer.com/smtp/oauth2)
