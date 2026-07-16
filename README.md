# Relead Mail · Cloudflare Serverless Webmail

Webmail privado para `relead.com.mx`, ejecutado íntegramente en Cloudflare Workers. La interfaz vive en Workers Static Assets; la API, la recepción y el envío corren en el mismo Worker.

Producción: `https://mail.relead.com.mx` (protegido por Cloudflare Access).

## Funciones

- Bandejas de recibidos, enviados y papelera.
- Búsqueda por remitente, asunto y vista previa, con paginación por cursor.
- Lectura en texto seguro, marcado leído/no leído, restauración y eliminación lógica.
- Redacción con Para, CC, CCO y hasta 10 adjuntos / 3 MiB en total.
- Recepción con Email Routing y envío con el binding estructurado de Email Service.
- MIME original, cuerpos y adjuntos en R2; solo metadatos e índices en D1.
- Diseño responsive: tres paneles en escritorio, dos en tablet y una vista en móvil.
- Navegación por teclado, estados vacíos/error/offline y regiones accesibles `aria-live`.

## Arquitectura

```mermaid
flowchart LR
  Internet --> Routing[Cloudflare Email Routing]
  Routing --> EmailHandler[Worker email()]
  Browser[Navegador] --> Access[Cloudflare Access]
  Access --> FetchHandler[Worker fetch()]
  FetchHandler --> Assets[Static Assets]
  FetchHandler --> API[API Webmail]
  API --> EmailService[Cloudflare Email Service]
  EmailHandler --> D1[(D1)]
  EmailHandler --> R2[(R2)]
  API --> D1
  API --> R2
```

D1 nunca devuelve cuerpos completos al listar mensajes. Un `GET /api/messages/:id` carga un solo cuerpo desde R2. El HTML recibido se conserva únicamente dentro del MIME original; la interfaz muestra una representación de texto para impedir contenido activo dentro del origen autenticado.

## Controles de seguridad

- Verificación criptográfica de `Cf-Access-Jwt-Assertion` con JWKS, `issuer` y `audience`; no se confía en headers de identidad sin firma.
- `workers.dev` y URLs de preview desactivados; dominio de producción `mail.relead.com.mx`.
- CSP sin `unsafe-inline`, headers anti-framing, HSTS y comprobación estricta de mismo origen en mutaciones.
- Autorización por buzón en mensajes y adjuntos.
- Envío idempotente mediante `clientRequestId`, persistido como `pending` antes de invocar Email Service, con outbox de reconciliación en R2.
- Límites atómicos por minuto y cuota global diaria de destinatarios, además de límites de cuerpos y adjuntos.
- Admisión entrante por allowlist, cuotas por buzón/remitente/dominio y deduplicación antes de parsear el MIME.
- Deduplicación entrante por `Message-ID` o SHA-256 del MIME.
- Papelera con retención de 30 días y limpieza diaria coordinada de R2 + D1.
- Workflows con Actions fijadas por SHA y secretos de Cloudflare disponibles solo durante migración/despliegue.

## Recursos configurados

- Worker: `cloudflare-serverless-webmail`
- Dominio: `mail.relead.com.mx`
- D1: `serverless-webmail` (`d0509d70-8784-4620-92a0-6406a8ecb7de`)
- R2: `serverless-webmail-messages`
- Access team: `relead.cloudflareaccess.com`
- Access audience: configurada en `wrangler.jsonc`
- Remitente predeterminado: `mail@relead.com.mx`
- Buzones entrantes: `recalc`, `ricardomartinez`, `dam_rk` y `mail` en `@relead.com.mx`

## Desarrollo

Requiere Node.js 20 o posterior.

```bash
npm ci
npm run db:local
npm run dev
```

`npm run dev` activa explícitamente una identidad local `mail@relead.com.mx`. Esas variables se pasan solo al proceso de `wrangler dev`; la configuración de producción permanece cerrada y exige Access.

Validación completa:

```bash
npm run check
npm run db:local
npm run deploy:dry-run
```

## Despliegue

1. Confirma que D1, R2, Email Service, Email Routing y la aplicación de Access existen.
2. Revisa `MAIL_DOMAIN`, `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` en `wrangler.jsonc`.
3. Revisa `ALLOWED_MAILBOXES`; incluso con catch-all activo, el Worker rechazará cualquier destinatario fuera de esa lista.
4. Aplica la migración y despliega:

```bash
npm run db:remote
npm run deploy
```

La aplicación de Access de `mail.relead.com.mx` debe permitir únicamente identidades `@relead.com.mx`. Cada identidad abre y envía desde su mismo buzón. `ADMIN_EMAILS` habilita acceso transversal y debe mantenerse vacío salvo necesidad explícita.

En GitHub Actions se requieren los secretos `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN`, con un token limitado a Worker Scripts, D1, R2, rutas y el alcance mínimo necesario.

## API

```text
GET    /api/session
GET    /api/messages?folder=inbox|sent|trash&q=&before=&limit=30
GET    /api/messages/:id
PATCH  /api/messages/:id                { isRead?, isDeleted? }
DELETE /api/messages/:id                eliminación lógica
GET    /api/attachments/:id
POST   /api/messages/send               multipart/form-data
GET    /health
```

El envío multipart acepta `clientRequestId`, `to`, `cc`, `bcc`, `subject`, `text` y campos repetidos `attachments`.

## Alcance

Este proyecto no implementa IMAP/POP3, borradores sincronizados, hilos ni renderizado de HTML remoto. Para operación de alto volumen conviene añadir cuarentena/antimalware, reputación de remitentes y métricas de alertamiento específicas del negocio.

Los iconos de interfaz provienen de Lucide y conservan su licencia ISC en `public/icons/LICENSE`.
