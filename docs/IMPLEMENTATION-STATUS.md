# RelNets Mail · 13 diciembre 2026

## Fase 0 parcial
GitHub main bb8ffa5, 12 ramas incluyendo main, cero PR abiertos y tres últimas ejecuciones CI correctas al consultar. Astraea sin procesos de despliegue detectados en la muestra, Hermes fuera de alcance. Esto no garantiza exclusión mutua. Producción 100% 5d2341f9-e26b-4cbd-baae-b24b283ad437 desde 06:19:44 UTC, posterior a 94f84e74. Sin etiqueta ni mensaje. HTTPS 200, HSTS, CSP y SHA256 del app.js público idéntico al local (86a5822fa45d45901ba795e14d1e3d229df1815786e637cfe3798e11de06e40b). Falta atribuir el bundle y configuración completos.

Monolito webmail-relnets con assets, fetch, email y scheduled. D1 serverless-webmail ENAM 16 tablas 1.28 MB, seis migraciones locales y ninguna pendiente remota. R2 serverless-webmail-messages WNAM Standard 1028 objetos 30.6 MB. PostalMime, cuerpo 2 MiB, mensaje 25 MiB, hasta 32 adjuntos entrantes y 10 salientes según configuración. SEND_EMAIL sin restricción de destino en binding. Reconciliación y retención programadas. No se inspeccionaron mensajes privados.

MX Cloudflare y SPF en ambos dominios, respuesta TXT para cf2024-1._domainkey en ambos, DMARC quarantine en relnets.com. Sin política observada en _dmarc.relead.com.mx, confirmar con DNS autoritativo y remitentes antes de cambiar. No demuestra firma, alineación, TLS SMTP o entrega. OIDC y Turnstile desactivados en configuración local. Cookies Secure HttpOnly Strict, validación de origen y CSRF, consultas parametrizadas y membresía para lectura, descarga y operaciones masivas en rutas revisadas. Pendiente revisión exhaustiva de permisos, CORS, caché, recuperación y límites efectivos.

## Hitos previstos, sin etiquetas de release
1.0 reconciliar producción, respaldo y staging. 1.1 lector, enlaces, adjuntos y señales verificadas. 1.2 privacidad y excepciones. 1.3 productividad y accesibilidad. 1.4 Workers AI opcional sin herramientas. 1.5 MFA y diseño criptográfico revisado. 2.0 auditoría integral. Sin cambios de permisos, DNS, planes ni datos.

## Entrega parcial de fases 1 y 2

[PR 24](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/pull/24), rama security/reader-20261213. Sin merge, versión publicada ni migración. f3f4bd6 registra el inventario, d6e6967 reduce logs en src, 82d263e introduce public/reader.js, DOMPurify local, cambios de interfaz, lockfile y pruebas, cc8d664 mejora detección de imágenes ocultas y ajusta CI. Consultar [privacidad](PRIVACY.md), [matriz](TEST-REPORT.md), [amenazas](THREAT-MODEL.md) y [despliegue, costos y reversión](DEPLOYMENT.md).

Al retomar, contrastar el artefacto de 5d2341f9 con main y revisar CI del último SHA. Validar staging remoto sin bindings de producción antes de promover el cambio. Verificar la presentación de newsletters y la reducción de funcionalidad de enlaces a HTTPS. Priorizar avisos pendientes de desarrollo, adjuntos y validación de autenticación del remitente. El bloqueo por vista es conservador mientras no exista un proxy aprobado. No se han iniciado fases 3 a 9 como entregas independientes.

## Segundo punto de control · 13 diciembre 2026

1a17e3d incorpora la vista CID en src/inline-images.ts, src/index.ts, src/messages.ts y public, con pruebas en test y scripts/test-reader.mjs. 3d9db07 añade staging local y recuperación sintética en staging/wrangler.json, scripts/test-staging.mjs y scripts/synthetic-recovery.mjs, integrados en CI. Ver TEST-REPORT.md. Sin cambios de esquema, producción o permisos. Al verificar nuevamente, main seguía en bb8ffa5 y Cloudflare al 100% en 5d2341f9. El HTML de la raíz, app.js, hosting.js, styles.css y hosting.css coincidieron byte por byte con main. Queda por verificar el código servidor y los ajustes efectivos del despliegue sin etiqueta.

