# Relead Mail · Cloudflare Serverless Webmail

Webmail privado para `relead.com.mx` ejecutado en Cloudflare Workers, D1, R2, Email Routing y Email Service. Incluye autenticación nativa, sesiones persistentes, usuarios, buzones, membresías y panel administrativo. No requiere Cloudflare Access y no implementa IMAP ni POP3.

Producción prevista: `https://mail.relead.com.mx`. Este repositorio no despliega automáticamente desde Pull Requests.

## Funciones

- Inicio de sesión con correo o usuario y contraseña derivada con PBKDF2-HMAC-SHA-256.
- Sesiones persistentes revocables; el token solo existe en la cookie segura y su hash en D1.
- Usuarios con rol global `admin` o `user`.
- Buzones independientes y membresías `owner`, `member` o `readonly`.
- Selector de buzón, recibidos, enviados, papelera, búsqueda y paginación.
- Panel administrativo de usuarios, buzones, membresías, aprovisionamiento y auditoría.
- Creación idempotente “usuario + buzón” como saga con estados visibles.
- Enlaces de configuración y códigos de recuperación de un solo uso.
- Recepción con modo catch-all o reglas explícitas de Cloudflare Email Routing.
- Envío autorizado estrictamente desde un buzón activo con membresía de escritura.
- MIME original, cuerpos y adjuntos en R2; índices, permisos y metadatos en D1.
- Versión HTML opcional dentro de un `iframe sandbox` sin scripts, formularios ni recursos remotos.
- Interfaz frameworkless, responsive y accesible.

TOTP no forma parte de esta implementación. Para cuentas administrativas se recomiendan frases de contraseña largas, sesiones reducidas, Turnstile, monitoreo de auditoría y recuperación custodiada fuera del buzón administrado.

## Arquitectura

```mermaid
flowchart LR
  Internet --> Routing[Cloudflare Email Routing]
  Routing --> EmailHandler[Worker email()]
  Browser[Navegador] --> Assets[Static Assets]
  Browser --> Auth[Auth nativa del Worker]
  Auth --> D1[(D1)]
  Browser --> API[API Webmail/Admin]
  API --> D1
  API --> R2[(R2)]
  API --> EmailService[Cloudflare Email Service]
  EmailHandler --> D1
  EmailHandler --> R2
```

El rol global de administrador no permite leer correo por sí solo. Las rutas de mensajes, adjuntos y envío vuelven a consultar una membresía activa en D1. El navegador puede seleccionar un `mailboxId`, pero nunca decide la autorización.

## Recursos configurados

- Worker en `wrangler.jsonc`: `cloudflare-serverless-webmail`
- Host: `mail.relead.com.mx`
- Dominio de correo: `relead.com.mx`
- D1: `serverless-webmail`, binding `WEBMAIL_DB`
- R2: `serverless-webmail-messages`, binding `MAIL_STORE`
- Email Service: binding `SEND_EMAIL`

La solicitud original mencionaba `serverless-webmail` como nombre del Worker. El repositorio y las reglas actuales apuntan a `cloudflare-serverless-webmail`; no se renombra en esta rama porque hacerlo exigiría una migración operativa de Email Routing.

## Migraciones

`migrations/0002_native_auth.sql` es no destructiva:

- crea `users`, `mailboxes`, `mailbox_members`, `sessions`, `recovery_tokens`, `recovery_codes`, `login_attempts`, `audit_logs`, `mailbox_provisioning` y `admin_operations`;
- añade `messages.mailbox_id` y conserva la dirección textual para compatibilidad;
- backfill de buzones presentes en mensajes;
- conserva como activos los cuatro buzones que formaban la allowlist anterior;
- guarda únicamente hashes de sesiones, CSRF, setup y recuperación.

Aplicar localmente:

```bash
npm ci
npm run db:local
```

No ejecutes `npm run db:remote` hasta completar el respaldo y la ventana de despliegue.

## Configuración

Variables no secretas en `wrangler.jsonc`:

