# RelNets Mail Connect — primera fase

La interfaz Mi cuenta → Transferir correo guía el reenvío en Gmail, Outlook e iCloud. El titular debe activar la regla en el proveedor original, confirmar el destino cuando proceda y conservar copia. No se cambia DNS, no se solicita contraseña de terceros, no se modifica el buzón de origen ni se promete sincronización.

## Importación de archivos EML

El propietario de un buzón activo puede importar un EML a Archivados. El POST autenticado usa el CSRF existente y el tipo message/rfc822 con cuerpo acotado a 2 MiB. La migración 0014 crea contadores independientes del borrado del correo. Límites: 10 intentos diarios UTC por usuario, 40 globales; 16 adjuntos por mensaje; 128 MiB de bytes EML originales acumulados en mensajes importados, con validación atómica en D1. La cuota individual de 20 MiB también se conserva. Los bytes lógicos no equivalen al consumo físico de R2: se guardan originales, cuerpos y adjuntos. Vigilar uso real de R2 y no ampliar cuotas sin confirmar presupuesto. No crea cuentas externas, no envía correo, no consume cuota SMTP2GO ni invoca IA. El archivo original no se elimina.

Los mensajes quedan leídos y archivados. El identificador import-sha256 deduplica archivos de bytes idénticos en el mismo buzón; no asegura deduplicación frente a correos recibidos por SMTP ni distintas exportaciones. source_key distingue el origen y la interfaz marca el contenido como importado, no autenticado. Se conserva la fecha declarada del EML en el cuerpo y el instante de importación en received_at para los controles y orden. Los destinatarios visibles se conservan, no se usa Reply-To ni Bcc para nuevos envíos. No se restaura el estado original de lectura, etiquetas, carpetas ni identidad SMTP. El lector mantiene sus protecciones y los adjuntos pasan por el flujo de descarga existente. No afirmar que los archivos fueron escaneados si el antivirus sigue deshabilitado.

## Fases posteriores

MBOX, PST y migración masiva requieren procesamiento incremental, estimación previa de volumen, reanudación, correspondencia de carpetas y controles de almacenamiento. La sincronización OAuth/IMAP es una etapa separada: permisos mínimos, secretos cifrados, revocación y política del proveedor. Para un dominio propio, verificar propiedad, respaldo, MX/DKIM/SPF/DMARC y transición reversible antes de cambiar DNS.

## Despliegue

Candidato separado del trabajo de SMTP2GO en curso. Ejecutar CI y comprobar navegador a 390/1280 px. Aplicar 0014 primero en staging; comprobar que el recurso D1 y R2 sean sintéticos. Solo después de revisar presupuesto y permisos, aplicar migración de producción y desplegar el código aprobado. No aplicar una migración destructiva al revertir. Mantener tabla y objetos importados; conservar la advertencia de procedencia si se revierte la interfaz. No cambiar MX, enviar correo de prueba real ni configurar reenvío sin autorización del titular.

## Controles de integración del 18 de diciembre

El lector y el asistente bloquean respuestas a copias importadas. La API también rechaza la sugerencia de respuesta antes de invocar Workers AI. El límite horario de recepción excluye las copias, mientras que la cuota de almacenamiento las incluye. Se rechazan cuerpos procesados cuyo JSON supere 4 MiB y adjuntos que en conjunto excedan 2 MiB. Para suspender la entrada de nuevos archivos publicar el Worker con MAIL_IMPORT_PAUSED=true y verificar el rechazo 503 en un entorno sintético. Las copias previas conservan su procedencia y siguen siendo legibles. La versión anterior a 0014 desconoce esa procedencia. Si hay importaciones, preferir la pausa y una corrección compatible antes de volver al lector antiguo. Conservar la tabla, D1 y R2.

### Exportar texto

El propietario puede descargar una copia EML desde el lector con confirmación cuando el texto está disponible y completo. El navegador genera un archivo nuevo con asunto, fecha, remitente, direcciones visibles simples y texto UTF-8. Omite HTML, adjuntos, CCO, Reply-To y cabeceras de autenticación. Usa archivo@relnets.invalid cuando no puede representar el remitente como dirección simple. El texto puede contener información privada. El archivo no conserva firmas ni garantiza autenticidad. La codificación base64 puede superar el límite de reimportación. Para conservar el original o restaurar un buzón usar el procedimiento de respaldo.

## Traslado local por IMAP y POP · PR #48

El titular descarga relnets-transfer.py desde Mi cuenta → Transferir correo y lo ejecuta con Python 3.10 o posterior en una carpeta privada de su equipo. Usar `python3 -I relnets-transfer.py` o `py -I relnets-transfer.py`. IMAP usa TLS en 993 para Gmail e iCloud, abre INBOX en modo de lectura y solicita BODY.PEEK. POP usa TLS en 995 para Gmail, comprueba tamaño y no solicita eliminación. En Gmail comprobar primero que POP conserva el original. El proveedor puede cambiar el estado de un mensaje recuperado por POP. Solo se aceptan servidores predefinidos y la contraseña de aplicación se lee desde un terminal sin eco. No se solicitan contraseñas en el sitio. Revocar la contraseña de aplicación después del traslado.

El programa copia hasta diez posiciones de la bandeja en una carpeta local nueva sin cifrar, con archivos exclusivos y modo 0600 en POSIX. El desplazamiento inicial permite continuar, pero los índices del servidor pueden cambiar. Se omiten elementos vacíos o mayores de 2 MiB. La numeración POP solo comprende mensajes disponibles para POP. Sin sincronización automática, OAuth, otras carpetas ni conservación de etiquetas. Si el proveedor no admite contraseñas de aplicación, usar la exportación EML oficial.

Seleccionar las copias EML en Mail Connect y comprobar el buzón destino antes de importar. La subida secuencial se detiene ante el primer fallo y muestra el progreso. Revisar Archivados y seleccionar únicamente los pendientes. Los duplicados también cuentan contra el límite de intentos. Proteger la carpeta local como cualquier copia de correo privado.

Referencias de [Gmail](https://support.google.com/mail/answer/7104828) y [iCloud](https://support.apple.com/en-us/102525).