Siguiente control antes de promover el PR 24 en borrador: revisar el último CI, conciliar Worker y configuración, comprobar respaldo autorizado y recuperación reales con aislamiento. El entorno local no acredita un staging remoto. Quedan pendientes el análisis de descargas generales, cuarentena, compatibilidad CID adicional, límites de descompresión y revisión de los avisos de desarrollo.

## Tercer punto de control · 13 diciembre 2026

6cf09d2 introduce src/attachment-policy.ts y public/attachments.js, integra la política en mensajes, envío, vista CID y tarjetas de descarga y amplía las pruebas de Worker y staging. Sin migraciones, servicios, permisos o escrituras en producción. Se conserva una lectura R2 en la descarga normal. El navegador materializa el archivo como Blob antes de guardarlo, con límite de descarga de 20 MiB. El Worker inspecciona solo el inicio y permite transmitir el resto. El incremento de bundle comprimido frente al segundo punto fue de 1.65 KiB. Sin mediciones de costo o latencia reales. Ver THREAT-MODEL.md y TEST-REPORT.md.

El PR 25 de OIDC (7731eb3) sigue independiente y añade la migración 0007. No aplicar esa migración desde esta rama. Reconfirmar los SHA antes de cualquier integración. Revisar compatibilidad de adjuntos legítimos antes de promover. Para revertir este bloque en código, revertir 6cf09d2 en una rama y validar de nuevo la protección CID. No cambia objetos ni esquema. Pendientes de conciliación del Worker activo y recuperación real, revisión de falsos positivos, cuarentena y perfiles de privacidad.

Actualización de verificación. La combinación aislada de 6cf09d2 y 7731eb3 pasó 54/54 con un único proceso Vitest, staging y dry-run. El CI del PR 24 en b64e939 fue satisfactorio. Ambas ramas continúan independientes. La última consulta mostró main bb8ffa5 y la versión activa 5d2341f9 al 100%. No se desplegó ni se aplicó 0007 en remoto.

## Cuarto punto de control · 13 diciembre 2026

86cccbd añade la migración 0008, src/privacy.ts, la ruta autenticada en src/index.ts y pruebas en test/auth.integration.test.ts. ef3dc7b integra Mi cuenta → Seguridad y privacidad, los tres perfiles, selección de hosts por vista, limpieza optativa de consultas publicitarias sencillas y pruebas de navegador. Los perfiles se prueban en D1 local. La nueva tabla no se aplicó en remoto. Revisar PRIVACY.md, TEST-REPORT.md y DEPLOYMENT.md.

La rama pasó 51 pruebas y la combinación aislada con el PR 25 en 7731eb3 pasó 57. La consulta de migraciones remotas desde el PR 24 mostró únicamente 0008 pendiente. Al cierre local main seguía en bb8ffa5 y producción en 5d2341f9 al 100%. No se aplicó 0007, no se hizo merge ni se cambió producción. Comprobar de nuevo el historial de ambas ramas y las migraciones de la rama integrada antes de cualquier promoción. Siguen pendientes la conciliación del Worker, respaldo real, staging remoto, revisión de avisos de desarrollo, cuarentena administrada y políticas de privacidad adicionales. No hay proxy ni excepciones de carga automática.

## Quinto punto de control · 14 diciembre 2026

En la rama del PR 24, bd799d8 añade la API de sesiones y actividad en src/account-sessions.ts, src/auth.ts y src/index.ts con pruebas en test/auth.integration.test.ts. 18fcc18 añade el panel en public y las pruebas de navegador en scripts. El titular necesitaba revisar accesos y cerrar uno sin interrumpir los demás. Se reutilizan las tablas de sesiones y auditoría. Véanse [alcance, costos y reversión](SECURITY.md) y [pruebas](TEST-REPORT.md).

Última comparación antes de publicar el cambio de rama en GitHub: main bb8ffa5, PR 24 en 28d49dc, PR 25 en 7731eb3 y PR 26 en 6ecbc54. La integración del PR 26 es independiente y debe actualizarse antes de una promoción. Worker observado al 100% en 5d2341f9-e26b-4cbd-baae-b24b283ad437. La consulta remota desde esta rama aún muestra 0008 pendiente. Sin cambios de esquema, despliegue, altas de servicios ni envíos en esta entrega.

