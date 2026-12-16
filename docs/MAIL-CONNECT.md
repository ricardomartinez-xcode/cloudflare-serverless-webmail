# RelNets Mail Connect — primera fase

La interfaz Mi cuenta → Transferir correo guía el reenvío en Gmail, Outlook e iCloud. El titular debe activar la regla en el proveedor original, confirmar el destino cuando proceda y conservar copia. No se cambia DNS, no se solicita contraseña de terceros, no se modifica el buzón de origen ni se promete sincronización.

## Importación de archivos EML

El propietario de un buzón activo puede importar un EML a Archivados. El POST autenticado usa el CSRF existente y el tipo message/rfc822 con cuerpo acotado a 2 MiB. La migración 0014 crea contadores independientes del borrado del correo. Límites: 10 intentos diarios UTC por usuario, 40 globales; 16 adjuntos por mensaje; 128 MiB de bytes EML originales acumulados en mensajes importados, con validación atómica en D1. La cuota individual de 20 MiB también se conserva. Los bytes lógicos no equivalen al consumo físico de R2: se guardan originales, cuerpos y adjuntos. Vigilar uso real de R2 y no ampliar cuotas sin confirmar presupuesto. No crea cuentas externas, no envía correo, no consume cuota SMTP2GO ni invoca IA. El archivo original no se elimina.

Los mensajes quedan leídos y archivados. El identificador import-sha256 deduplica archivos de bytes idénticos en el mismo buzón; no asegura deduplicación frente a correos recibidos por SMTP ni distintas exportaciones. source_key distingue el origen y la interfaz marca el contenido como importado, no autenticado. Se conserva la fecha declarada del EML en el cuerpo y el instante de importación en received_at para los controles y orden. Los destinatarios visibles se conservan, no se usa Reply-To ni Bcc para nuevos envíos. No se restaura el estado original de lectura, etiquetas, carpetas ni identidad SMTP. El lector mantiene sus protecciones y los adjuntos pasan por el flujo de descarga existente. No afirmar que los archivos fueron escaneados si el antivirus sigue deshabilitado.

## Fases posteriores

MBOX, PST y migración masiva requieren procesamiento incremental, estimación previa de volumen, reanudación, correspondencia de carpetas y controles de almacenamiento. La sincronización OAuth/IMAP es una etapa separada: permisos mínimos, secretos cifrados, revocación y política del proveedor. Para un dominio propio, verificar propiedad, respaldo, MX/DKIM/SPF/DMARC y transición reversible antes de cambiar DNS.

## Despliegue

Candidato separado del trabajo de SMTP2GO en curso. Ejecutar CI y comprobar navegador a 390/1280 px. Aplicar 0014 primero en staging; comprobar que el recurso D1 y R2 sean sintéticos. Solo después de revisar presupuesto y permisos, aplicar migración de producción y desplegar el código aprobado. No aplicar una migración destructiva al revertir. Mantener tabla y objetos importados; conservar la advertencia de procedencia si se revierte la interfaz. No cambiar MX, enviar correo de prueba real ni configurar reenvío sin autorización del titular.
