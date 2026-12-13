# Evidencia del 13 de diciembre de 2026

| Control | Entorno y resultado | Alcance |
| --- | --- | --- |
| npm test | 38/38 antes y después en 7 archivos | Incluye membresía, administrador sin acceso implícito, readonly, operaciones masivas y autenticación. No prueba la configuración real de cada buzón. |
| npm run typecheck, check:ui y check:secrets | Correctos en local | El control de UI también compara el JS distribuido con DOMPurify instalado. El escáner local solo cubre patrones definidos. |
| node scripts/test-reader.mjs | Chromium local, 390 y 1280 px, correcto | CSP tomada de src/index.ts. Boletín sintético con tabla, formulario, script, manejador, iframe, CSS remoto, imágenes ocultas, píxel, destino discordante y firma en URL. Sin tráfico externo real. |
| Consentimiento | Cero peticiones observadas antes de aceptar, una imagen simulada después | Playwright interceptó y abortó la solicitud. Se verificó cancelar y aceptar un enlace con apertura simulada. No mide decodificación ni redirecciones. |
| npm run db:local | Seis migraciones aplicadas localmente | Ningún cambio de esquema remoto. |
| npm run deploy:dry-run | Worker de 239.46 KiB, gzip 54.42 KiB | No mide latencia, activos del navegador ni disponibilidad. |
| npm audit | Inicial 10 altas, 3 moderadas. Última consulta 7 altas en desarrollo. npm audit --omit=dev sin avisos | Revisar pool de Workers, Miniflare, Sharp, Undici, Wrangler, ws y Zod. No forzar downgrade del pool. |
| CI | [Primer intento](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49161396403) falló al instalar navegador en Ubuntu 26.04 | Fijado runner 24.04 en cc8d664. |

Pendientes E2E autenticado, Safari, Android físico, accesibilidad, plantillas específicas, CID, MIME extremo, rendimiento, entregabilidad y restauración. Sin mensajes enviados ni ataques a infraestructura externa.

[CI de cc8d664](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49161479182) completó todos los pasos en 1 min 10 s, incluido Chromium.
