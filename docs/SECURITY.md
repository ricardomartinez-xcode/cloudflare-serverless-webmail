# Seguridad de la cuenta

## Sesiones y actividad

En Mi cuenta → Seguridad y privacidad → Sesiones y actividad, el titular puede consultar hasta 20 sesiones activas propias y los últimos 12 eventos de seguridad admitidos. El navegador y sistema operativo se estiman mediante etiquetas fijas. Son indicios y pueden repetirse o ser incorrectos. La última actividad se actualiza como máximo una vez cada cinco minutos. Las horas se muestran en la zona local del cliente.

Cerrar sesión en otro dispositivo revoca solo ese acceso. Cerrar las demás sesiones mantiene el acceso actual. Para salir también del navegador actual sigue disponible Mi cuenta → Cerrar todas. La revocación se aplica a la siguiente solicitud autenticada de Mail. No retira datos ya descargados, no interrumpe una operación en curso ni cierra una sesión de un proveedor externo.

Si un acceso parece ajeno, cerrar las otras sesiones, cambiar la contraseña desde un equipo confiable y revisar los eventos recientes. Para una identidad federada también revisar las sesiones y los métodos de recuperación en el proveedor de identidad. No enviar cookies, enlaces de recuperación ni contenido de mensajes al reportar el incidente.

## Contrato y controles

- GET /api/account/sessions solo acepta una sesión vigente con el cambio obligatorio de contraseña resuelto. El servidor obtiene la identidad desde la cookie y excluye las sesiones revocadas, vencidas o inactivas. La respuesta usa no-store.
- POST en la misma ruta requiere el mismo origen, CSRF y JSON con un único campo target. Acepta la clave de registro de otra sesión propia o el valor others. Nunca se usa como credencial la clave del registro. La sesión actual se excluye en SQL. Una selección ajena, actual o ya revocada devuelve el mismo 404.
- La revocación y su auditoría usan un lote D1 con el mismo filtro de titular, vigencia y sesión solicitante. El lote registra un solo evento si había sesiones que cerrar. El cierre colectivo no guarda una lista de identificadores.
- Las respuestas no exponen IP, hashes, metadatos de auditoría ni el agente de usuario original. El historial recoge inicios de sesión, accesos fallidos asociados a la cuenta, uso de código de recuperación, cambio de contraseña y cierres. No constituye un registro completo de todos los eventos de identidad.
- Los administradores tienen el mismo alcance personal en esta vista. Los controles administrativos existentes siguen separados.

## Límites y operación

El panel se consulta bajo demanda. Cada actualización realiza dos consultas adicionales a D1. La revocación utiliza dos sentencias en lote y el panel vuelve a consultar el estado. No hay sondeo continuo, almacenamiento adicional de huellas de dispositivos ni nueva migración. Los registros de sesión originales siguen conteniendo el agente de usuario. No se activaron alertas externas, reautenticación adicional, MFA ni identificación criptográfica del dispositivo.

Para revertir el bloque antes de una publicación, revertir primero 18fcc18 y después bd799d8 en una rama, volver a validar CI y comprobar el cierre normal. No reactivar sesiones revocadas ni borrar auditorías. Para una reversión posterior a publicación seguir [Despliegue](DEPLOYMENT.md).

## Enlaces y respuestas · e1fbd4c

El lector analiza en el navegador hasta 1000 unidades UTF-16 del asunto y 32 000 de cada versión de texto y HTML saneado. Normaliza la copia para análisis y descarta algunos caracteres invisibles. El mensaje original se conserva. Hasta 100 enlaces HTTPS pueden aparecer en la lista de destinos. Una discrepancia entre el dominio escrito y el de destino suma 45 puntos. Una dirección IP literal, un dominio internacionalizado y un acortador conocido suman 20 cada uno. Cada señal se cuenta una vez por mensaje. Se avisa en el botón y antes de abrir el destino original o la alternativa sin parámetros. La comprobación no visita enlaces ni envía el texto a terceros.

Al responder un mensaje entrante, una dirección distinta en Reply-To requiere confirmar remitente y destino antes de preparar el borrador. Una diferencia dentro del mismo dominio suma 10 puntos y entre dominios suma 25. Si cualquiera de las direcciones contiene separadores de destinatarios, espacios, controles o caracteres de formato, se bloquea la respuesta automática. En ese caso hay que redactar un mensaje nuevo con una dirección comprobada. Puede afectar a direcciones legítimas con sintaxis especial.

