# Cloudflare Serverless Webmail

Webmail serverless construido con Cloudflare Workers, Email Service, D1, R2 y Cloudflare Access.

## Funciones incluidas

- Recepción de correo con el handler `email()`.
- Bandejas de recibidos y enviados.
- Lectura, marcado como leído y eliminación lógica.
- Envío mediante el binding estructurado `send_email`.
- Almacenamiento del mensaje MIME entrante en R2.
- Descarga de adjuntos desde R2 con autorización por buzón.
- Índices y metadatos en D1.
- Autenticación mediante Cloudflare Access.
- Aislamiento de buzones por la dirección autenticada.
- Soporte opcional para administradores mediante `ADMIN_EMAILS`.

## Arquitectura

```text
Internet
   │
   ▼
Cloudflare Email Routing
   │
   ▼
Worker email()
   ├── R2: MIME original, adjuntos y registro de enviados
   └── D1: índices, cuerpos, estado y permisos por buzón

Navegador
   │
   ▼
Cloudflare Access
   │
   ▼
Worker fetch()
   ├── Webmail
   ├── API de mensajes
   └── Email Service send_email
```

## Recursos configurados

- Dominio: `relead.com.mx`
- Worker: `serverless-webmail`
- D1: `serverless-webmail`
- D1 ID: `d0509d70-8784-4620-92a0-6406a8ecb7de`
- R2: `serverless-webmail-messages`
- Remitente de respaldo: `mail@relead.com.mx`

## Instalación

```bash
npm install
npm run typecheck
```

## Base de datos

Aplicar migraciones localmente:

```bash
npm run db:local
```

Aplicar migraciones al D1 remoto:

```bash
npm run db:remote
```

## Desarrollo

```bash
npm run dev
```

Para pruebas locales sin Cloudflare Access, cambia temporalmente:

```json
"ACCESS_REQUIRED": "false"
```

Y envía el encabezado:

```text
x-dev-user: mail@relead.com.mx
```

No dejes `ACCESS_REQUIRED=false` en producción.

## Despliegue

```bash
npm run db:remote
npm run deploy
```

Después del primer despliegue:

1. En Cloudflare Email Service, incorpora `relead.com.mx` para envío y routing.
2. Crea una regla de Email Routing para cada buzón o configura el catch-all hacia `serverless-webmail`.
3. Crea una aplicación de Cloudflare Access para la URL del Worker o para un dominio como `mail.relead.com.mx`.
4. Permite únicamente usuarios autorizados.
5. Cada usuario verá por defecto el buzón que coincide con su identidad de Access.
6. Agrega administradores en `ADMIN_EMAILS`, separados por comas, únicamente cuando necesites acceso transversal.

Ejemplo:

```json
"ADMIN_EMAILS": "admin@relead.com.mx"
```

## Modelo de acceso

- `usuario@relead.com.mx` puede abrir y enviar desde `usuario@relead.com.mx`.
- Las direcciones con `+tag` se almacenan en el buzón base.
- Un administrador declarado en `ADMIN_EMAILS` puede consultar otros buzones usando `?mailbox=`.
- El Worker rechaza solicitudes mutables con un origen distinto.

## API principal

```text
GET    /api/session
GET    /api/messages?folder=inbox
GET    /api/messages?folder=sent
GET    /api/messages/:id
PATCH  /api/messages/:id
DELETE /api/messages/:id
GET    /api/attachments/:id
POST   /api/send
```

## Limitaciones del MVP

- No ofrece IMAP ni POP3.
- La interfaz de composición todavía no adjunta archivos.
- No incluye búsqueda de texto completo, carpetas personalizadas ni hilos.
- Antes de uso masivo conviene añadir rate limiting, retención, cuarentena y análisis antimalware.
