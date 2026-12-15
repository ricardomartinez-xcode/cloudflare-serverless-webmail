# Costes del registro individual

Objetivo de lanzamiento de cero USD adicionales al mes bajo los niveles gratuitos. Sin habilitar facturación, cambio de plan, inferencia, correo de verificación ni servicios de pago. Se usan el Worker, D1, R2 y Email Routing existentes. El coste real depende del consumo de toda la cuenta.

[Turnstile Free](https://developers.cloudflare.com/turnstile/plans/) admite hasta 20 widgets. Se añadió uno administrado para mail.relnets.com. [Validación](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) en cada solicitud que supera los controles preliminares. [D1](https://developers.cloudflare.com/d1/platform/pricing/) contempla 100 000 filas escritas por día en el plan gratuito. Cada alta escribe 11 filas de identidad, buzón, códigos y auditoría además de los contadores e índices. Intentos fallidos, entrega y actividad de otros productos también consumen cuota. Al llegar a 100 cuentas, 20 MiB por cuenta son aproximadamente 1,95 GiB lógicos. Las copias y metadatos impiden deducir el almacenamiento físico de ese cálculo.

Supervisar el crecimiento de D1 y R2, lecturas de cuota por envío y recepción, y el volumen de registros rechazados. Pausar altas si se acerca un límite. No se ha medido rendimiento bajo carga distribuida ni facturación futura.