Prioridad operativa alta. Las consultas HTTPS de portada y /health agotaron el tiempo en los nodos consultados. DNS resolvió. No se aisló la causa ni se confirmó una caída global. Contrastar el paso Check public Mail endpoints del CI con una red externa y los registros de disponibilidad del proveedor. La advertencia no invalida las pruebas locales. No promover con disponibilidad incierta. Siguen pendientes la identificación del código activo, respaldo y restauración reales, staging remoto y validación de la modalidad de envío descrita en DEPLOYMENT.md.

## Sexto punto de control · 14 diciembre 2026

e1fbd4c actualiza public/reader.js y public/app.js y sus pruebas de navegador en scripts/test-reader.mjs y scripts/test-privacy-ui.mjs. El análisis anterior omitía el texto exclusivo del HTML y el editor podía preseleccionar otra dirección sin confirmación. Ahora el lector explica las señales por enlace y el editor comprueba el destino al responder. Ver SECURITY.md y TEST-REPORT.md. Para revertir, revertir e1fbd4c en una rama y repetir las pruebas del lector y de staging. No hay datos que restaurar.

La comparación inicial mostró main bb8ffa5, PR 24 en 68dfd66, PR 25 en 7731eb3 y PR 26 en 803d907. Este último incorporó 37f3fd0, anterior a la corrección de staging 68dfd66. No modificar la rama de integración concurrente. La consulta del Worker indicó 5d2341f9 al 100% y la de D1 mostró 0008 pendiente desde el PR 24. Sin despliegue, migraciones, nuevas dependencias, servicios de pago ni mensajes enviados. Restan conciliar el artefacto activo, verificar recuperación real y staging remoto, validar señales de autenticación del receptor y revisar falsos positivos. La comprobación de Astraea volvió a agotar el tiempo. El [CI de 68dfd66](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49206719604) había obtenido HTTP 200 en ambas rutas.

## Séptimo punto de control · 14 diciembre 2026

Se identificó una compilación reproducible del código activo. La rama principal bb8ffa52949a5302de8efdf379978e180e621f96 produce el mismo index.js que el Worker webmail-relnets 5d2341f9-e26b-4cbd-baae-b24b283ad437 al 100%. La revisión comparó el PR 24 en 85d1ea4, PR 25 en 7731eb3 y PR 26 en 803d907. La portada y /health respondieron 200 y Aeris confirmó /health desde Astraea. Ver TEST-REPORT.md para las diferencias y límites.

5b962f6 añade scripts/verify_release.py, seis pruebas en scripts/test_verify_release.py, su ejecución sintética en CI y revisión de archivos Python en scripts/check-secrets.mjs. No introduce dependencias de ejecución, servicios de pago, migraciones ni despliegues. La comparación manual consume consultas de lectura de Cloudflare y solicitudes a los archivos públicos. No se midió la facturación real. Para retirar la herramienta revertir 5b962f6 en rama y actualizar las instrucciones de DEPLOYMENT.md. El Worker no necesita rollback por esta entrega.

Siguiente paso operativo. Revisar la inserción de analítica en la portada sin relajar la CSP. Se confirmó que D1 devuelve un marcador de recuperación. Aún faltan verificar la copia de R2 y la restauración conjunta en destino aislado, comprobar rutas y reglas de recepción y completar staging remoto. No se recuperaron mensajes privados ni se modificaron recursos. No promover el PR 24 sobre la rama de integración concurrente sin actualizar los SHA, repetir CI y revisar las migraciones 0007 y 0008.

## Octavo punto de control · 14 diciembre 2026

El PR 24 partió de 4fb1448. En 60f2531 se actualizaron scripts/synthetic-recovery.mjs y scripts/test-staging.mjs. La prueba anterior dependía de un identificador de buzón de las migraciones y solo comparaba los datos almacenados. Ahora usa buzones sintéticos propios, identifica copias parciales y verifica el acceso por la API real del Worker local después de cerrar y volver a abrir el estado. Ver [recuperación](ROLLBACK.md) y [matriz](TEST-REPORT.md).

Observaciones al inicio. Main seguía en bb8ffa5 y el Worker en 5d2341f9 al 100%. Portada y /health respondieron 200 y Astraea confirmó /health por Aeris. PR 25 en 7731eb3. PR 26 avanzó a a49f6cf. Se observó una rama SMTP2GO en 71c8078 que incluye una migración 0009. No activar ese transporte ni aplicar su migración como parte del ensayo. Mantener independientes las ramas y volver a comprobar sus revisiones antes de promover.

