# Privacidad del lector en el PR 24

El HTML almacenado se trata como contenido hostil en cada apertura. El lector usa [DOMPurify](https://github.com/cure53/DOMPurify) 3.5.1 local con lista limitada de elementos, filtrado de atributos y declaraciones CSS, iframe sin permisos y CSP propia. La CSP heredada puede suprimir estilos en línea y afectar la fidelidad. Cuando falla el saneamiento queda el texto. No permitir el HTML original como alternativa. Para actualizar la biblioteca, actualizar lockfile, copiar dist/purify.min.js y licencia, cambiar versión en index y repetir las pruebas.

Las imágenes HTTPS requieren aceptación por vista. La conexión directa puede revelar IP, cookies permitidas por el navegador y apertura por URL única. Se excluyen algunas señales de rastreo incluso tras aceptar. No hay garantía frente a recursos personalizados, redirecciones o destinos internos. No se desplegó proxy. La [interfaz fetch](https://developers.cloudflare.com/workers/runtime-apis/fetch/) revisada no acredita una conexión fijada a la IP previamente validada. No habilitar destinos arbitrarios sin verificar egreso y resolución. No se conservan excepciones automáticas por remitente o dominio.

Solo los enlaces HTTPS aceptados aparecen numerados fuera del iframe, hasta 100. Se conserva siempre la opción de abrir la consulta original. Se muestra el primer dominio, que puede redirigir. No hay consultas a reputación ni inferencia. Las reglas locales suman señales hasta 100 sin calibración estadística. Se reservan los estados de amenaza confirmada y de ausencia de señales verificadas hasta contar con fuentes confiables. No cambian carpetas ni eliminan datos.

Se redujeron los campos de consola de la aplicación. Falta revisar metadatos de invocación, trazas y auditoría persistida. Conservar la separación entre permisos de administración y lectura.

## Imágenes CID

El documento aislado recibe los bytes como data URI. La aplicación solicita únicamente identificadores incluidos en los adjuntos inline del mensaje abierto, por el mismo origen y sin seguir redirecciones. Un CID duplicado o no resuelto se omite. El Worker verifica sesión, relación mensaje-adjunto, membresía, disposición, tamaño D1/R2, MIME y firma de PNG, JPEG, GIF o WebP. Responde con descarga binaria privada sin caché. El identificador CID no se usa como URL ni como clave de R2.

Límites por vista de cuatro adjuntos distintos, 512 KiB por archivo y 1 MiB acumulado contando las repeticiones antes de base64. Se reutiliza una sola lectura por archivo. Estos límites son para la vista CID. El acceso normal de descarga conserva sus controles previos. No se analizan todas las estructuras del archivo, los píxeles decodificados o las animaciones. Las firmas no sustituyen a un antivirus. El acceso local puede generar metadatos de invocación del proveedor.

## Mi cuenta → Seguridad y privacidad

El perfil se guarda por cuenta en D1 y se aplica a sus buzones, incluidos los compartidos. Se consulta al iniciar sesión y al abrir el panel. Si la consulta falla o sigue pendiente, se usa protección máxima. Las sesiones ya abiertas en otros dispositivos deben volver a consultar la configuración. Guardar un cambio vuelve a dibujar el mensaje abierto y descarta los permisos de imágenes de esa vista.

| Perfil | Apertura | Enlaces |
| --- | --- | --- |
| Protección máxima | Texto primero. Solo al solicitar la vista HTML se crea el documento del mensaje y se consultan las imágenes CID. | Original y alternativa sin publicidad cuando corresponde. |
| Equilibrado, valor inicial | HTML filtrado y CID. | Original y alternativa sin publicidad cuando corresponde. |
| Compatibilidad ampliada | HTML filtrado y CID. | Solo original. |

El botón alternativo solo aparece en la raíz HTTPS sin fragmento con parámetros exclusivamente utm_source, utm_medium, utm_campaign, utm_term, utm_content, utm_id, gclid o fbclid. Nunca se sustituye el enlace original. Se mantienen la confirmación y el aviso de posibles redirecciones. No se envían enlaces a terceros para verificarlos.

En los tres perfiles se requiere confirmación por vista antes de cargar recursos externos. Si se detecta más de un host elegible, se puede limitar la selección. La CSP del documento enumera los hosts HTTPS autorizados y admite imágenes data. No se habilitaron el proxy ni permisos permanentes. La selección afecta a las imágenes remotas del iframe, sin alterar el acceso autenticado a los adjuntos.

GET y PUT en /api/preferences/privacy requieren sesión. El servidor identifica al usuario desde la sesión. El cuerpo JSON de escritura tiene un máximo de 512 bytes y solo admite profile y revision. El control de origen y CSRF precede a la escritura. Un cambio concurrente devuelve 409. Volver a abrir el panel recupera la configuración actual. Restaurar recomendado selecciona Equilibrado, que se aplica al guardar.

## Borradores locales cifrados

Autoguardar es voluntario por mensaje. Usa una frase exclusiva de al menos 16 caracteres, diferente de la de apertura del correo enviado. IndexedDB guarda la copia OpenPGP con destinatarios, texto, asunto e identificador de reintento. Quedan visibles localmente identificadores de cuenta, buzón y borrador, revisión, fecha y tamaño. La frase se mantiene en memoria durante la edición. No protege frente a código comprometido en el origen o dispositivo. El envío normal sigue el transporte elegido. El cifrado del borrador no cifra el mensaje enviado.

Máximo de diez por cuenta y buzón en este navegador, 512 KiB por contenido serializado. No se guardan los adjuntos. Revisar el estado de guardado y volver a adjuntar archivos antes de enviar. Al cerrar sesión permanecen copias cifradas. Borrar datos del sitio, perder la frase o la expulsión del almacenamiento por el navegador impiden la recuperación. No hay sincronización entre dispositivos ni respaldo del servidor. El descarte confirmado elimina la copia correspondiente. Tras la aceptación se intenta retirarla sin borrar una revisión concurrente.
