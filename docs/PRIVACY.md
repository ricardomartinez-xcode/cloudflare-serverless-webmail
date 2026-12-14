# Privacidad del lector en el PR 24

El HTML almacenado se trata como contenido hostil en cada apertura. El lector usa [DOMPurify](https://github.com/cure53/DOMPurify) 3.5.1 local con lista limitada de elementos, filtrado de atributos y declaraciones CSS, iframe sin permisos y CSP propia. La CSP heredada puede suprimir estilos en línea y afectar la fidelidad. Cuando falla el saneamiento queda el texto. No permitir el HTML original como alternativa. Para actualizar la biblioteca, actualizar lockfile, copiar dist/purify.min.js y licencia, cambiar versión en index y repetir las pruebas.

Las imágenes HTTPS requieren aceptación por vista. La conexión directa puede revelar IP, cookies permitidas por el navegador y apertura por URL única. Se excluyen algunas señales de rastreo incluso tras aceptar. No hay garantía frente a recursos personalizados, redirecciones o destinos internos. No se desplegó proxy. La [interfaz fetch](https://developers.cloudflare.com/workers/runtime-apis/fetch/) revisada no acredita una conexión fijada a la IP previamente validada. No habilitar destinos arbitrarios sin verificar egreso y resolución. Faltan perfiles persistentes y excepciones.

Solo los enlaces HTTPS aceptados aparecen numerados fuera del iframe, hasta 100. Se conserva la consulta sin limpieza publicitaria. Se muestra el primer dominio, que puede redirigir. No hay consultas a reputación ni inferencia. Las reglas locales suman señales hasta 100 sin calibración estadística. Se reservan los estados de amenaza confirmada y de ausencia de señales verificadas hasta contar con fuentes confiables. No cambian carpetas ni eliminan datos.

Se redujeron los campos de consola de la aplicación. Falta revisar metadatos de invocación, trazas y auditoría persistida. Conservar la separación entre permisos de administración y lectura.

## Imágenes CID

El documento aislado recibe los bytes como data URI. La aplicación solicita únicamente identificadores incluidos en los adjuntos inline del mensaje abierto, por el mismo origen y sin seguir redirecciones. Un CID duplicado o no resuelto se omite. El Worker verifica sesión, relación mensaje-adjunto, membresía, disposición, tamaño D1/R2, MIME y firma de PNG, JPEG, GIF o WebP. Responde con descarga binaria privada sin caché. El identificador CID no se usa como URL ni como clave de R2.

Límites por vista de cuatro adjuntos distintos, 512 KiB por archivo y 1 MiB acumulado contando las repeticiones antes de base64. Se reutiliza una sola lectura por archivo. Estos límites son para la vista CID. El acceso normal de descarga conserva sus controles previos. No se analizan todas las estructuras del archivo, los píxeles decodificados o las animaciones. Las firmas no sustituyen a un antivirus. El acceso local puede generar metadatos de invocación del proveedor.
