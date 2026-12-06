# ADR-019 — Identidad administrada en el PIM

**Estado** Propuesto para validación en QAS

**Fecha** 2026-12-06

La reunión del 2 de diciembre mantuvo los perfiles de Administración, Compras y Ventas y planteó gestionar el acceso mediante el correo corporativo y una aplicación autenticadora. El modo `managed` permite probar esa modalidad. Las capacidades establecidas en el ADR-013 siguen siendo la base de la autorización.

El administrador crea la cuenta con un rol y un correo autorizado. El usuario recibe un código de un solo uso que vence en 24 horas, configura su contraseña y enrola un autenticador TOTP. La contraseña se guarda como un derivado Argon2id y la clave del autenticador se cifra con AES-256-GCM. Las sesiones tienen una versión verificada en cada solicitud. Desactivar o restablecer una cuenta invalida las sesiones emitidas y el historial de auditoría registra la operación.

La recuperación se inicia desde Administración y vuelve a enrolar el segundo factor. Otro administrador debe iniciar la recuperación de una cuenta administradora ya enrolada. Las eliminaciones definitivas, la federación con el directorio y el OTP por correo como segundo factor quedan abiertos a validación con el cliente.

## Configuración y operación

- Configura `AUTH_MODE=managed`, `AUTH_MANAGED_CORPORATE_DOMAINS` con la lista real de dominios separados por comas y `AUTH_TOTP_ENCRYPTION_KEY` con una clave aleatoria de 32 bytes codificada en hexadecimal. Los despliegues del mismo ambiente deben usar la misma clave de cifrado y protegerla en el almacén de secretos.
- Aplica la migración `0062_managed_identity.sql` mediante el proceso normal antes de habilitar el modo. En desarrollo puede seguir usándose `AUTH_MODE=local`.
- Ejecuta `pnpm --filter @cdr/api identity:provision "<nombre>" "<correo>"` desde el repositorio, o `node dist/database/provision-identity.cli.js "<nombre>" "<correo>"` desde la imagen con la configuración del ambiente inyectada. Ejecuta el comando una vez para cada administrador inicial acordado.
- Con el transporte configurado, el usuario recibe el código por correo. Mientras se configura el transporte, usa un terminal privado para obtener el código y entrégalo por un canal privado. Si la entrega falló y el administrador sigue pendiente de activación, ejecuta el mismo comando con `--renew`.
- En la página de inicio de sesión, elige **Activar o recuperar acceso**. Usa el código de un solo uso, define una contraseña de al menos 15 caracteres y añade la clave que se muestra a tu aplicación autenticadora como cuenta de tiempo.
