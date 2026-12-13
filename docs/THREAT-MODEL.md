# Límites de confianza y prioridades

- Alta. El remitente controla MIME, HTML, URLs y cabeceras. La interpolación directa en srcdoc con imágenes HTTPS automáticas permite avisos de apertura. No se demostró ejecución de código. Aislar, filtrar antes de renderizar, bloquear red por defecto y separar los enlaces del documento.
- Alta. Un usuario de otro buzón no debe acceder a cuerpos ni adjuntos. Verificar membresía en el Worker antes de R2, incluso para administradores. Conservar pruebas de autorización y CSRF.
- Alta. Los archivos descargados pueden ser peligrosos. Los límites y descarga forzada no son antivirus. Pendientes firmas, cuarentena y protección de archivos comprimidos.
- Media. Los logs de correo incluyen direcciones e identificadores. Minimizar campos y revisar muestreo y retención del proveedor. Ninguna cabecera externa acredita al remitente.
- Alta. Un proxy que siga destinos arbitrarios expondría recursos internos. Mantenerlo apagado sin garantía de egreso y resolución en cada salto. No consultar reputación con URLs privadas.
- Operación. Separar staging y producción. Antes de migrar, respaldar D1 y objetos R2 coherentes en destino cifrado autorizado, verificar recuentos, hashes y restaurar a recursos aislados. Sin restauración demostrada, no migrar. Revertir código con la versión previa verificada si falla acceso, lectura, recepción o aislamiento. Un rollback de Worker no restaura datos.
