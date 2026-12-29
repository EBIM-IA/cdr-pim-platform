# CDR PIM — Integración Sismetic / Dynamics AX · QAS

El receptor AX → PIM admite el formato descrito en la **Especificación Técnica de Integración Catálogo** de Sismetic y el contrato AX v1.2. La [guía operativa del 22 de octubre de 2026](./Guia_Pruebas_API_AX_CDR_PIM_QAS_v1.2.pdf) corresponde al contrato anterior, v1.1.

## Recepción de lotes

Dynamics AX envía los productos y el PIM guarda el lote y sus registros en el buzón antes de responder `202 RECIBIDO`. El [procesamiento del catálogo](./PROCESAMIENTO_CATALOGO.md) se realiza por separado y permite simular el lote antes de confirmar cambios.

Para los nuevos envíos, AX informa la ruta completa del árbol de categorías con los nombres de los tres niveles. Para las pruebas se usa la hoja `CATEGORIAS-BUSQUEDA` del Excel de plantillas compartido por Casa del Rulimán. El receptor conserva `codigoLinea` cuando llega en un envío anterior y admite su omisión.

| Método | Ruta                                          | Uso                              |
| ------ | --------------------------------------------- | -------------------------------- |
| POST   | `/api/v1/productos/sincronizar`               | Recibir y guardar un lote AX     |
| GET    | `/api/v1/productos/sincronizaciones/{idLote}` | Consultar el estado de recepción |

La URL base de QAS es `https://pim-qas.casadelruliman.com`. Ambos endpoints requieren `Authorization: Bearer <token-de-integracion>`. El token de QAS se entrega por canal seguro y se renueva mediante rotación coordinada. Para el POST, envíe JSON UTF-8 con `Content-Type: application/json`. Puede incluir `X-Correlation-Id` con hasta 200 caracteres para rastrear la solicitud.

Cada POST admite hasta **1.000 productos** y **5 MiB de JSON (5.242.880 bytes)**. Una carga de 40.000 artículos puede enviarse en 40 lotes de 1.000 si cada JSON cabe en ese tamaño. Si un lote supera el límite en bytes, divídalo en envíos más pequeños y asigne a cada uno su propio `idLote`.

## Formato Sismetic

El [JSON de ejemplo](./CDR_PIM_AX_sismetic_ejemplo_lote.json) conserva los datos de la especificación y corrige la llave de apertura del segundo producto y las comillas del texto `CON ABS`.

```bash
curl -sS -i https://pim-qas.casadelruliman.com/api/v1/productos/sincronizar \
  -H "Authorization: Bearer ${AX_TOKEN}" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json' \
  -H 'X-Correlation-Id: sismetic-prueba-0001' \
  --data-binary @docs/integrations/ax/CDR_PIM_AX_sismetic_ejemplo_lote.json
```

| Campo del lote  | Regla                                                                              |
| --------------- | ---------------------------------------------------------------------------------- |
| `fechaEnvio`    | Obligatoria, fecha y hora ISO 8601                                                 |
| `productos`     | Obligatorio, arreglo de 1 a 1.000 artículos                                        |
| `idLote`        | Texto opcional no vacío de hasta 128 caracteres. El PIM lo genera cuando se omite. |
| `sistemaOrigen` | Opcional, texto de hasta 60 caracteres o `null`                                    |

