# Cuentas individuales de Mail

## Registro abierto sin correo externo

La página /signup permite elegir una dirección libre de relnets.com o relead.com.mx y una contraseña de al menos 12 caracteres. El usuario guarda cinco códigos de recuperación antes de iniciar sesión por correo completo o por nombre y dominio. Cada código se consume una vez. La aplicación solo conserva los hashes. Si se cierra la página sin guardarlos, no se pueden volver a mostrar. El flujo no verifica la identidad civil ni la pertenencia del usuario a RelNets.

El Worker solo acepta POST JSON desde el origen de producción con el mismo Origin. El alta requiere EMAIL_ROUTING_MODE en catch_all, NATIVE_SIGNUP_DOMAINS, la clave pública de Turnstile y el secreto TURNSTILE_SECRET_KEY. Las altas no dependen de SSO, SMTP, Astraea ni Hermes. El interruptor MAIL_SIGNUP_ENABLED controla exclusivamente la alternativa OIDC. El registro de administradores está excluido.

La verificación se ejecuta en el Worker para mail.relnets.com y la acción signup. El resumen del desafío se reserva en D1 durante 10 minutos para limitar repeticiones. Se comparte el verificador con login, que mantiene su configuración previa. La clave pública del widget es visible en la página. El secreto se aprovisiona exclusivamente en Cloudflare. El navegador contacta con Cloudflare para la comprobación antibots.

El lote de alta escribe contraseña derivada con el mecanismo de Mail, dirección completa como identificador, un buzón activo, un propietario, aprovisionamiento, cuota, códigos y auditoría. Un conflicto revierte el lote completo. No se añaden cuentas a un buzón existente. Se protegen nombres reservados, alias, direcciones históricas con mensajes, identificadores cortos y nombres de buzones administrados. Las coincidencias entre cuentas públicas de dominios diferentes están permitidas. En la tabla tenant_signups el marcador native seguido del separador y del identificador de usuario indica ausencia de contacto externo. Nunca debe interpretarse como prueba de verificación.

## Límites iniciales y operación

- Ocho intentos por IP en 15 minutos y 150 por hora en total. La IP se representa mediante un hash con clave.
- Dos altas por IP y 15 globales por ventana de 24 horas. Máximo de 100 registros nativos en tenant_signups. Las ventanas empiezan en la primera operación. Una IP compartida puede alcanzar el límite.
- Recepción externa habilitada mediante enrutamiento existente. Envío limitado a buzones internos activos, cinco destinatarios por mensaje y 20 intentos de destinatario en 24 horas. Las cuentas administradas también entregan directamente a los buzones alojados si INTERNAL_MAIL_ENABLED está activo. Mantienen su transporte anterior para envíos externos. No se invoca SMTP2GO para las cuentas nuevas. Esta política persiste aunque se pause el registro.
- Umbral de 20 MiB por buzón sobre raw_size. Se comprueba antes de escribir objetos y al final del lote D1 que guarda todas las copias. Incluye mensajes en papelera mientras existan. La barra lateral muestra uso estimado y avisa a partir del 90 %. No equivale a la facturación real de R2, que incluye objetos separados, adjuntos y otras copias.
- Para pausar, vaciar NATIVE_SIGNUP_DOMAINS y publicar. Para retirar un dominio, eliminarlo solo de esa lista. Conservar los datos y el código de restricciones de envío y almacenamiento para los usuarios ya dados de alta. No volver a una versión que desconozca las restricciones de cuentas públicas una vez haya registros, salvo emergencia con bloqueo de envíos.
- Revisar las altas, la cuota D1 y el almacenamiento antes de aumentar límites. Riesgos residuales de suplantación, abuso distribuido, agotamiento de cupo, uso de alias parecidos y pérdida de códigos. No abrir el envío externo sin una revisión separada.

## Registro opcional mediante OIDC

El registro federado permanece separado y desactivado. Las condiciones siguientes se aplican a esa modalidad.

## Design
- One trusted OIDC issuer (RelNets Mail realm); domain is a server-validated provisioning choice, not an identity-provider claim or authorization role.
- Explicit opt-in domain allowlist via MAIL_SIGNUP_ENABLED=true and MAIL_SIGNUP_DOMAINS=relnets.com,relead.com.mx. Only catch-all routing is supported. Default off when variables absent; OIDC_ENABLED must also be true.
- Login uses full email for new users; same local part can exist in separate domains. Existing native credentials and mailbox memberships remain unchanged. New identities receive only global user/owner of their own mailbox.
- External verified contact is required; only a keyed hash of that address is retained by webmail in tenant_signups. One account per issuer/subject and per verified contact. Contact verification and recovery reside in the IdP. No email-based automatic linking to existing accounts: see KEYCLOAK-SSO.md for managed accounts.
- Authorization code + PKCE S256 + single-use state + nonce + signed ID token; exact HTTPS callback. Signup selection is stored server-side with state. OIDC signup offers existing one-time native password setup after verified identity; OIDC can also be used for later login. OAuth-only users need an explicit secure native credential setup/recovery flow if they abandon the initial link.
- Atomic D1 creation of user, mailbox, owner, provisioning and identity mapping; no mailbox assignment on conflict; alias collision check. Global signup quota 20 attempts/24h, initiation 5/IP/15min and 100/hour globally. New users: 5 recipients/message and 20 recipient attempts/day. Reserved names are a starter denylist, not a complete corporate impersonation policy.
- No public third-party OAuth provider configured yet. Google/Microsoft may be brokered through the isolated Keycloak realm only after consent, issuer and account-linking review. No custom OAuth authorization server exposed by Mail.

## Required release gates
1. Review and merge PR #24 first or coordinate with its author; rerun all checks on integrated branch. Migration 0007 additive; apply to isolated staging D1 before Worker deployment. Do not use production resources in staging. Confirm Cloudflare build preview cannot bind to live mail or invoke migration.
2. Check actual realm config (not just committed JSON). Configure verified external email with tested SMTP, unique email, safe self-registration, brute-force and bot protection. Do not allow user-controlled email_verified claims or automatic broker linking. Verify callback URI and client secret without printing it. Realm currently appears disabled for registration in committed configuration.
3. Verify both zone catch-all routes actually target webmail-relnets and both domains can send/receive; MX alone is insufficient. Review SPF/DKIM/DMARC and outbound sender permissions. Do not mark domains signup-ready until tested.
4. Add administrative domain enrollment/reserved-address policy (including aliases, brand and sensitive names), review domain owners' desired public-registration policy, enforce rate limiting at edge/IdP and verification delivery, and monitor abuse. Evaluate quotas and signup suspension/cleanup; corporate addresses may require approval or invitations. Do not expose global administrator access to new accounts.
5. Test real OIDC login, signed tokens, callback replay/state/nonce failures, email verification, native setup, two synthetic users with same local part on separate domains, cross-tenant denial, end-to-end incoming/outgoing, disabled users, recovery, and desktop/mobile UI. Verify CSP on merged release. Validate provisioning rollback and quota enforcement with concurrent requests.
6. Take verified backups, apply additive migration, deploy with signup disabled. Activate OIDC and signup domains one at a time only after staging and production smoke tests. Native login remains independent of Keycloak; signup and SSO depend on its uptime. Never turn off OIDC without ensuring users have native recovery paths.
7. Rollback: disable signup and leave existing user accounts accessible; retain additive schema. Do not delete users, mailbox data, or OIDC mappings. Revert worker code only after checking native login/SSO continuity.

References: RFC 9700, OpenID Connect Core, Keycloak Server Administration Guide (registration, email verification, identity brokering).
