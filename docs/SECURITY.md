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