| Variable | Predeterminado | Uso |
|---|---:|---|
| `AUTH_SESSION_TTL_SECONDS` | `604800` | expiración absoluta, 7 días |
| `AUTH_IDLE_TTL_SECONDS` | `86400` | expiración por inactividad, 24 h |
| `AUTH_PASSWORD_ITERATIONS` | `310000` | iteraciones PBKDF2 por contraseña nueva/rehash |
| `AUTH_MAX_SESSIONS` | `5` | sesiones activas máximas por usuario |
| `AUTH_SETUP_TOKEN_TTL_SECONDS` | `86400` | vida de enlaces setup/reset |
| `AUTH_TURNSTILE_ENABLED` | `false` | habilita validación de login en servidor |
| `TURNSTILE_SITE_KEY` | vacío | clave pública mostrada en login |
| `EMAIL_ROUTING_MODE` | `catch_all` | `catch_all` o `explicit_rules` |
| `EMAIL_ROUTING_WORKER_NAME` | `cloudflare-serverless-webmail` | acción Worker de reglas explícitas |
| `CLOUDFLARE_ACCOUNT_ID` | vacío | referencia operativa; la API de reglas por zona no lo usa |
| `CLOUDFLARE_ZONE_ID` | vacío | zona usada por reglas explícitas |

Secrets del Worker:

| Secret | Cuándo se requiere |
|---|---|
| `AUTH_ENCRYPTION_KEY` | siempre; clave aleatoria de al menos 32 caracteres para identificadores HMAC no reversibles |
| `TURNSTILE_SECRET_KEY` | si `AUTH_TURNSTILE_ENABLED=true` |
| `CLOUDFLARE_EMAIL_ROUTING_TOKEN` | si `EMAIL_ROUTING_MODE=explicit_rules` |

Preparación local:

```bash
cp .dev.vars.example .dev.vars
# Sustituye AUTH_ENCRYPTION_KEY por al menos 32 bytes aleatorios.
npm run dev
```

En Cloudflare, configura secrets sin añadirlos al repositorio:

```bash
npx wrangler secret put AUTH_ENCRYPTION_KEY
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put CLOUDFLARE_EMAIL_ROUTING_TOKEN
```

## Contraseñas y sesiones

- Contraseñas de 12 a 256 caracteres; se permiten frases y no se truncan.
- Salt aleatorio de 128 bits por usuario.
- PBKDF2-HMAC-SHA-256 con salida de 256 bits y parámetros por usuario.
- Rehash automático después de un login correcto cuando aumenta la configuración.
- El objetivo de 310,000 iteraciones se mide en `test/password-benchmark.test.ts`. En la ejecución local de referencia con `workerd` dio 831 ms para hash y 961 ms para verificación; hay que volver a medir en CI y en el plan real.
- Esta carga no es compatible con el presupuesto de CPU del plan Workers Free. Usa Workers Paid o ajusta el valor únicamente después de una revisión de riesgo documentada.
- Cookie `__Host-webmail_session`: `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, sin `Domain`, con `Max-Age` y `Expires`.
- Token de sesión de 256 bits; D1 almacena SHA-256.
- CSRF derivado de la sesión y validado junto con `Origin` exacto.
- Revocación en logout, logout global, cambio de contraseña, desactivación y límite de sesiones.
- Bloqueo temporal progresivo por cuenta/IP y mensaje de login uniforme.

## Bootstrap del primer administrador

El Worker no ofrece una ruta pública de bootstrap. Primero aplica migraciones y ejecuta el script de forma explícita:

```bash
npm run admin:create -- --local \
  --login ricardo \
  --email ricardomartinez@relead.com.mx \
  --name "Ricardo Martínez"
```

Para remoto debes indicar `--remote` de forma explícita:

```bash
npm run admin:create -- --remote \
  --login ricardo \
  --email ricardomartinez@relead.com.mx \
  --name "Ricardo Martínez" \
  --base-url https://mail.relead.com.mx
```

El script crea un usuario `pending`, guarda únicamente el hash del token e imprime una URL con fragmento `/#/setup?token=…`. No imprime ni genera una contraseña. La URL vence en 24 horas y debe compartirse por un canal seguro.

## Email Routing

### `catch_all` (predeterminado)

Se asume una regla catch-all del dominio hacia el Worker. Crear un buzón solo activa registros D1; no llama a la API de Cloudflare. `email()` acepta únicamente un buzón activo con aprovisionamiento activo. Plus addressing se resuelve solo si el buzón base existe y lo permite.

