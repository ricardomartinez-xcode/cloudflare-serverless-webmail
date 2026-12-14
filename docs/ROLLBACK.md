# Recuperación de Mail

## Cuándo detener una promoción

Detener la promoción si la versión activa cambia durante la comprobación, si falla el inicio de sesión o la entrega, si aparece correo ajeno, si falta un objeto o si una migración no coincide con el estado esperado. Conservar el identificador de despliegue, el commit, la hora UTC y los recuentos agregados. Excluir contenido, claves de objetos, identificadores de sesión y credenciales de los informes.

Si el incidente se limita al código, comprobar primero que la versión estable anterior es compatible con el esquema actual y seguir [la reversión del Worker](DEPLOYMENT.md). Conservar tablas y preferencias compatibles. No deshacer revocaciones, reactivar sesiones ni ejecutar una restauración de datos para remediar un fallo de interfaz.

## Ensayo local reproducible

Desde un checkout de confianza con las dependencias de CI y Chromium instalados, ejecutar `npm run test:staging`. Se usan únicamente la configuración local y datos sintéticos. El proceso crea dos estados de Wrangler y aplica las migraciones. La fuente proporciona un mensaje, un adjunto y tres objetos. El destino dispone de dos buzones independientes bajo mailbox.test. Se crean identidades nuevas después de recuperar los datos. El ensayo termina con HTTP sobre loopback y pruebas de navegador.

1. Verificar los bytes y el tipo de cada objeto, los campos de ambas filas y la relación entre mensaje, adjunto y buzón. La huella de referencia se conserva aparte en memoria durante el ensayo.
2. Exigir tablas de mensajes y almacén de objetos vacíos. Bloquear la publicación de las referencias en D1 hasta haber releído todos los objetos y comprobado sus huellas. Publicar las dos filas en un lote y verificar las claves foráneas, quick_check y la lectura de retorno.
3. Verificar en la API con dos inicios de sesión nativos que el titular recupera bandeja, búsqueda, cuerpo, adjunto e imagen CID. La segunda cuenta debe ver su propia bandeja vacía y recibir 403 al consultar esas cinco rutas del titular.
4. Ante una escritura interrumpida, conservar aislado el destino parcial. Reiniciar en un destino vacío. Nunca sobrescribir objetos previos ni pasar a producción desde un estado parcial. En el ensayo, el proceso libera solo sus estados efímeros al terminar.

## Antes de recuperar datos reales

Este ensayo no es una utilidad para importar archivos ni una copia de seguridad de producción. La huella local comprueba alteraciones frente a una referencia en memoria. No autentica un archivo externo. El almacenamiento de objetos y la base de datos no comparten una transacción.

- Confirmar destino cifrado autorizado, retención y acceso restringido. Registrar el punto de corte UTC y el mecanismo de custodia del manifiesto fuera del archivo. Verificar disponibilidad de claves mediante el gestor autorizado.
- Correlacionar el punto de D1 con la copia independiente de R2. Comprobar que se conservan las versiones de los objetos referenciados al corte, incluidos originales, cuerpos y adjuntos. Identificar diferencias de altas y bajas durante la copia. Un marcador de D1 por sí solo no acredita este requisito.
- Restaurar en recursos aislados sin rutas, tareas de retención, correo saliente ni tráfico de usuarios. Validar inventario y hashes, esquema, mapeo de buzones, permisos, ausencia de sesiones reactivadas y controles de acceso con cuentas de prueba. No copiar datos privados al staging ordinario.
- Registrar duración, punto recuperado, divergencias y decisión de promoción. Comparar con los objetivos propuestos de RPO de 24 horas y RTO de 4 horas. No declarar cumplimiento sin un ensayo real. Antes de revertir datos activos, evaluar el correo posterior al corte y obtener autorización para cualquier cambio irreversible.