| Campo de cada producto                                  | Tipo y regla                                                                                 |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `codigoArticulo`                                        | Texto obligatorio de hasta 64 caracteres y único dentro del lote                             |
| `fechaModificacion`                                     | Fecha y hora ISO 8601 obligatoria                                                            |
| `codigoProveedor`                                       | Texto opcional de hasta 120 caracteres                                                       |
| `codigoUnificador`                                      | Texto opcional de hasta 120 caracteres                                                       |
| `codigoLinea`                                           | Campo de compatibilidad con envíos anteriores. Admite texto de hasta 64 caracteres o `null`. |
| `tipoAplicacion`                                        | Texto opcional de hasta 60 caracteres                                                        |
| `marca`                                                 | Texto opcional de hasta 120 caracteres                                                       |
| `categorizacion`                                        | Ruta de hasta 610 caracteres con los tres niveles separados por `->`.                        |
| `categoriaNivel1`, `categoriaNivel2`, `categoriaNivel3` | Alternativa a `categorizacion`. Cada nivel admite hasta 200 caracteres.                      |
| `frecuencia`                                            | Texto opcional de hasta 20 caracteres. Admite `NINGUNO`.                                     |
| `ecommerce`                                             | Opcional. Admite `true`, `false`, `"1"` o `"0"`.                                             |
| `bloqueadoVenta`                                        | Opcional. Admite `true`, `false`, `"1"` o `"0"`.                                             |
| `bloqueadoCompra`                                       | Opcional. Admite `true`, `false`, `"1"` o `"0"`.                                             |
| `especificacionObservacion`                             | Texto opcional de hasta 1000 caracteres                                                      |

- El PIM interpreta las fechas sin zona como hora de Ecuador continental (UTC−05:00). Si la fecha trae `Z` o un offset explícito, usa ese valor.
- El monitor muestra los tres niveles de `categorizacion` si la ruta está completa y la observación como especificación técnica. Los indicadores `"1"` y `"0"` se muestran como verdadero y falso. El monitor conserva `NINGUNO` como valor recibido. La validación de completitud lo interpreta como `null`.
- El receptor conserva los valores originales. Si llega una categoría separada o una `especificacionTecnica` explícita junto a los nombres del formato Sismetic, la presentación prefiere los campos v1.2. Use un formato por lote para mantener claro qué campos envía AX.
- `codigoProveedor` se guarda cuando llega. Si falta, el lote se recibe con una advertencia. El monitor también advierte por cada nivel de la ruta que falte. La ausencia de `codigoLinea` se admite sin advertencia.

El receptor reconoce el formato de Sismetic cuando se omite `idLote`, cuando se envía `categorizacion`, `especificacionObservacion` o un indicador `"0"` o `"1"`, o cuando el lote trae solo campos compartidos con v1.2. Si el lote incluye `idLote` y los niveles separados y se usan fechas locales, incluya uno de los indicadores o campos propios de Sismetic.

## Confirmación y reintentos

El POST devuelve **HTTP `202 Accepted`** tras guardar el lote. La respuesta de procesamiento `200` o `201` de la especificación describe una etapa posterior. El recibo del lote de ejemplo de Sismetic tiene esta forma.

```json
{
  "idLote": "AX-AUTO-44191896cbaa49ba72ee9c265d51524e92630c8888bba223eaea98fc2de0b7ff",
  "estado": "RECIBIDO",
  "registrosRecibidos": 2,
  "fechaRecepcion": "2026-11-30T20:30:01.123Z",
  "correlationId": "sismetic-prueba-0001"
}
```

Si AX omite `idLote`, el PIM devuelve `AX-AUTO-` seguido del hash SHA-256 del JSON recibido. El cálculo ordena las claves y conserva el orden de los productos y los valores originales. Un reintento del mismo contenido devuelve el mismo `idLote` y la misma `fechaRecepcion` sin duplicar productos en el buzón. Cambiar el contenido sin un `idLote` explícito genera otro identificador.

Si AX indica `idLote`, debe conservarlo junto con la fecha y el contenido al reintentar. Reutilizar el mismo `idLote` con contenido distinto produce `409 CONFLICT`.

Guarde el `idLote` del `202` y úselo en `GET /api/v1/productos/sincronizaciones/{idLote}`. La consulta devuelve `200`, el estado `RECIBIDO`, la cantidad recibida y los campos `fechaEnvio`, `sistemaOrigen` y `requestHash`. Cada respuesta lleva su identificador de correlación para rastreo.

## Formato AX v1.2

El [JSON ilustrativo v1.2](./CDR_PIM_AX_v1.2_ejemplo_lote.json) muestra cómo enviar la ruta de categoría sin `codigoLinea`, los indicadores como booleanos JSON y las fechas con zona explícita.

