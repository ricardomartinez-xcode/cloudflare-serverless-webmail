# RelNets ID

El emisor compartido es https://sso.relnets.com/realms/RelNets. El acceso local se conserva. Los emisores pscv y relnets-mail existentes no se sustituyen de manera automática.

## Altas y acceso

- El alta individual en /signup requiere Turnstile, una dirección externa y el código recibido en ella. Solo admite @relnets.com. El alta administrativa conserva @relead.com.mx. Las cuentas previas se conservan.
- SIGNUP_EMAIL_ENABLED activa exclusivamente el transporte de códigos con el remitente fijo no-reply@relnets.com mediante SMTP2GO. Se mantienen los límites generales y un máximo de 25 mensajes de verificación por día. El código vence en diez minutos. Se conserva una huella del contacto. La recuperación de la contraseña sigue usando los códigos de respaldo.
- Para vincular una cuenta al emisor común se requiere una sesión local reciente, confirmación de la identidad por OIDC, correo verificado y propiedad de un buzón activo con la misma dirección. La clave de vínculo es el par emisor y sujeto. No usar alias ni direcciones de recuperación para entrar. El acceso escolar debe conservar sus propios perfiles y permisos.

## Activación controlada

1. En el espacio RelNets, conservar el registro directo de Keycloak desactivado. Configurar el aprovisionamiento desde Mail y exigir verificación del buzón de la identidad. Comprobar bloqueo de cuentas suspendidas antes de emitir tokens. No copiar contraseñas.
2. Importar keycloak/relnets-mail-client.json únicamente si el identificador está libre. El cliente se importa deshabilitado. Guardar el secreto en OIDC_CLIENT_SECRET del Worker mediante el gestor de secretos.
3. Configurar OIDC_ISSUER con el emisor compartido y OIDC_CLIENT_ID con relnets-mail. En pruebas, habilitar el cliente y OIDC_ENABLED. Verificar vinculación, acceso, revocación y cierre con buzones de ambos dominios. La reversión consiste en desactivar OIDC_ENABLED y el cliente, manteniendo las sesiones locales y sin borrar vínculos.
4. En Cloudflare Access, registrar el proveedor propio como opción de prueba con la devolución exacta que muestre el panel. Mantener la ruta de administración y el proveedor institucional hasta vincular los perfiles de PSCV. No añadir a los usuarios por coincidencia de nombre.
5. Para cada aplicación externa, exigir aprobación individual del propietario de RelNets, origen y devolución HTTPS exactos, consentimiento, PKCE S256 y solo los datos necesarios. No activar registro dinámico anónimo. Probar denegación, revocación y aislamiento entre clientes antes de habilitarlos.
