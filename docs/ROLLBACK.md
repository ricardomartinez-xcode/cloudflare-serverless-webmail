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

## Corte anterior a 0007–0009 · 14 diciembre 2026

Identificar en la cuenta autorizada el bucket privado relnets-mail-recovery-20261214. Se verificaron el acceso administrado desactivado y la ausencia de dominios personalizados. No está conectado al Worker. Usa [cifrado en reposo de R2](https://developers.cloudflare.com/r2/reference/data-security/) y TLS. Es una copia puntual en la misma cuenta y proveedor. No ofrece acceso cero, custodia separada de claves, inmutabilidad ni respaldo entre proveedores.

La huella SHA-256 esperada del objeto manifest.json es `482679fe8ea61ddf7b12f36096a9e7ada83a219734a14a80e4d91b899db5ebdf`. Custodiar el manifiesto, el SQL y los objetos como datos privados. No mostrar sus contenidos ni las URL firmadas. No publicar identificadores de objetos de correo o valores de sesión. Antes de confiar en la copia, verificar la huella del manifiesto contra esta revisión de Git y cada archivo contra la entrada correspondiente en files.

La exportación database.sql y los ZIP part-0000.zip a part-1000.zip, en incrementos de 100, se verificaron por lectura posterior. Cada ZIP contiene inventory.json, una lista de registros con meta y sha256. Cada entrada numérica en el ZIP corresponde a su índice base cero. Los bytes se verifican contra sha256 y la longitud contra meta.size. La clave original y sus metadatos se obtienen de meta. Evitar extraer rutas del correo al disco. Los inventarios remotos de objetos anteriores y posteriores a la exportación D1 coincidieron. El manifiesto incluye el marcador de corte. No hay garantía transaccional entre servicios.

Para repetir la comprobación, en entorno privado y aislado, abrir SQLite en memoria, usar almacenamiento temporal en memoria, desactivar esquemas de confianza, bloquear ATTACH y DETACH y cargar el SQL verificado. Comprobar integrity_check y foreign_key_check. Contrastar la unión de messages.body_key, messages.source_key y attachments.object_key no vacíos con el inventario verificado. Aplicar solo las migraciones pendientes en la copia y repetir la comprobación. Para una recuperación activa hay que reconciliar primero el correo posterior al corte y mantener revocadas las sesiones. No reutilizar el staging público ni restaurar sobre la base activa como ensayo.

Si falla el código publicado, confirmar que la versión actual sigue siendo d96c939e-9e43-41c3-82c2-fce8e9600122 y que no hay otra intervención. La versión anterior disponible al publicar fue 5d2341f9-e26b-4cbd-baae-b24b283ad437. Ejecutar rollback solo para el incidente, conservar 0007–0009 y revisar la protección de imágenes externas que puede perderse en la versión anterior. Confirmar versión activa, salud, autenticación, recepción y lectura tras el cambio. No se ejecutó rollback real.

## Esquema 0010

Antes del primer registro de passkey se puede revertir el Worker conservando el esquema aditivo. Después, un Worker antiguo no puede emitir nuevas sesiones para cuentas inscritas porque el trigger requiere el factor verificado. Esto puede bloquear su acceso. Usar una compilación compatible con MFA que mantenga autenticación y rescate y que desactive solo la función afectada. Nunca eliminar el trigger, borrar factores ni restaurar sesiones antiguas para recuperar disponibilidad. Si se retira la interfaz OpenPGP conservar la lectura y el descifrado de mensajes ya cifrados. Un rollback del Worker no recupera frases perdidas. No restaurar una instantánea de D1 sobre datos activos para revertir esta migración.

## Corte anterior a 0010 · 14 diciembre 2026

En el mismo bucket privado, el manifiesto incremental pre0010-5658b12e0958-manifest.json tiene SHA-256 `588bcbb40271e8ec85d89d2335154494a20241fe9cebc4eac6958cae3546a0a9`. Requiere conservar manifest.json y todos los ZIP del corte anterior. Verificar la huella de parent, los lotes y cada entrada. Usar la exportación pre0010-5658b12e0958-database.sql y su huella de files. No hubo diferencias de inventario. Se comprobó la lectura posterior al almacenamiento y la restauración SQLite en memoria con 0010. No reinstalar esa instantánea para deshacer un cambio de interfaz.

Para incidentes de la versión 80a84a3f, c5edf59 tiene el mismo esquema, autenticación y OpenPGP sin asistente. Cuenta con CI aprobado y ensayo previo en staging. Recompilar en un checkout separado con el lockfile exacto. El dry-run de contingencia produjo SHA-256 `a157afa8fae0643ad3c88acf8ec834ddbf449d0e4b63cedb952096c0317cfe9a`. No existe un despliegue de producción de esa contingencia. Comprobar antes de publicar que los secretos de la última versión y los de la activa coinciden en nombres, y validar de nuevo la autenticación y el rescate. No usar eac69ae7 para cuentas con factor registrado.

Para retirar 0011 una vez promovida, volver al Worker 80a84a3f tras verificar compatibilidad de configuración y conservar ambas columnas e índices. Las marcas quedan preservadas aunque el cliente anterior mostrará de nuevo los archivados en las carpetas originales.

## Corte anterior a 0011 · 14 diciembre 2026

El manifiesto incremental pre0011-5723e097ddc4-manifest.json del bucket privado tiene SHA-256 `74e81ccd20e3cf203779e78c773d34a9515bccb34f93b55ded3eed6dd8fccfd3`. Depende de manifest.json y los ZIP originales. Usar pre0011-5723e097ddc4-database.sql y verificar la huella indicada en files. No hubo cambios de objetos frente al inventario base. No retirar ninguno de los cortes sin revisar dependencias y retención.

Para verificar ambos cortes ejecutar desde un checkout de confianza con Wrangler autorizado y Python 3.11 o posterior, sin trazas y con memoria suficiente, `python3 -B scripts/verify_mail_backup.py --verify-private-cuts`. El script solo lee el almacenamiento privado. Comprueba que el bucket carece de acceso administrado y dominios personalizados. Fija las huellas de estos manifiestos, verifica los lotes, restaura cada D1 en memoria y ensaya la migración correspondiente. No admite cortes con cambios de objetos ni exportaciones superiores al límite de lectura de 8 MiB por archivo de verify_release.py. Requiere validación nueva al cambiar de fecha o formato. No ejecutar con datos privados en CI. No programa respaldos. El ensayo no verifica tiempo de recuperación ni sustituye un simulacro completo de pérdida del proveedor.
