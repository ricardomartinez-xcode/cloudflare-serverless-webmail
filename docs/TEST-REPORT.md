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

## Segunda entrega del PR 24

| Prueba | Resultado local | Límite |
|---|---|---|
| npm test | 42/42 en siete archivos | Cuatro pruebas adicionales. El Worker recibió un MIME sintético dos veces, almacenó un mensaje y entregó el PNG a una sesión de solo lectura. Tras revocar membresía devolvió 403. |
| Autorización y formatos | Anónimo 401, otro mensaje 404, usuario o administrador externo 403, contenido incoherente, tamaño incorrecto o disposición no válida 415 | Validación de firma y MIME para vista CID. PNG ejercitado de extremo a extremo en el Worker. |
| Chromium en 390 y 1280 px | Dos imágenes decodificadas con un solo GET simulado. Sin tráfico externo. Se excluyeron CID ausentes, ambiguos, mal codificados y sobredimensionados | Red interceptada. La prueba de navegador es independiente del ensayo MIME. |
| npm run test:staging | Migraciones en dos estados nuevos. Copia dañada rechazada. Dos filas y tres objetos verificados, incluidas referencias y metadatos. Sesión anónima denegada en tres rutas. Login visible y scripts cargados en ambas anchuras | Solo simulación local de un mensaje. Sin validación del respaldo de producción. |
| typecheck, check:ui, check:secrets, deploy:dry-run | Correctos. Worker 241.68 KiB, gzip 55.07 KiB | Incremento de 0.65 KiB gzip frente a la primera entrega. No mide consumo en producción. |

## Tercera entrega · adjuntos

- La combinación local inicial de 46670b4 con 7731eb3, sin fusionar ramas, pasó 48 pruebas, TypeScript, Chromium a 390 y 1280 px, staging, recuperación sintética y dry-run. OIDC usó respuestas simuladas.
- 6cf09d2 por separado pasó 48 pruebas, incluidas seis nuevas de metadatos, firmas, contenedores, continuidad del flujo binario, rechazo sin borrar R2 y bloqueo anterior a la creación del envío. También pasaron typecheck, check:ui, check:secrets y dry-run (246.30 KiB, gzip 56.72 KiB).
- Chromium local verificó tarjeta bloqueada, negativa del servidor, cancelación por extensión y descarga íntegra con un servicio simulado. Al ampliar el caso de contenedor sin extensión hubo un timeout local en la navegación inicial. Consultar la ejecución de CI del último SHA para el resultado completo. El navegador no envió correo.

### Validación posterior al cambio de adjuntos

[CI de b64e939](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49167147523) aprobó los pasos completos, incluido el reconocimiento de un comprimido sin extensión en staging. La copia combinada del código 6cf09d2 con 7731eb3 del PR 25 agotó el tiempo de arranque de cuatro procesos locales en paralelo. Al repetir con npm test -- --maxWorkers=1 pasaron 54/54 pruebas de nueve archivos. También pasaron TypeScript, check:ui, test-reader.mjs y test:staging a 390 y 1280 px, recuperación sintética y deploy:dry-run de la combinación (263.20 KiB, gzip 61.09 KiB).

Para reproducir, generar el árbol con git merge-tree --write-tree 6cf09d2 7731eb3 y exportarlo con git archive en un directorio nuevo, sin credenciales. Usar las dependencias del lockfile y las pruebas de DEPLOYMENT.md en modo local. No se probaron el proveedor OIDC real ni el envío a terceros. La compatibilidad verificada solo cubre estos commits.

## Cuarta entrega · perfiles de privacidad

