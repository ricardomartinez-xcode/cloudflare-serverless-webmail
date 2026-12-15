# Relnets Mail SSO — aislamiento y activación

## Estado y objetivo
El servicio público es `https://mail.relnets.com`, Worker `webmail-relnets`, D1 `serverless-webmail`.
Cloudflare Access NO protege este dominio y no debe añadirse una aplicación Access para el correo.
El realm existente `pscv` queda intacto: sigue siendo utilizado por PSCV-ROOM y Hermes Desktop.

La plantilla `keycloak/relnets-mail-realm.json` crea el NUEVO realm `relnets-mail` y el cliente confidencial `relnets-mail-web`.
**No importar la plantilla dos veces ni apuntarla al realm pscv.** No crear contraseñas o secrets en GitHub.

## Procedimiento de activación (tras acceso autorizado a administración Keycloak)
1. Respaldar PostgreSQL de Keycloak; comprobar que `pscv` sigue saludable y que los clientes actuales no cambian.
2. En la consola de Keycloak, crear/importar solo `relnets-mail`, preferiblemente utilizando la plantilla.
3. En `relnets-mail > Authentication > Required Actions`, habilitar y marcar `CONFIGURE_TOTP` como acción predeterminada; exigir TOTP o passkeys a administradores. Deshabilitar registro libre y concesión directa de contraseñas.
4. Confirmar que el cliente confidencial `relnets-mail-web` usa Authorization Code, redirect URI EXACTA `https://mail.relnets.com/api/auth/oidc/callback`, PKCE S256 obligatorio, y NO usa Implicit/Direct Grant.
5. Obtener el secreto de ese cliente mediante el panel administrativo seguro e instalarlo únicamente en Cloudflare Worker como `OIDC_CLIENT_SECRET` (secret, nunca variable pública ni repositorio).
6. Dar de alta usuarios en `relnets-mail` con email verificado idéntico a un usuario local activo. **Los roles admin y las membresías siguen gestionándose en D1**; Keycloak no crea administradores automáticamente.
7. Aplicar la migración `0005_keycloak_oidc.sql` a D1 en horario controlado, previa copia de seguridad. Probar el login con usuario de pruebas sin acceso admin.
8. Cambiar `OIDC_ENABLED` a `true` en el Worker y desplegar tras pasar CI. Verificar `/api/auth/config`, inicio, callback, sesión, logout, permisos y expiración.
9. Tras el período de transición y recuperación administrativa, valorar la desactivación de autenticación por contraseña propia; NO retirarla antes de probar SSO.

## Seguridad de la integración
- `state` y cookie HttpOnly, Secure, SameSite=Lax, 5 minutos, de un solo uso.
- PKCE S256 y `nonce` contra reutilización y sustitución.
- Verificación de firma RS256 con JWK del issuer, aud, azp, iss, exp, iat, nonce y email_verified.
- No hay auto-registro: para iniciar sesión se requiere una vinculación previa de issuer y sub con una cuenta activa. Un correo verificado por sí solo no vincula cuentas. El alta opcional sigue TENANT-SIGNUP.md.
- ID de usuario, roles, autorización de buzón, CSRF y sesiones revocables continúan en D1.
- Nunca se usa la cuenta del realm `master` para acceder al correo.
- Evitar recuperación por el mismo buzón bloqueado; preparar credenciales de contingencia y soporte administrativo.

## Acceso administrado por dominio

El Worker publica los dominios configurados en /api/auth/config. El selector califica el nombre con ese dominio y exige coincidencia con users.email. Sin selección se admite el correo completo o el usuario independiente. No se convierten buzones, alias ni permisos en identidades. Los administradores globales conservan su alcance. Esto no proporciona administradores independientes por organización.

Para crear una identidad por dominio, en Administración elige Crear usuario y buzón y Dirección del nuevo buzón. El alta crea un usuario ordinario y entrega un enlace de configuración por canal seguro. Conserva los códigos fuera del buzón. Para una dirección de recuperación distinta usa Usuario independiente.

Antes de activar SSO, comprueba si ya existen el realm y las migraciones. No reimportes ni repitas operaciones ya aplicadas. Comprueba la vinculación administrativa autenticada de cada identidad de prueba antes del cambio. Mantén deshabilitado el registro público hasta validar las condiciones de TENANT-SIGNUP.md.

## Recuperación inmediata del administrador nativo

Mientras SSO siga sin provisionar, la cuenta **ya existente** `ricardomtz@relnets.com` (login `admin`) está activa, pero puede estar inaccesible por pérdida de contraseña. No habilitar usuarios retirados `@relead.com.mx` ni conceder roles nuevos para recuperar acceso.

Desde una terminal confiable con Wrangler autenticado en la cuenta propietaria de D1:

```bash
npm ci
npm run admin:recover -- --remote --email ricardomtz@relnets.com --confirm ricardomtz@relnets.com
```

Este comando verifica existencia y rol admin activo, emite un enlace de recuperación irrepetible que caduca en 15 minutos, almacena solo su hash y audita la solicitud. La URL debe abrirse exclusivamente en un navegador controlado por la persona titular; nunca enviarla por chats, commits ni logs compartidos. El formulario de recuperación existente revoca sesiones previas. A continuación iniciar sesión en `https://mail.relnets.com` y comprobar `Administración > Usuarios`.

No se han emitido ni consumido tokens al preparar este repositorio.