| Campo           | Tipo         | Regla                                         |
| --------------- | ------------ | --------------------------------------------- |
| `idLote`        | Texto        | Obligatorio, no vacío, máximo 128 caracteres  |
| `fechaEnvio`    | Fecha y hora | Obligatoria, ISO 8601 con `Z` u offset        |
| `sistemaOrigen` | Texto        | Opcional, admite `null`, máximo 60 caracteres |
| `productos`     | Lista        | Obligatoria, de 1 a 1.000 productos           |

| Campo de cada producto  | Tipo y máximo | Entrega v1.2                                                                |
| ----------------------- | ------------- | --------------------------------------------------------------------------- |
| `codigoArticulo`        | Texto, 64     | Obligatorio, conserva ceros a la izquierda y debe ser único dentro del lote |
| `codigoProveedor`       | Texto, 120    | Obligatorio                                                                 |
| `codigoUnificador`      | Texto, 120    | Incluya la clave, con `null` si AX carece del dato                          |
| `codigoLinea`           | Texto, 64     | Opcional. Se conserva por compatibilidad con envíos anteriores.             |
| `categoriaNivel1`       | Texto, 200    | Nombre de la categoría principal                                            |
| `categoriaNivel2`       | Texto, 200    | Nombre de la categoría de segundo nivel                                     |
| `categoriaNivel3`       | Texto, 200    | Nombre de la categoría de tercer nivel                                      |
| `tipoAplicacion`        | Texto, 60     | `AUTOMOTRIZ`, `INDUSTRIAL` o `AUTOMOTRIZ E INDUSTRIAL`                      |
| `marca`                 | Texto, 120    | Marca del artículo                                                          |
| `frecuencia`            | Texto, 20     | Incluya la clave con `X`, `Y`, `Z`, `D`, `N` o `null`                       |
| `ecommerce`             | Booleano JSON | `true` o `false`                                                            |
| `bloqueadoVenta`        | Booleano JSON | `true` o `false`                                                            |
| `bloqueadoCompra`       | Booleano JSON | `true` o `false`                                                            |
| `especificacionTecnica` | Texto, 1000   | Incluya la clave, con `null` si AX carece del dato                          |
| `descripcion`           | Texto, 300    | Recomendada como nombre inicial de un SKU nuevo                             |
| `fechaModificacion`     | Fecha y hora  | ISO 8601 con `Z` u offset                                                   |

Para v1.2, el transporte exige `codigoArticulo` y `codigoProveedor`. Los lotes anteriores que no traen toda la ruta pueden seguir ingresando al buzón. Para validar una entrega v1.2 completa con la ruta de tres niveles, use el [JSON Schema de negocio](./CDR_PIM_AX_v1.2_schema.json) con validación de formato `date-time`. La API comprueba además la unicidad de `codigoArticulo` y el tamaño en bytes del cuerpo.

Para los registros admitidos por el transporte, el PIM avisa si falta el código de proveedor, algún nivel de categoría, tipo de aplicación, marca, algún indicador, fecha de modificación, código unificador, frecuencia o especificación técnica. Una clave ausente, un valor nulo y un texto en blanco se consideran faltantes. Una descripción o código de línea opcionales solo se revisan si vienen en el mensaje. Un indicador en falso es válido. Se siguen avisando los valores fuera de las listas de frecuencia y tipo de aplicación. Las advertencias no cambian el recibo `202`.

**Integraciones → Lotes Sismetic / AX** identifica los campos faltantes para cada artículo y cuáles ya tienen datos que conservar en el PIM. La tabla revisa la página actual y el CSV incluye todas las filas del lote. El resumen conserva las advertencias registradas al recibir el lote. El detalle se calcula con las reglas y el catálogo actuales, por lo que puede diferir del resumen histórico. Los vacíos quedan fuera de los cambios propuestos. El receptor conserva el mensaje original. La automatización se instala en pausa y Administración puede activarla con un alcance explícito.

### Alertas por correo

En **Integraciones → Monitor de integraciones → Alertas de recepción AX**, Administración configura los correos destinatarios. La lista empieza vacía. Al activar el envío para Casa del Rulimán, añade el buzón de Sistemas confirmado por el cliente. El panel muestra los avisos pendientes, aceptados por el proveedor de correo y rechazados de forma definitiva.