| Control | Resultado | Alcance |
| --- | --- | --- |
| Rama ef3dc7b | 51/51 en ocho archivos con npm test -- --maxWorkers=1 | Credenciales sintéticas, dos cuentas incluyendo administrador, persistencia, CSRF y origen, límites, restaurar, rechazo de revisión obsoleta y campos extra. |
| UI 390 y 1280 px | Correcta | En staging local se usa el HTML y CSS de la aplicación con respuestas de cuenta simuladas. Apertura y cierre con Escape, elección, guardado, restauración, fallo temporal con texto primero y conflicto 409. |
| Privacidad del lector | Correcta | Dominio omitido excluido del documento y de la CSP, un solo destino permitido tras aceptación, enlace original conservado, opción sin parámetros restringida y sandbox intacto en los tres perfiles. Red interceptada. |
| Staging y recuperación | Correctos | D1 y R2 simulados. El bloqueo de service workers inyectado por Playwright provocaba errores en el iframe. Se verificó la ausencia de registros en el contexto limpio sin cambiar los permisos del iframe. Se corrigió la codificación UTF-8 de la página sintética. |
| TypeScript, check:ui, check:secrets y dry-run | Correctos | Worker 248.84 KiB y gzip 57.45 KiB. Incremento de 0.73 KiB gzip desde la entrega anterior. |
| Combinación aislada ef3dc7b y 7731eb3 | 57/57 en nueve archivos, TypeScript, lector, staging y dry-run correctos | Bundle 265.74 KiB, gzip 61.82 KiB. Sin merge ni OIDC real. |
| Orden SQL | Correcto | SQLite local en memoria con 0001 a 0006 más 0007 y 0008 en ambos órdenes. integrity_check correcto y foreign_key_check sin errores. No valida una migración remota. |

## Sesiones y actividad · 14 diciembre 2026

| Verificación | Resultado | Evidencia y límites |
| --- | --- | --- |
| Rama 18fcc18 | 55/55 en ocho archivos con un proceso, incluidas 14 de autenticación | Aislamiento por titular, vigencia, exclusión del acceso actual, CSRF, auditoría y minimización de datos con cuentas sintéticas. |
| Lector y staging locales | Pasaron a 390 y 1280 px | Recuperación sintética D1/R2. Panel con API simulada, cancelar y confirmar cierre y actualizar. Primer intento agotó el tiempo al cerrar el diálogo. Se añadió espera explícita del cierre y se repitió la prueba. |
| TypeScript, check:ui, check:secrets y dry-run | Pasaron | 252.49 KiB, gzip 59.73 KiB (+2.28 KiB). Sin medición de latencia real. |
| Árbol temporal de 18fcc18 con 7731eb3 | 61/61 en nueve archivos, TypeScript, check:ui, lector, staging y dry-run correctos | 269.45 KiB, gzip 64.11 KiB. Sin fusionar ramas ni autenticar contra el proveedor real. |
| Disponibilidad pública | Sin respuesta HTTP desde Astraea y Hermes | node scripts/check-public-health.mjs también falló localmente en ambas rutas. En CI se emite una advertencia independiente si falla. Una portada HTML y un JSON de salud válidos no verifican buzones ni entrega. |

El [primer CI de 37f3fd0](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49206374737) detectó TypeError después de la vista de 390 px. La prueba de adjuntos retiraba el DOM de la aplicación cuando aún podía ejecutarse el manejador de cierre que consulta recent-security. La traza original solo registraba el tipo de error. Se conserva el DOM, se espera el evento close y se registra la posición del error sin su contenido. Dos repeticiones locales consecutivas correctas en ambos tamaños. La sonda HTTPS pasó seis escenarios simulados en una ejecución manual con fetch sustituido, incluidos redirección, servicio distinto, JSON inválido, tipo de portada incorrecto y fallo de red.

## Enlaces y respuestas · e1fbd4c

| Prueba local | Resultado | Alcance |
| --- | --- | --- |
| Chromium 390 y 1280 px, test-reader | Pasó | HTML con caracteres invisibles y dominio engañoso, repetición de acortadores, IP, IDN, dominio coincidente, texto de script descartado y cambio de dirección dentro del dominio. Confirmación sin consulta firmada, URL conservada, red interceptada. |
| Staging 390 y 1280 px | Pasó | Recuperación sintética, aceptación y cancelación de Reply-To, destinatario correcto, bloqueo de destinatarios ambiguos y botón oculto en solo lectura. Datos de cuenta y mensajes simulados, sin envío. |
| Vitest, TypeScript, check:ui y check:secrets | Pasaron | 55/55 en ocho archivos con un proceso. Sin prueba real de entregabilidad ni medición de precisión. |
| Dry-run | Pasó | Worker 252.49 KiB y gzip 59.73 KiB, sin variación. Los cambios del navegador son assets separados. Sin medición de latencia. |
| Árbol temporal e5a462d con e1fbd4c y 803d907 | Pasó | TypeScript, lector y staging a ambos tamaños, 61/61 en nueve archivos. Sin merge ni autenticación federada real. |

## Reconciliación de producción · 14 diciembre 2026