Las señales son heurísticas. Un dominio internacionalizado puede ser legítimo, un remitente puede usar un buzón de soporte diferente y un enlace sin aviso puede redirigir a otro destino. El cliente evalúa la dirección seleccionada por el receptor al procesar el mensaje, sin reconstruir todas las cabeceras MIME. No se verifican homógrafos de forma exhaustiva ni se deduce autenticidad de cabeceras externas.

## Candidato del PR 29 · 14 de diciembre de 2026

**Segundo factor.** En Seguridad y privacidad, Clave de acceso permite registrar una passkey por cuenta nativa. Es necesario confirmar la contraseña y guardar fuera del buzón el código de rescate antes de registrar el dispositivo. La aplicación usa [SimpleWebAuthn](https://simplewebauthn.dev/docs/packages/server) con verificación de usuario obligatoria y origen exacto. No se reciben datos biométricos. Un desafío de tres minutos se consume una sola vez y está ligado al propósito y al estado de la contraseña. Para gestionar la clave se exige además la sesión original y CSRF. El alta y la baja revocan otras sesiones. El rescate exige contraseña y código, retira la clave y revoca las sesiones previas. Hay que volver a registrar una clave. El restablecimiento de contraseña y OIDC no crean una sesión para cuentas con passkey. Una cuenta sin acceso al dispositivo y sin código requiere una política de recuperación adicional todavía pendiente.

**Texto privado.** La acción Cifrar texto con OpenPGP del redactor usa [OpenPGP.js](https://docs.openpgpjs.org/) 6.3.3 en el navegador con AES-256 preferido. Usar una frase aleatoria larga y única, comunicada por un canal independiente. El servidor recibe el cuerpo cifrado si se usa esa acción antes del envío. Direcciones, asunto y metadatos quedan visibles. No se admiten adjuntos en ese flujo. No hay firma, verificación del remitente, llavero de claves públicas, recuperación de frase ni garantía de acceso cero. No se migran mensajes existentes. Un cliente comprometido o código web malicioso podría capturar el texto. El descifrado presenta texto plano en un diálogo y lo retira al cerrar. La búsqueda del servidor, los filtros de contenido y los resúmenes no pueden analizar el texto descifrado. Cargar el módulo bajo demanda evita descargar sus 395 333 bytes al entrar. Se comprueba su identidad con el paquete fijado en cada CI.

**Resúmenes.** La sesión anuncia disponibilidad solo con AI y MAIL_SUMMARY_ENABLED=true. Se exige consentimiento por mensaje y acceso al buzón. El modelo recibe hasta 2 000 bytes del texto filtrado, sin adjuntos ni HTML. La detección de secretos es heurística y no garantiza anonimato. No autorizar documentos confidenciales. El correo puede manipular el resultado. El modelo carece de herramientas y el resultado se valida y muestra como texto sin producir acciones. Se reservan intentos en D1 antes de llamar al modelo, hasta tres por usuario y 25 globales por día UTC. Los fallos cuentan. El límite de espera de 12 segundos no garantiza que la inferencia remota se cancele. La limpieza programada retira contadores con más de 30 días.

## Asistente de Mail

El cuadro de diálogo procesa instrucciones breves en el navegador. Su conversación reside en memoria y se descarta al cerrar. El texto introducido en el chat no se envía al modelo. Buscar transmite el término al buscador del buzón. Redactar pide dirección, asunto y texto y permite revisar el borrador en el redactor. Únicamente el botón Enviar de ese redactor inicia el envío habitual. Las respuestas pasan por la comprobación de Reply-To. Nunca se extraen destinatarios de una sugerencia del modelo.

Organizar cuenta remitentes en la vista cargada y ofrece cambios de estado sobre los mensajes seleccionados o el abierto. Requiere confirmación explícita y valida buzón, sesión, vista y permisos. Se reutiliza la operación masiva autorizada del Worker. No hay eliminación desde el asistente. Un resumen local selecciona hasta tres frases de los primeros 12 000 caracteres según términos repetidos y señales de plazo. Es una selección heurística que puede omitir información importante.

El endpoint de resumen mantiene compatibilidad con el cliente anterior. Solo admite consentimiento y la tarea opcional summary, tasks o reply. El Worker elige las instrucciones y el modelo. El texto de un mensaje y la respuesta del modelo nunca pasan al intérprete de comandos. El resultado se muestra con textContent y no se evalúa como HTML. Un usuario de solo lectura no puede solicitar sugerencias de respuesta. Las tres operaciones comparten el mismo presupuesto. No se envían correos cifrados OpenPGP identificados por el filtro, adjuntos ni conversación al modelo. Los filtros pueden no detectar datos sensibles. No autorizar el análisis de contenido confidencial.