La consulta de solo lectura confirmó un marcador de D1. El listado consultado de D1 y R2 mostró los recursos de producción y ningún otro nombre que combinase mail con staging, stage, backup, recovery o archive en la página consultada. No descarta destinos con otros nombres o en otro proveedor. No se accedió a objetos ni correos de producción. Falta identificar un destino cifrado autorizado y validar una restauración conjunta real, staging remoto y la diferencia de analítica en la portada.

Sin cambios de runtime, esquema, configuración remota o facturación. Las pruebas suman operaciones locales de lectura y verificación. No se midió rendimiento de producción. Para retirar el ensayo nuevo revertir 60f2531 en rama y ejecutar CI. No hay datos remotos que revertir.

## Producción · 14 diciembre 2026, 09:20 UTC

Reemplaza los estados anteriores de preparación. [PR 26](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/pull/26) integrado en main con 2092410c6cdbea6205ecf0b4fa9c59679c5095a8. El árbol coincide con el candidato 27b3189. Se observó el cambio concurrente durante la primera promoción, GitHub rechazó la fusión por SHA distinto y se revisó y validó de nuevo. Se conservaron los historiales. Todos los heads de origen observados antes de la promoción eran ancestros del candidato.

Cloudflare Workers Builds publicó automáticamente d96c939e-9e43-41c3-82c2-fce8e9600122 al 100% después de la fusión. La progresión fue de local a staging remoto y producción, sin reparto porcentual del tráfico. Versión anterior 5d2341f9-e26b-4cbd-baae-b24b283ad437. Ver [pruebas](TEST-REPORT.md), [respaldo y reversión](ROLLBACK.md) y [operación](DEPLOYMENT.md). La rama ops/release-evidence-20261214 solo cambia documentación y el verificador para consultar directamente /signup. No requiere desplegar otro Worker.

Se activaron el lector aislado, las preferencias de privacidad, el control de adjuntos, los avisos de riesgo y la gestión de sesiones. Se conservan el inicio de sesión nativo y el transporte existente. OIDC, registro público, SMTP2GO, entrega interna y Turnstile continúan apagados. Revisar los requisitos de cada activación en TENANT-SIGNUP.md, SMTP2GO-TRANSPORT.md e INTERNAL-MAIL.md. La entrega interna deshabilitada evita cambiar el comportamiento de mensajes con destinatarios mixtos. No se han probado envíos reales, recepción de extremo a extremo ni acceso privado de producción. Pendientes copia periódica con retención aprobada, aislamiento entre proveedores, prueba de recuperación operativa completa, MFA, antivirus, proxy seguro y las demás fases. No se declara terminada la versión 2.0.

## Integración de identidad, IA y cifrado · 14 diciembre 2026

[PR 29](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/pull/29) en feat/mail-mfa-ai-openpgp-20261214. Base main 2092410, evidencia anterior 8d4f799 y candidato c5edf59. La versión observada en producción siguió siendo d96c939e-9e43-41c3-82c2-fce8e9600122 al 100%, con nueve migraciones. Aeris confirmó HTTP 200 en /health desde Astraea. No se enviaron correos externos ni se modificaron buzones de producción.

La autenticación dependía de la contraseña y no existía un segundo paso verificable. src/auth.ts, src/passkeys.ts y src/account-sessions.ts añaden desafíos, control al emitir sesiones y eventos. La migración 0010 se aplicó únicamente en pruebas. src/intelligence.ts y src/index.ts incorporan resúmenes bajo consentimiento con límite atómico en D1. public/protection.js, public/app.js e index.html incorporan los controles, OpenPGP.js bajo demanda y las restricciones de adjuntos de src/outbound.ts. Revisar SECURITY.md, TEST-REPORT.md, DEPLOYMENT.md y ROLLBACK.md antes de continuar.

La activación de IA queda pendiente de verificación de consumo y prueba real con datos sintéticos. No hay binding activo ni inferencia facturable. La promoción requiere volver a comprobar Git, CI, Workers Builds, la recuperación de D1 actualizada y la contingencia de acceso compatible con MFA antes de migrar producción. No fusionar como cambio puramente documental. La rama incorpora código operativo.

