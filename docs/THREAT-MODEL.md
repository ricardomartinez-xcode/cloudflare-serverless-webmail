# Límites de confianza y prioridades

- Alta. El remitente controla MIME, HTML, URLs y cabeceras. La interpolación directa en srcdoc con imágenes HTTPS automáticas permite avisos de apertura. No se demostró ejecución de código. Aislar, filtrar antes de renderizar, bloquear red por defecto y separar los enlaces del documento.
- Alta. Un usuario de otro buzón no debe acceder a cuerpos ni adjuntos. Verificar membresía en el Worker antes de R2, incluso para administradores. Conservar pruebas de autorización y CSRF.
- Alta. Los archivos descargados pueden ser peligrosos. Los límites y descarga forzada no son antivirus. Pendientes firmas, cuarentena y protección de archivos comprimidos.
- Media. Los logs de correo incluyen direcciones e identificadores. Minimizar campos y revisar muestreo y retención del proveedor. Ninguna cabecera externa acredita al remitente.
- Alta. Un proxy que siga destinos arbitrarios expondría recursos internos. Mantenerlo apagado sin garantía de egreso y resolución en cada salto. No consultar reputación con URLs privadas.
- Operación. Separar staging y producción. Antes de migrar, respaldar D1 y objetos R2 coherentes en destino cifrado autorizado, verificar recuentos, hashes y restaurar a recursos aislados. Sin restauración demostrada, no migrar. Revertir código con la versión previa verificada si falla acceso, lectura, recepción o aislamiento. Un rollback de Worker no restaura datos.

## Adjuntos · control en 6cf09d2

El remitente controla el nombre, la extensión, el MIME y los bytes. Se evalúan al descargar, en la vista CID y antes de guardar un envío. Después de comprobar la membresía, el Worker puede bloquear por metadatos sin consultar R2. En descargas comprueba además el tamaño, lee hasta completar una cabecera de 16 bytes y transmite los mismos bloques de la lectura original si procede. Las extensiones activas, ciertos caracteres invisibles, formatos que admiten macros y algunas firmas incompatibles generan una denegación 415 sin eliminar el objeto. La política también afecta a mensajes históricos.

El reconocimiento de PNG, JPEG, GIF, WebP, PDF, ejecutables y contenedores es parcial. Un archivo legítimo mal etiquetado puede bloquearse. La ausencia de bloqueo no verifica la integridad ni la ausencia de malware. Los archivos comprimidos no se expanden. La confirmación de descarga es una advertencia de la interfaz. Algunos documentos de oficina usan ZIP y también pueden mostrarla. No hay antivirus, extracción de macros, cuarentena persistente ni liberación administrativa.

## Preferencias de privacidad

Un usuario no puede indicar otra cuenta en la operación de guardado. La clave de D1 se toma del usuario autenticado, las respuestas tienen no-store y la revisión evita sobreescribir desde una pestaña desactualizada. Las preferencias solo eligen presentación y opciones de enlace. No controlan el sandbox, las reglas de adjuntos o la desactivación de protecciones. El lector descarta respuestas antiguas al cambiar de sesión o abandonar un mensaje. El modo de máxima protección es la contingencia ante error de lectura.

No se garantiza la identidad de un host autorizado ni que una descarga directa sea privada. El consentimiento no se conserva para el siguiente mensaje. No registrar direcciones de imágenes ni el contenido de los enlaces.