Un lote aceptado con advertencias genera un aviso durable cuando ya tiene destinatarios configurados. Los lotes aceptados con la lista vacía quedan en el monitor y activar la lista aplica a las nuevas recepciones. La respuesta `202` se emite tras guardar el lote y, cuando corresponde, el aviso, antes de publicarlo en SQS. El correo incluye el lote, el identificador de correlación, los totales recibidos y con advertencias, el nombre de cada dato faltante y hasta 50 códigos de artículo por advertencia. Para consultar todos los artículos afectados se usa el CSV del lote.

Para activar el envío, configura la cola SQS y las variables `PIM_EMAIL_API_URL`, `PIM_EMAIL_API_KEY` y `PIM_EMAIL_FROM` en la API y el worker. El token se inyecta desde el almacén de secretos. El endpoint de correo debe ser compatible con la [API Emails de Resend](https://resend.com/docs/api-reference/emails/send-email) y conservar claves idempotentes al menos 24 horas. Los avisos ya registrados conservan sus destinatarios durante los reintentos. Si un aviso sigue pendiente de confirmación después de la ventana de reintentos, revisa primero la cola de mensajes fallidos de SQS y los logs del worker usando el identificador de correlación.

## Respuestas y límites

| HTTP | Estado o código          | Caso                                                                           |
| ---- | ------------------------ | ------------------------------------------------------------------------------ |
| 202  | `RECIBIDO`               | Lote guardado o reintento con contenido idéntico                               |
| 200  | `RECIBIDO`               | Consulta de un lote recibido                                                   |
| 400  | `VALIDATION_FAILED`      | Campos ausentes, desconocidos o inválidos, duplicados o más de 1.000 productos |
| 400  | `BAD_REQUEST`            | JSON con sintaxis inválida                                                     |
| 401  | `UNAUTHORIZED`           | Falta el token de integración o es inválido                                    |
| 404  | `NOT_FOUND`              | Lote inexistente o receptor deshabilitado                                      |
| 409  | `CONFLICT`               | Mismo `idLote` con contenido diferente                                         |
| 413  | `PAYLOAD_TOO_LARGE`      | El cuerpo del POST supera 5 MiB (5.242.880 bytes)                              |
| 429  | `TOO_MANY_REQUESTS`      | Se exceden 300 solicitudes por minuto por IP. Incluye `Retry-After`            |
| 503  | `DEPENDENCY_UNAVAILABLE` | El PIM no pudo confirmar la recepción por una dependencia no disponible        |

Los errores incluyen `error.correlationId`, además del encabezado `X-Correlation-Id`. En los errores de validación, `error.details.issues` identifica las rutas con problemas. Para un artículo duplicado en la segunda fila, la ruta es `productos.1.codigoArticulo`. El `413` indica el máximo en `error.details.limitBytes`.

Ante un `503`, reintente con el mismo contenido. Si el lote llevaba `idLote`, conserve ese valor. Ante un `429`, espere lo indicado en `Retry-After` antes de reenviar el lote. Reenvíe solo el lote rechazado y los siguientes; no reinicie la sincronización desde el primer lote.

## Persistencia y seguridad

- `ax_inbound_batches` guarda identidad, fechas, fuente, hash, correlación, cantidad y advertencias de contrato.
- `ax_inbound_records` guarda posición, códigos, fecha de modificación y el JSON validado de cada producto.

El token Bearer de QAS es estático y exclusivo de los endpoints de integración. Su renovación se gestiona por rotación coordinada sin endpoint de autenticación. La habilitación productiva requiere acordar la seguridad y conectividad.

## Pruebas y artefactos

- [OpenAPI del transporte](./openapi-ax-v1.json)
- [Colección Postman](./CDR_AX_QAS.postman_collection.json)
- `pnpm test:ax:qas` comprueba recepción de los formatos Sismetic, v1.2 y v1.1, consulta, idempotencia y errores. Solicita el token de manera oculta y crea lotes identificables en el buzón QAS. La prueba de `429` es manual.