### `explicit_rules`

El cliente usa la API oficial de reglas por zona:

```text
GET  /zones/{zone_id}/email/routing/rules
POST /zones/{zone_id}/email/routing/rules
PUT  /zones/{zone_id}/email/routing/rules/{rule_id}
```

Payload de alta verificado:

```json
{
  "actions": [{ "type": "worker", "value": ["cloudflare-serverless-webmail"] }],
  "matchers": [{ "type": "literal", "field": "to", "value": "ventas@relead.com.mx" }],
  "enabled": true,
  "name": "Webmail: ventas@relead.com.mx",
  "priority": 0,
  "source": "api"
}
```

El token debe limitarse a la zona y al permiso `Email Routing Rules · Edit`. El cliente lista y reconcilia antes de crear, trata 409/timeout como resultado incierto, reconsulta antes de reintentar, no modifica reglas `source: wrangler`, nunca registra el token y deshabilita mediante `PUT` completo en vez de borrar.

Desactivar un buzón corta primero recepción/envío en D1. La regla externa se deshabilita después; no se elimina automáticamente.

Documentación oficial: [crear regla](https://developers.cloudflare.com/api/resources/email_routing/subresources/rules/methods/create/), [actualizar regla](https://developers.cloudflare.com/api/resources/email_routing/subresources/rules/methods/update/).

## Envío dinámico

El binding `send_email` permanece sin `allowed_sender_addresses` porque esa opción es una lista estática y no representa buzones creados dinámicamente. La autorización efectiva está en D1: buzón y aprovisionamiento activos, membresía `owner|member`, y `from` derivado del buzón autorizado, no del navegador. El dominio remitente todavía debe estar habilitado en Email Service.

## API principal

```text
POST /api/auth/login
POST /api/auth/logout
POST /api/auth/logout-all
GET  /api/auth/session
POST /api/auth/setup
POST /api/auth/change-password
POST /api/auth/recovery-code

GET    /api/messages?mailboxId=&folder=inbox|sent|trash&q=&before=&limit=30
GET    /api/messages/:id
PATCH  /api/messages/:id
DELETE /api/messages/:id
GET    /api/attachments/:id
POST   /api/messages/send

GET|POST /api/admin/users
PATCH    /api/admin/users/:id
POST     /api/admin/users/:id/setup-link
POST     /api/admin/users/:id/sessions/revoke
POST     /api/admin/users/:id/recovery-codes
GET|POST /api/admin/mailboxes
PATCH    /api/admin/mailboxes/:id
PUT|DELETE /api/admin/mailboxes/:id/members/:userId
POST     /api/admin/mailboxes/:id/provisioning/retry
POST     /api/admin/users-with-mailbox
GET      /api/admin/audit
```

Toda mutación autenticada exige `Origin`, CSRF y el `Content-Type` correspondiente. `POST /api/admin/users-with-mailbox` exige `Idempotency-Key`.

## Validación

```bash
npm run types
npm run typecheck
npm run check:ui
npm test
npm run check:secrets
npm run db:local
npm run deploy:dry-run
```

Las pruebas usan D1, R2 y bindings locales de `workerd`; la API de Email Routing usa fetch simulado. No envían correo real ni modifican reglas reales.

## Despliegue manual

1. Respalda D1 y confirma que el Worker en producción se llama `cloudflare-serverless-webmail`.
2. Configura `AUTH_ENCRYPTION_KEY` y, si aplica, Turnstile/Email Routing.
3. Aplica `0002_native_auth.sql` con `npm run db:remote` durante una ventana controlada.
4. Crea el primer administrador con `npm run admin:create -- --remote ...`.
5. Configura y verifica el modo de Email Routing elegido.
6. Despliega con el workflow manual protegido o `npm run deploy`.
7. Prueba login, setup, recepción a un buzón activo, rechazo de uno desconocido y envío autorizado.
8. Cuando la autenticación nativa esté verificada, retira la política de Access en una acción operativa separada. No es necesario cambiar el código.

Los iconos provienen de Lucide y conservan su licencia ISC en `public/icons/LICENSE`.