Último estado verificado a las 14:12 UTC. El ensayo de WebAuthn y OpenPGP en staging remoto terminó correctamente con autenticador virtual. Se retiró el acceso temporal y se confirmó la limpieza en D1. La versión de staging al cierre fue 949b748c-9929-4e6f-9eb5-0c02028f608d. Ver TEST-REPORT.md para el transporte usado y los límites del ensayo. La verificación de producción sigue pendiente para estas funciones.

## Asistente de Mail · 14 de diciembre

Continuación del PR 29 sobre 53dc7c7. public/assistant.js añade el diálogo conversacional al listado y al lector. public/app.js conecta el buscador, la selección, las respuestas y el envío existente. src/intelligence.ts incorpora tareas y respuestas con GPT-OSS 20B de Workers AI en lugar de Granite. Se confirmó el identificador en el catálogo de Cloudflare. El modo local funciona con la IA apagada. La consulta de suscripciones siguió devolviendo HTTP 403. El modelo no recibió datos y el binding de producción continúa ausente.

No hay migraciones adicionales a 0010. El Worker de producción observado sigue en d96c939e-9e43-41c3-82c2-fce8e9600122. Para retirar el asistente revertir únicamente el commit del asistente y conservar las protecciones de autenticación de c5edf59. Repetir CI, validar el modelo en staging con datos sintéticos cuando se confirme el presupuesto y seguir DEPLOYMENT.md y ROLLBACK.md antes de promover.

## Producción · 14 diciembre 2026, 15:01 UTC