| Comprobación | Resultado | Evidencia y límites |
| --- | --- | --- |
| Compilación de bb8ffa5 | Coincide | git archive, npm ci sin scripts, Node 24.15.0 y Wrangler 4.111.0 en directorio aislado. Dry-run de 246324 bytes, gzip 54.61 KiB. SHA-256 065cfd85d8364dd33b5b0e6608c523b1323a8ff4039b961c50ed94e93d77664f para el módulo local y remoto. |
| Versión 5d2341f9 | Estable | Última versión y activa al 100% con el mismo despliegue antes y después. Coinciden runtime, bindings revisados, variables, presencia de secretos requeridos, tareas y observabilidad declarada. No se validó el valor de ningún secreto. |
| Archivos de bb8ffa5 | 27/28 idénticos | La primera comprobación con cliente genérico no validó archivos, con 403 observado para app.js. Con identificación explícita del verificador, solo difiere index.html. La portada pasa de 25179 a 25546 bytes. Una etiqueta adicional de static.cloudflareinsights.com y su salto de línea explican los 367 bytes. La respuesta conserva script-src limitado al propio origen y challenges.cloudflare.com. No se comprobó ejecución de analítica. |
| Pruebas sin red | 6/6 | python3 -B scripts/test_verify_release.py. Módulo alterado o extra, versión equivocada o dividida, desvíos de configuración, archivos transformados, fallo de lectura y redirecciones. check:secrets correcto. |
| Recuperación | Parcial | D1 devolvió un marcador en la consulta de solo lectura. Sin restauración real ni verificación de R2. |

## Recuperación y aislamiento tras el reinicio · 60f2531

| Prueba | Resultado local | Evidencia y límites |
| --- | --- | --- |
| Configuración local y migraciones | Pasó | Dos estados de Wrangler independientes con remote desactivado. Solo cuentas sintéticas en mailbox.test. |
| Integridad de la copia | Pasó | Se rechazaron la ausencia de mapeo de buzón, un objeto omitido, corrupción binaria, cambio de buzón, asunto o MIME y sustitución de bytes con hash de objeto recalculado. La huella del conjunto se conserva en memoria. |
| Fallos parciales | Pasó | Con almacén en memoria se interrumpió la segunda escritura y se corrompieron bytes durante otra copia. Ambas dejaron cero mensajes y adjuntos en D1. Se rechazó reintentar sobre objetos parciales o mensajes ya restaurados. |
| D1 y R2 simulados | Pasó | Dos filas, tres objetos releídos, foreign_key_check sin errores, quick_check correcto. El primer intento con integrity_check recibió SQLITE_AUTH. Se cambió a [quick_check admitido por D1](https://developers.cloudflare.com/d1/sql-api/sql-statements/#pragma-quick_check). |
| API del Worker local | Pasó | Dos inicios de sesión nativos en el estado restaurado, sin simular HTTP. Bandeja, búsqueda, cuerpo, descarga e imagen CID disponibles para el titular y 403 para el segundo usuario. Su bandeja propia permaneció vacía. Verificación no-store y comparación SHA-256 de ambas descargas. |
| Chromium a 390 y 1280 px | Pasó | El ensayo posterior de interfaz conserva sus propias respuestas simuladas. No envía correo. |

No se ensayó la recuperación de cuentas, credenciales, correo histórico ni adjuntos reales. Una copia de este tamaño no mide el RTO de producción.

El árbol temporal f31b664 con 60f2531 y a49f6cf pasó el mismo ensayo de staging y 61/61 pruebas de Vitest en nueve archivos. Sin fusionar ramas ni usar el proveedor real de identidad.

## Producción 2092410 · 14 diciembre 2026

| Control | Resultado verificado | Límites |
| --- | --- | --- |
| [CI del candidato](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49252660613) y [CI de main](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49252945927) | Cada uno pasó 69 pruebas de aplicación, 6 del verificador, tipos, navegador, restauración local sintética, migraciones locales, búsqueda de secretos y dry-run | npm audit --omit=dev mostró cero avisos en el lockfile usado. No implica ausencia de problemas en dependencias de desarrollo. |
| Staging remoto | Migraciones 0001 a 0009, puerta cerrada sin autorización, comprobación de objeto de 32 bytes, seis archivos comparados, salud, envío bloqueado, inicio de sesión sintético, sesiones y privacidad correctos | Se repitió después del cambio en entrega interna. No utiliza producción. Endpoint temporal desactivado. |
| Respaldo real | 1 034 objetos, 30 659 852 bytes originales, 11 lotes releídos. Integridad y claves foráneas de la exportación D1 correctas, 1 032 referencias distintas resueltas y cero ausentes. Se ensayó el esquema nuevo en memoria | Sin copia privada en staging. No se restauraron sesiones ni se inició la aplicación con esos datos. |
| Migración real | 0007, 0008 y 0009 aplicadas con Wrangler en la D1 de producción. quick_check correcto, cero errores de claves foráneas | Las tres migraciones son aditivas. No se borraron mensajes. |
| Worker de producción | 278.66 KiB, gzip 66.41 KiB. SHA-256 f91528e7daac0893812b8803515bbe8ec5c96a5bdf3d9f992c85c1aec6a3269e idéntico al dry-run. Configuración revisada, crons, bindings, variables y despliegue estable | +11.80 KiB gzip frente al módulo de bb8ffa5. Sin medición de rendimiento sostenido. |
| Archivos y portada | 34 de 34 idénticos. El verificador inicial obtuvo 33 porque /signup.html responde 307. Se comprobó /signup directamente y se añadieron pruebas de ruta y de rechazo de contenido incorrecto. Siete pruebas del verificador actualizado pasaron localmente | Redirecciones automáticas deshabilitadas. HTML con private, no-store, no-transform y sin la inserción previa. |
| Comprobación pública | / y /health 200. Sin sesión, mensajes, preferencias y sesiones devolvieron 401 con no-store. Chromium a 390 y 1280 px cargó acceso, DOMPurify, lector y adjuntos sin errores, solicitudes externas ni desbordamiento horizontal | No se usaron credenciales reales. MX de ambos dominios resolvieron a Cloudflare. No demuestra entrega. |

## Candidato c5edf59 · PR 29

[CI de GitHub](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49260173646) aprobado. La comprobación pública de CI apunta a la versión anterior de producción.

| Área | Evidencia | Alcance pendiente |
| --- | --- | --- |
| Worker | Vitest local 73 de 73 en diez archivos, TypeScript y siete pruebas Python del verificador aprobadas. npm audit --omit=dev sin avisos y check:secrets sin hallazgos | No se auditó exhaustivamente el código de dependencias |
| Identidad | Chromium local CTAP2 virtual, alta, revocación de otra sesión, 401 tras contraseña, acceso con clave, rescate, rechazo de reutilización y eventos. Vitest comprobó CSRF, origen, desafío sustituido, cambio de contraseña, bloqueo OIDC y trigger ante inserción antigua | Falta hardware físico, Safari y Android reales |
| Cifrado | Ida y vuelta en Chromium con texto sintético, rechazo de frase errónea, adjuntos deshabilitados, salida literal sin interpretar marcado | Se inyectó el texto protegido en el lector de prueba. Sin envío externo ni evaluación criptográfica independiente |
| IA | Pruebas con binding simulado, consentimiento, aislamiento frente a otro administrador, PGP, entrada con instrucciones, rechazo de salida activa, dos intentos concurrentes y límites por usuario y global. Dry-run del binding opcional correcto | Sin inferencia real ni medición de precisión, costo o latencia |
| Recursos | Staging local restauró dos filas y tres objetos, con acceso y aislamiento. D1 remoto aislado pasó de nueve a diez migraciones y el Worker de staging consultó R2. El bundle ordinario inicial midió 966.01 KiB y 193.52 KiB gzip | Sin benchmark sostenido ni migración en producción |

En una segunda ejecución local, scripts/test-privacy-ui.mjs comprobó a 390 y 1280 px que cancelar no genera solicitudes de resumen, que confirmar envía solo el consentimiento con el token CSRF y que se muestra la respuesta simulada. El ensayo completo npm run test:staging pasó en ambos anchos. En staging remoto se observaron inicialmente respuestas 404 y 403 y después una espera agotada durante la navegación. Con la puerta temporal se verificaron por bytes app.js, reader.js y protection.js. Estos cotejos no acreditan por sí solos el acceso con MFA.

**Resultado remoto posterior.** Se completó el flujo en Chromium con autenticador CTAP2 virtual y cuenta sintética. Para la puerta de staging se adaptó en memoria el transporte de scripts/test-protection.mjs. Se usó fetch de Node desde Playwright exclusivamente hacia el origen previsto, sin seguir redirecciones ni repetir POST, omitiendo iconos, reintentando GET 404 y esperando DOMContentLoaded. Se cotejaron los tres scripts principales en cada navegación. No se alteraron las respuestas de autenticación. OpenPGP aceptó la frase correcta y rechazó la incorrecta. El registro devolvió 202 y 200. El login con contraseña devolvió 202 y la sesión 401 hasta verificar la passkey, tras lo cual ambos endpoints devolvieron 200. Rescate correcto, factor desactivado y repetición rechazada con 403. D1 registró un alta y un rescate. La verificación final confirmó cero usuarios, factores y sesiones activos de prueba, ausencia del secreto temporal y workers.dev y previews cerrados. Versión de staging al cierre 949b748c-9929-4e6f-9eb5-0c02028f608d. No se midió entrega de correo.

## Asistente de Mail · 14 de diciembre

TypeScript, check:ui, check:secrets y las 16 pruebas del archivo de autorización pasaron. La prueba del Worker usa respuestas simuladas y verifica la lista cerrada de tareas, el rechazo de send y de reply para solo lectura, el aislamiento de administradores sin membresía y los límites concurrentes.

npm run test:staging pasó con Chromium a 390 y 1280 píxeles. Se abrió el asistente desde un mensaje, se solicitó un resumen con permiso, se preparó un borrador en varios turnos y se comprobó que no se envió antes de confirmar en el redactor. El envío se interceptó localmente y se verificaron buzón, dirección, asunto, texto y CSRF. También se verificaron cancelación de spam, confirmación de no leído, rechazo de redacción para solo lectura, búsqueda y limpieza de conversación. Sin entrega SMTP, uso del modelo real ni cuentas privadas. El ensayo remoto anterior de MFA y OpenPGP corresponde a una revisión previa al asistente.

## Publicación del 14 de diciembre de 2026 a las 15:01 UTC

[CI de main](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49315904566) aprobado. El paquete remoto aislado de staging bde57194-d685-4e78-b73f-849517c50ed2 coincidió con el dry-run, sin abrir workers.dev. No se volvió a ejecutar la prueba remota con credenciales. Se verificaron 1 034 objetos de R2, las 1 032 referencias distintas de D1, cero cambios en el inventario y 461 filas de mensajes en el corte. Tras 0010 se verificaron las tres tablas, el trigger, quick_check y las claves foráneas.

Producción 80a84a3f, módulo SHA-256 `f42504c2f06c67a60f9b7f2ad1b7472758f376b211c349d06158802f3a0a9a69`, 967.01 KiB y 193.88 KiB gzip. Coincidieron 39 de 39 archivos, variables, bindings, nombres de los cuatro secretos, crons y observabilidad. Portada y /health 200. Chromium anónimo a 390 y 1280 px comprobó la pantalla de acceso, los módulos y el ancho. Importación OpenPGP correcta. Mensajes, factor, sesiones y privacidad devolvieron 401 sin caché. Sin acceso privado real, prueba de entrega ni inferencia. No se midió el consumo de CPU en producción.

## Candidato de organización

TypeScript y 32 pruebas de autenticación y autorización aprobadas. Se amplió el caso de operaciones masivas con acceso entre buzones, solo lectura, archivado, favoritos, papelera, restauración, filtros combinados y caracteres literales. En el primer ensayo local de navegador se completaron la restauración, WebAuthn y OpenPGP. El clic de Responder en la prueba de dirección ambigua superó cinco segundos antes de llegar a los casos nuevos. Comprobar el resultado del ensayo completo en el CI del candidato.

## Producción · 14 diciembre 2026 a las 15:08 UTC

[CI del candidato 5fe7f9d](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49317063447) aprobado, incluido el ensayo de navegador con las mismas esperas. El Worker de staging c6ba9a1c-e554-4ec4-b4fd-dfc1624959ac coincidió con el paquete local y la migración 0011 se aplicó allí primero con acceso público desactivado. Verificadas 461 filas de mensajes en el corte y ninguna marca histórica activada. Comprobados quick_check, foreign_key_check, índices y registro de migración. El ensayo de recuperación de ambos cortes validó 1 034 objetos y 1 032 referencias distintas por corte.

Producción 27f5ea3f-0977-416b-bc58-9849bc755982 al 100%, módulo SHA-256 `7745bfd29f23263db500821e3d00f1844a3b6af4ea4af7e7a091bf2c6a671658`, 968.71 KiB y 194.32 KiB gzip. Los 41 archivos públicos, configuración, bindings, nombres de secretos, crons y runtime coincidieron. / y /health respondieron 200. Chromium a 390 y 1280 px comprobó la vista de acceso y sus módulos. Se comprobaron las cuatro rutas privadas sin credenciales y con no-store. Después se interceptó solo la API en el navegador con respuestas sintéticas y se abrieron Archivo, Destacados y el asistente en modo local con los archivos publicados. Sin escrituras en buzones, envío real ni inferencia. No se midió el costo operativo de los dos índices ni la latencia de búsquedas en buzones grandes.

## 2026-12-14 · Acceso por dominio en producción

PR [36](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/pull/36), 9a1240b integrado en c8bdea4. Pruebas locales focalizadas 46/46, incluidas en la cobertura del [CI del candidato](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49396876411). Vitest 86/86, motor 8/8, verificador 7/7. Staging local con datos sintéticos probó restauración, dominio, segundo factor WebAuthn y recuperación. Auditoría npm de dependencias de producción sin alertas. Dry-run 990.26 KiB, gzip 200.27 KiB. Se comprobó disponibilidad del marcador D1 Time Travel. No se restauró producción.

Cloudflare publicó automáticamente a5b44de2-bc4b-420e-b06b-84a88839f1f9 al 100 % a las 21:29 UTC. scripts/verify_release.py verificó SHA256 3df3149aa52eb7ce79c4e5ef6f376b0417a0f50599bb0e8e0823a8d6236e763e, 41/41 recursos, configuración, cron y versión estable. GET / y /health 200. Chromium en producción a 390 y 1280 px comprobó ambos dominios, navegación a recuperación y vuelta con la selección conservada, sin desbordamiento horizontal. Solo GET. Sin altas, sesiones reales, envíos, cambios de datos o activación de SSO. Sin medición de latencia sostenida.

Antes de revertir, verificar que producción sigue en esa versión. Si cambió, coordinar con el responsable del despliegue posterior. Versión previa f3cae2d8-c2ef-400e-a7c2-1e91c35a5fba. Repetir los controles públicos tras cualquier cambio.

La primera ejecución posterior a la fusión en main (49397333531) agotó el tiempo esperando el campo del diálogo OpenPGP tras entrar y abrir el redactor. La causa no quedó confirmada. En la rama de evidencia se espera el foco que openComposer programa en el siguiente cuadro, se comprueba el cuerpo sintético y se espera el diálogo antes de rellenar la frase. Así se distingue el fallo de apertura de un fallo de entrada y se evita pasar la frase al controlador de pruebas si el diálogo no está visible.

## 2026-12-15 · Vinculación OIDC

Primera ejecución local de test/oidc-link.integration.test.ts aprobada con claves efímeras y proveedor simulado. Incluye mismo correo sin vínculo, CSRF, sesión equivocada, callback repetido, dominio distinto, firma RS256, acceso posterior y desvinculación con cierre de otras sesiones. La suite del PR añade administrador, solicitud pendiente tras revocación, sesión antigua y estado visual en scripts/test-privacy-ui.mjs. Confirmar el resultado final en Actions. No se hicieron pruebas con credenciales reales. Pendiente validar el cliente de Keycloak, la política de MFA del proveedor y auth_time antes de activar SSO.

## 2026-12-15 · Registro abierto del PR 39

[CI del candidato a84b082](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49510402780) aprobó 91 pruebas de Worker en 14 archivos, 11 de Mail Engine y 7 del verificador. El ensayo de empaquetado generó 1006,87 KiB y 203,11 KiB comprimidos. La auditoría npm de dependencias de producción devolvió cero alertas. Se confirmó la existencia de un marcador D1 Time Travel y ambas rutas catch-all apuntando al Worker. No se restauró la base real.

| Prueba | Evidencia y resultado |
| --- | --- |
| Registro, contraseña y recuperación | test/native-signup.integration.test.ts aprobó el acceso por dominio y el rechazo de contraseña o código de otra cuenta, además del rechazo de un código ya usado. |
| Privacidad de los buzones | Dos altas con el mismo nombre en dominios distintos obtuvieron dos buzones diferentes. La consulta cruzada devolvió 403. |
| Conflictos y abuso | Se rechazaron origen ajeno, elevación de rol, alias, nombres reservados, desafío reutilizado y altas extra. Dos registros concurrentes de una dirección devolvieron un 201 y un 409. El primer intento local de esta prueba alcanzaba el límite de la prueba anterior. Se aislaron los contadores sintéticos. |
| Entrega y consumo | El envío interno se aceptó. Se rechazaron correo externo y una entrega sobre la cuota simulada. No se utilizaron destinatarios externos reales. |
| Interfaz | scripts/test-individual.mjs y scripts/test-staging.mjs aprobaron el flujo en Chromium a 390 y 1280 px, incluida la confirmación de códigos. Este caso simula tanto el formulario remoto como el desafío. La integración del Worker usa D1 local con Siteverify simulado. |

Pendientes de validación independiente una alta humana con un desafío real, entrega externa entrante y consumo sostenido. No almacenar en el informe direcciones de personas, contraseñas, códigos o respuestas completas del proveedor.

## 2026-12-16 · Entrega interna y almacenamiento

| Control | Resultado previo a publicación | Evidencia y límite |
| --- | --- | --- |
| Worker local, selección de autorización y registro | 38 pruebas aprobadas en 3 archivos | Entrega entre dominios, permisos revocados durante el lote, CCO, alias, reintento, contenido independiente, respuesta administrada y buzón lleno. La primera ejecución falló al esperar un contador que safeMetadata descarta. Se corrigió la expectativa sin ampliar los datos auditados. |
| D1 sintético | Incluido en las 38 | De dos lotes concurrentes de 11 MiB entra uno. Se añaden 9 MiB y se rechaza un byte más. Tamaños lógicos simulados. |
| Tipos, UI, lector, patrones de secretos | Aprobados | No cubre todos los formatos de credencial. |
| Dependencias de ejecución y dry-run | npm audit --omit=dev sin alertas, 203.63 KiB gzip | Sin migraciones nuevas. Marcador D1 Time Travel disponible. Sin restauración de producción. |
| Staging y navegador | Aprobados en CI | scripts/synthetic-recovery.mjs y scripts/test-privacy-ui.mjs prueban ida y vuelta, medidor y destinos mixtos. Sin envíos externos. |

### Cierre del PR 40

El [candidato fe1d3bf](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49689708778) y [main 9006772](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49690182774) aprobaron las mismas 94 pruebas en 14 archivos de Worker, 11 de Mail Engine y 7 del verificador. También se verificaron restauración sintética, login, mensajes en ambos sentidos con dos usuarios aislados, acceso cruzado denegado, WebAuthn, registro y UI a 390 y 1280 píxeles. Los resultados locales seleccionados son parte de esa cobertura.

Workers Builds completó el despliegue. scripts/verify_release.py confirmó la versión 5fc6be7c-4f05-4e21-99c7-0faa5e08a63f estable al 100 %, SHA-256 b884c2aea7ddb4afc205ec498c3d5d94a7a3ef798b9b0d331f677453c7486c44, 42/42 archivos públicos, configuración, recursos, nombres de secretos requeridos, observabilidad y tareas programadas. Documento de referencia para la garantía de confirmación conjunta de [lotes de D1](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch).

Pruebas públicas de solo lectura en mail.relnets.com. Inicio y /health respondieron 200. /api/messages sin sesión respondió 401 con no-store. Chromium comprobó el enlace de registro, dominios en / y /signup y ausencia de desbordamiento horizontal a 390 y 1280 píxeles. Sin alta, autenticación, lectura de cuentas ni envío real en producción. No se midieron latencias de entrega externas ni facturación.

## 2026-12-16 · Navegación, política de contraseña y SMTP2GO

Antes de publicar, Playwright Chromium con API simulada comprobó Sign in, mostrar y ocultar contraseña, recuperación, Sign up y vuelta a Sign in en 320, 390, 768, 1024 y 1366 px. Se corrigieron el texto cortado del selector y la altura del formulario móvil. Las respuestas 401 eran las consultas anónimas a la sesión. El juego de pruebas de staging incluye el indicador de página, la ocultación del menú al recibir códigos y los límites del registro.

El lote local de administración y transporte pasó 29 pruebas en cuatro archivos antes del cambio de contraseña. Ensayo de empaquetado del conjunto de cambios de 204,28 KiB comprimidos. Marcador D1 disponible y npm audit --omit=dev sin alertas. Consultar CI para el resultado conjunto. Se requieren pruebas de 5 y 6 caracteres, cambio con sesión autenticada, registro, restauración sintética y verificación del paquete tras publicar.

### Cierre del PR 43

El [CI del candidato](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49704178765) y el [CI de main](https://github.com/ricardomartinez-xcode/cloudflare-serverless-webmail/actions/runs/49704560268) pasaron con 97 pruebas del Worker en 14 archivos, 11 de Mail Engine y 7 del verificador en cada ejecución. Incluyen los límites de contraseña de cuenta, el cambio con sesión válida, la verificación de permisos del diagnóstico y los contadores rodantes. Staging superó la restauración sintética, WebAuthn, el intercambio interno con aislamiento y Chromium a 390 y 1280 px.

Workers Builds completó el despliegue de f076584. scripts/verify_release.py confirmó la versión 4b1b48d7-dd80-4f1a-8a90-a20def1bafc3 estable, el SHA-256 b9a45a3b26cb91f6f49c193f9894e75e4cb3fffc5db264997d4f76e21f02e509, los 54 archivos públicos, los recursos, las variables, los nombres de secretos necesarios, la observabilidad y las tareas programadas.

| Comprobación pública en producción | Resultado |
| --- | --- |
| Inicio y salud | HTTP 200. Buzón sin sesión 401 y no-store. |
| Acceso y registro | Chromium con Playwright a 320, 390, 768 y 1366 px. Título, menú activo, enlaces, ambos dominios, botón de contraseña, recuperación y regreso a inicio correctos. Sin errores de ejecución ni desbordamiento horizontal. Solo se observaron 401 esperados de la sesión anónima en consola. |
| Identidad | SVG, ICO, PNG y WOFF2 con respuesta 200 y tipo esperado. |
| Política | API y ocho campos de cuenta con mínimo 6 y máximo 256. La comprobación inicial también seleccionaba la confirmación de OpenPGP. Se corrigió el selector y se repitió la prueba. El secreto de cifrado sigue independiente. |

Solo lectura pública. Sin altas reales, uso de códigos privados ni envíos. No se evaluaron Safari, dispositivos físicos o aceptación real del desafío de producción. El mínimo solicitado está por debajo de las recomendaciones de [NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html). Se recomiendan frases únicas largas y MFA.

## 18 de diciembre · Preparación de Mail Connect

Se restauraron y verificaron los cortes privados 0010 y 0011 con verify_mail_backup.py. Son históricos. El inventario posterior a 0013 contenía 469 mensajes y 1050 objetos R2 (31 184 058 bytes), sin referencias ausentes en la comparación de claves. No se comprobó el contenido de todos los objetos actuales. Staging remoto recibió 0014 con D1 y R2 sintéticos separados. check:ui y git diff --check correctos.

El CI del PR de integración ejecuta scripts/test-mail-connect.mjs con datos sintéticos a 390 y 1280 px y test/authorization.integration.test.ts con D1/R2 emulados. Consultar el resultado del commit exacto antes de promover. Ninguna prueba requiere envíos reales ni importar correo privado.

## PR #46 · 18 de diciembre

La primera ejecución sobre a148fc5 pasó en GitHub Actions 50238804171. El escenario sintético de borradores comprueba formato binario, guardado tras editar, recarga, frase incorrecta, recuperación, descarte y ausencia de marcadores privados en solicitudes observadas a 390 y 1280 px. La integración amplía cobertura de fechas, CCO, cabeceras MIME entre buzones, filtros y métricas administrativas. Consultar CI del commit final en el PR. No implica pruebas sobre buzones privados ni entrega externa.

El diagnóstico de ciclo de SMTP2GO mediante Aeris devolvió 1 usado de 1000. El registro D1 de reservas SMTP2GO estaba vacío, con tres envíos aceptados históricos en mensajes. No se atribuye el uso del proveedor a este Worker. La versión previa tenía la credencial y SEND_EMAIL, SMTP2GO sin seleccionar y Workers AI sin binding. No se realizó inferencia ni se enviaron mensajes externos.

## PR #48

La prueba sintética por API de Workers AI detectó una respuesta con choices en GPT-OSS 20B. La segunda prueba, con esfuerzo de razonamiento bajo y máximo 1024 tokens, devolvió un resumen JSON válido y registró 133 tokens totales. No se procesó correo privado. Aeris consultó el ciclo y los dominios de SMTP2GO sin enviar correo. Los simuladores de IMAP y POP verifican selección de solo lectura, paginación, tamaños, recuperación y archivos sin sobrescritura. No se usaron credenciales de buzones externos. El CI de la revisión final y la evidencia del despliegue se consultan en el PR #48.