[PR 29](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/pull/29) fusionado en e396bc029cff3114dbecea05c9458c269e3cadcd, árbol igual a c9411d5. Antes de promover se detectaron cambios concurrentes. La versión eac69ae7-d075-41c1-8ef9-c31b7689f630 tenía el runtime de 2092410 y cuatro secretos. La versión posterior 34c782b3-a086-4a83-924c-c7cb9fa0e516 no contenía todos los bindings. La intervención externa devolvió el tráfico al 100% a eac69ae7. Se usó la [herencia por versión de Cloudflare](https://developers.cloudflare.com/workers/observability/errors/) para preparar 50d581e7-ef7e-4b98-ab9d-91ad795dc16b sin tráfico. Se cotejaron configuración, módulos, archivos y bindings con la versión activa sin leer valores de secretos. No desplegar la versión incompleta.

Tras respaldo y verificación se aplicó 0010 en producción. Workers Builds publicó 80a84a3f-79ab-4d15-9161-24c3146a15ea al 100%. MFA voluntario, OpenPGP con frase compartida y asistente local disponibles en el código publicado. La inferencia permanece sin binding. Mail Engine no está habilitado en este código. El PR 28 es independiente. SMTP2GO sigue apagado por falta de confirmación de uso para correo entre usuarios y ausencia de credencial de envío en el Worker. No se cambiaron transportes, planes ni reglas de correo.

## Productividad · siguiente candidato

0011_mail_organization.sql agrega dos marcas compartidas por buzón e índices parciales. Archivo oculta de Recibidos o Enviados sin modificar cuerpo ni dirección. Destacados combina mensajes de ambas direcciones e incluye archivados. Spam y papelera mantienen las marcas ocultas hasta restaurar. El lector, la selección múltiple y el asistente usan la misma operación autorizada. Los usuarios de solo lectura pueden ver las carpetas. Ejemplo de búsqueda en la carpeta activa `de:ejemplo.org asunto:"informe mensual" con:adjuntos es:no-leído es:destacado`. Los términos libres consultan remitente, asunto y fragmento. Los límites de página y de 500 identificadores por operación se conservan.

## Producción · 14 diciembre 2026 a las 15:08 UTC

Este punto sustituye el estado de candidato de organización. [PR 30](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/pull/30) integrado en main a10b75fa18c1c029a7f13f484d64a13dda940dc3 con el árbol de 5fe7f9d. [CI de main](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49317627891) aprobado. Workers Builds publicó 27f5ea3f-0977-416b-bc58-9849bc755982 al 100% tras verificar la copia incremental y aplicar 0011. Versión anterior 80a84a3f-79ab-4d15-9161-24c3146a15ea. Conservar marcas al revertir. Ver TEST-REPORT.md y ROLLBACK.md. La rama ops/mail-recovery-checks-20261214 solo agrega evidencia y el verificador de cortes privados. No requiere otra publicación de runtime.

Continuar con la validación del transporte de correo interpersonal, cuota agregada de Workers AI y política de tratamiento de datos. SMTP2GO sigue sin activar. No habilitar gasto ni hacer envíos externos de prueba sin autorización específica. Para productividad siguen pendientes borradores persistentes y autoguardado, con especial cuidado de no guardar en claro un mensaje destinado a cifrado. Faltan la política de retención, programación automática de copias y prueba de recuperación completa. Revisar por separado el PR 28, la disponibilidad de Hermes y la concurrencia de cambios del Worker. No convertir el Gateway en servidor de inferencia ni en dependencia del correo.

## 2026-12-14 · Acceso administrado por dominio

Base 88b911c, Worker observado f3cae2d8-c2ef-400e-a7c2-1e91c35a5fba al 100 %. El formulario ignoraba mailDomains y las altas administrativas exigían un nombre global. Cambios en public/index.html, public/app.js, src/{auth,domains,index,admin}.ts. Misma política en login y recuperación. El contador de intentos se comparte por login canónico. Sin tablas, recursos, inferencias ni credenciales nuevas. Mantener el método independiente para cuentas anteriores. Ver KEYCLOAK-SSO.md.

SSO deshabilitado, sin secreto OIDC en Worker ni vínculos en D1 al iniciar. Descubrimiento público con issuer esperado, S256 y dos claves JWKS visibles desde la terminal de trabajo. Otra solicitud por Aeris recibió 403. No se validaron el intercambio de código ni el cliente confidencial. No publicar registro abierto ni asumir que un dominio de acceso verifica la entrega de correo.

Pruebas en test/{admin,auth}.integration.test.ts y scripts/test-protection.mjs. Consultar CI del PR para los resultados del candidato. Ante fallos de acceso, MFA o selección de cuenta, volver a la versión estable anterior y verificar /health, /api/auth/config y sesión sintética. No revertir D1. Las cuentas creadas por dominio pueden seguir usando el correo completo.

Publicado y verificado el acceso por dominio en c8bdea4, Worker a5b44de2-bc4b-420e-b06b-84a88839f1f9. Ver TEST-REPORT.md. Pendiente SSO con vinculación explícita y usuario sintético, política de registro y administración delegada. Sin acceso operativo de 1Password en la sesión y consulta a Hermes fuera del alcance autorizado por Aeris. No modificar permisos MCP.

## 2026-12-15 · Vinculación OIDC voluntaria

Base 2c1719f, versión previa 4194d58c-cd97-4ce4-bff4-e27ef33b3722. Faltaba vincular las cuentas administradas. src/oidc-link.ts, oidc.ts, auth.ts, index.ts y account-sessions.ts añaden la operación autenticada y el control al emitir sesión. public/index.html y app.js muestran el estado en Sesiones y actividad. Sin migraciones, altas públicas, cambios de permisos ni nuevos servicios. Una lectura adicional del estado al consultar sesiones. No se midió latencia sostenida. Ver KEYCLOAK-SSO.md. Ante regresiones de acceso volver a la versión previa si sigue siendo el último despliegue estable y mantener OIDC desactivado. No eliminar vínculos en bloque.

## 2026-12-15 · Registro individual en ambos dominios

Base a76230b con el piloto de imágenes integrado por el PR 35 y vinculación OIDC del PR 38. El registro solo aparecía con OIDC habilitado. El PR 39 introduce alta pública nativa independiente. Véanse TENANT-SIGNUP.md, TEST-REPORT.md y COSTS.md. Sin migraciones. Cambios en src/native-signup.ts, auth.ts, index.ts, tenant-signup.ts, individual-quota.ts, inbound.ts, internal-mail.ts y outbound.ts, configuración de Wrangler, public, scripts y test. El piloto y SSO conservan sus flags. Turnstile nuevo y exclusivo de Mail, sin reemplazar credenciales. Worker anterior fb322317-95be-4747-b7bd-5711dd0fd84c. Tras aprovisionar la clave f5f78dbf-3957-4ba4-868b-2a4cd210e6ca conservó el mismo bundle y los 41 recursos. Para pausar altas usar el interruptor documentado y conservar los buzones.

## 2026-12-16 · Entrega entre cuentas y cuota individual

Base bd358c6, Worker 11adb5bd-539d-4680-b18a-a61dcb83363f al 100 %. Ambos dominios tenían catch-all hacia webmail-relnets, sin desvíos activos observados. Cuatro buzones activos con miembros y 13 migraciones. Se consultaron agregados sin leer contenido privado.

Las cuentas administradas dependían del transporte externo para responder a cuentas individuales. Se activa INTERNAL_MAIL_ENABLED en wrangler.jsonc y se reutiliza el flujo interno de src/internal-mail.ts. Se comprueban los permisos al confirmar y se eliminan direcciones de la auditoría de envío. Destinos mixtos requieren dos mensajes. El envío a proveedores externos continúa restringido para cuentas públicas.

La lectura previa de cuota dejaba una carrera entre entregas. src/individual-quota.ts, outbound.ts e inbound.ts añaden validación atómica en D1 y conservan objetos ante una confirmación ambigua. messages.ts y auth.ts exponen capacidad y dominios a la interfaz. public/app.js reutiliza los contadores de la lista y evita una petición duplicada al cargar, actualizar o cambiar de buzón. Los contadores suman tamaños lógicos. La comprobación final añade lectura de D1 y cada copia requiere objetos R2 independientes. Sin migraciones, productos ni facturación nueva. Vigilar latencia, escrituras y objetos huérfanos. Procedimiento en INTERNAL-MAIL.md.

Publicado y verificado el 16 de diciembre de 2026. El PR 40 integró fe1d3bf en 9006772. Worker 5fc6be7c-4f05-4e21-99c7-0faa5e08a63f al 100 %. Ver TEST-REPORT.md. Si se necesita revertir, confirmar primero que sigue activa esa versión y que no hay otro despliegue en curso. Pendientes la prueba autenticada en producción con buzones de ensayo, la reconciliación de objetos R2 y la validación comercial y técnica para envío externo de cuentas públicas.

## 2026-12-16 · Navegación de acceso, marca de Mail y límites de envío

Base 0e9dd44, con las evidencias del PR 41. Worker previo a4078bef-370f-4bef-8646-fa3440220c9a al 100 %. El PR 42 sobre imágenes seguía en borrador. La combinación simulada con 3447626 se resolvió sin conflictos. Volver a comprobar el estado antes de integrar.

- 282c1d8. El registro aparecía al final del formulario. La cabecera compartida ofrece Sign in y Sign up con indicador de página actual y formularios en español. Los enlaces de salida se ocultan al guardar los códigos de recuperación. public/brand/mail.svg, mail-flight.svg y entry.css definen la identidad de Mail. Regenerar favicon.ico y mail-touch.png con node scripts/build-mail-icons.mjs. La fuente Inter Latin se sirve desde Mail con su licencia, sin CDN.
- 30899c0. El diagnóstico administrativo SMTP2GO muestra los dominios autorizados en configuración local y el margen estimado con los topes de 24 h, 31 días y reserva del proveedor. Solo consulta contadores agregados. No valida el permiso comercial ni habilita transporte. El alta pública mantiene entrega interna. Sin correos reales. Pendiente confirmar el uso multiusuario con el proveedor y las condiciones de los dominios antes de abrirlo.
- 57b15e6. A petición del titular se reduce el mínimo de contraseña nativa de 12 a 6 caracteres. Registro, configuración, recuperación, cambio y API pública comparten los mismos límites. No se reescriben contraseñas existentes. El mínimo aumenta el riesgo de adivinación. Se recomienda una frase única de al menos 15 caracteres y MFA. La frase de cifrado, el SSO independiente, el hash y los límites de intentos mantienen sus propias reglas.

Sin migración, nuevas suscripciones ni cambios de permisos. Coste adicional de servir recursos estáticos y una lectura D1 agregada por diagnóstico autorizado con credencial configurada. Ante fallos de acceso, versiones inconsistentes o errores de recuperación, comprobar primero la versión activa y concurrencia. Revertir a la anterior y verificar salud, acceso y registro. Revertir el mínimo solo afecta contraseñas nuevas. Las ya aceptadas siguen verificándose con su hash.

Cierre verificado del [PR 43](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/pull/43) en f076584. Worker 4b1b48d7-dd80-4f1a-8a90-a20def1bafc3 al 100 %. La versión previa es a4078bef-370f-4bef-8646-fa3440220c9a. Ver TEST-REPORT.md para resultados y límites. El borrador 42 sigue separado y era compatible al cierre. Revisar de nuevo antes de integrarlo. No se activó SMTP2GO ni se alteraron reglas de entrega. [Cloudflare](https://developers.cloudflare.com/email-service/) limita el envío gratuito a destinos verificados y [SMTP2GO](https://www.smtp2go.com/terms/) exige una relación permitida con el destinatario. No se ha confirmado una vía apta para correo personal abierto.

## 18 de diciembre de 2026 · Integración de Mail Connect

Sobre main 9f0493b y Worker ebf81cf6-7fb1-4490-b53a-9d55692e14ff, el único trabajo remoto fuera de main era d66b966 del PR #44. La integración conserva el commit original. Incluye exportación EML de texto, límites por archivo y protección ante respuestas a identidades importadas en el lector, el asistente y la API. Ver MAIL-CONNECT.md para límites, pausa y reversión. La migración 0014 es aditiva y se aplicó primero a staging aislado. La publicación y la versión efectiva deben contrastarse con el PR de integración y la API de Cloudflare. No se cambia el proveedor de envío ni se configura reenvío externo. Pendientes la transferencia masiva, el presupuesto para mayor volumen y la validación independiente de la ruta SMTP externa.

## 18 de diciembre · PR #46 sobre 0f4c764

El editor anterior perdía el texto al cerrar. Ahora permite activar un borrador local por redacción, cifrado en el navegador con OpenPGP.js, con reanudación desde Carpetas → Borradores. El autoguardado espera 1,4 segundos tras editar y compara revisiones antes de sobrescribir. Ver PRIVACY.md. El servidor conserva la misma idempotencia de envío.

La búsqueda incorpora Para/CC, leído, importado y fechas UTC desde inclusive y antes exclusiva. El lector muestra hasta ocho mensajes anteriores para referencias de nuevas entradas MIME. La consulta usa el buzón y su identificador, omite spam, papelera e importaciones. Las cabeceras son indicios falsificables. No hay agrupación bidireccional ni reconstrucción del histórico. Se añadió el vencimiento estimado por inactividad en las sesiones del titular.

Administración muestra configuración y contadores agregados de SMTP2GO y Workers AI. No hay cambios de facturación, permisos, proveedores, migraciones ni procesos nuevos. El consumo adicional corresponde al cifrado y almacenamiento del navegador, una consulta acotada para mensajes con referencias y contadores en el resumen administrativo. No se ha medido carga sostenida.

El Worker previo 390884fa-fc55-43e4-9e05-035c451edd64 admite los cuerpos con el nuevo campo opcional. Ante fallos de lectura, aislamiento o autenticación, verificar el despliegue actual y revertir al anterior si sigue siendo compatible. Preservar IndexedDB para reanudar borradores con un cliente compatible. Verificar la versión publicada y los resultados vigentes en el PR #46.

## 18 de diciembre · PR #48

Base 60c3ffc y Worker fb596b94-b46c-417f-8acc-2296dc34be42. Sin migraciones, sin cambios de DNS, credenciales ni planes. El PR #47 modifica el alta de usuarios por separado. Consultar su estado antes de integrar cambios relacionados con envío.

SMTP2GO procesa envíos externos confirmados de cuentas gestionadas. Workers AI usa MAIL_AI y GPT-OSS 20B con consentimiento por operación. Se acepta la respuesta estructurada directa o una única opción finalizada con stop. Nunca se muestra razonamiento ni se ejecutan herramientas. La reserva en D1 abarca a todos los usuarios de Mail, tres solicitudes por usuario y seis totales por día UTC, también en fallos. Esa cifra es un límite de solicitudes de Mail. El consumo de otras aplicaciones comparte el presupuesto de Cloudflare y puede impedir inferencias. No hay garantía de capacidad restante. Ver [precios](https://developers.cloudflare.com/workers-ai/platform/pricing/) antes de modificar el plan o los límites. El asistente local sigue disponible. Los tests usan configuración aislada sin binding remoto ni selección SMTP2GO. El traslado IMAP/POP se ejecuta solo por el usuario y entrega EML al importador existente. Ver MAIL-CONNECT.md y SMTP2GO-TRANSPORT.md.

Reversión si aparecen entregas ambiguas, consumo anómalo, errores de privacidad o regresión de autenticación. Comprobar versiones concurrentes y restaurar el Worker anterior compatible sin tocar D1/R2. Para pausar únicamente la inferencia cambiar MAIL_SUMMARY_ENABLED a false. Revisar los pendientes de salida sin reenviar.
