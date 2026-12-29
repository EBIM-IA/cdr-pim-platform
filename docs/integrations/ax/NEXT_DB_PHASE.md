# AX → PIM — decisiones para aplicar los datos al catálogo

## Resuelto

- AX/Sismetic envía los productos al PIM. El lote y sus registros se guardan antes de responder `202 RECIBIDO`. La consulta de recepción se hace en `GET /api/v1/productos/sincronizaciones/{idLote}`.
- El mismo `idLote` con el mismo hash devuelve el recibo. Con un hash distinto, la respuesta es `409`.
- La [guía del contrato v1.2](./CDR_AX_QAS_INTEGRATION.md) define el envío de la ruta completa de tres niveles. Los lotes anteriores pueden conservar `codigoLinea`. El transporte admite de 1 a 1.000 productos y hasta 5 MiB por lote.
- En el formato Sismetic se pueden enviar los niveles por separado o en `categorizacion`. Cuando se omite `idLote`, el PIM genera un identificador. El monitor registra advertencias por los niveles faltantes y por `codigoProveedor` ausente.
- La ruta completa informada por AX determina la categoría y la plantilla del SKU. La referencia para las pruebas es la hoja `CATEGORIAS-BUSQUEDA` del Excel de plantillas compartido por Casa del Rulimán.
- Los productos nuevos de AX deben crearse en el PIM. Después se completan los datos faltantes de la plantilla mediante IA e integraciones. Casa del Rulimán confirmó que AX enviará completos sus campos obligatorios.
- Los campos gobernados por AX conservan autoridad ERP y la edición manual se limita a atributos PIM.
- Los ejemplos de Excel son artículos reales de AX con datos complementarios reales. El preparador de [complementos por plantilla](./IMPORTACION_PLANTILLAS_PIM.md) separa esos campos por SKU y permite revisar las incidencias antes de la carga.
- Cuando falta un valor de AX en un artículo recibido, el PIM avisa qué dato faltó y para qué SKU. Si ya hay un dato en el catálogo se conserva. Un indicador en falso es un valor válido. Esta regla se aplica al plan de cambios, sin modificar el lote original.
- De las 130 plantillas base previstas se recibieron 123. La variante 42.1 se cuenta aparte. Quedan por recibir siete plantillas y por confirmar la entrega de la base de Aplicaciones y la obligatoriedad de la longitud del cordón en las plantillas 113 a 118. Por ahora se conserva la definición del libro.
- Un valor distinto entre AX y Excel crea un conflicto, pone el SKU en revisión y exige que un administrador seleccione el candidato correcto.

El brief «Contrato AX → PIM v1.2» del 30 de noviembre de 2026 remite a la «Especificación Técnica de Integración de Catálogo v2.1» como referencia para estas decisiones. La [guía del contrato](./CDR_AX_QAS_INTEGRATION.md) y el [JSON Schema de negocio](./CDR_PIM_AX_v1.2_schema.json) están disponibles en el repositorio.

## Validaciones para la carga histórica

El [procesador del catálogo](./PROCESAMIENTO_CATALOGO.md) permite simular y aplicar un lote, activar entregas nuevas o seleccionar un punto de inicio. La automatización se instala en pausa. Los criterios conservadores del procesador se pueden validar con un lote controlado mientras se confirman los siguientes puntos de negocio.

| #   | Regla                               | Propuesta pendiente de confirmación                                                                       |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1   | Identidad del producto              | Usar `codigoArticulo` como SKU del PIM, conservando los ceros iniciales.                                  |
| 2   | Nombre obligatorio                  | Usar `descripcion` al crear el SKU, o `codigoProveedor` si falta. Conservar el nombre en actualizaciones. |
| 5   | Mensajes antiguos                   | Usar `fechaModificacion` y descartar la fila como `ANTIGUO` si es anterior a la última aplicada.          |
| 6   | Mapeo exacto de categoría           | Validar con un lote de Sismetic la correspondencia entre la ruta de AX y el árbol compartido.             |
| 7   | Resultado por producto              | `CREADO`, `ACTUALIZADO`, `SIN_CAMBIOS`, `ANTIGUO`, `RECHAZADO` o `CONFLICTO`.                             |
| 8   | Frecuencia y reintentos             | Cambios cada 15 minutos y carga inicial en lotes de hasta 1.000. Confirmar la ventana de reintentos.      |
| 9   | Seguridad y conectividad productiva | Red privada o VPN y credencial propia de producción. Confirmar el mecanismo de rotación.                  |
| —   | Bajas                               | Marcar `bloqueadoVenta` y `bloqueadoCompra` como `true`.                                                  |
| —   | Frecuencia y tipo de aplicación     | Confirmar las listas publicadas y el significado de los códigos de frecuencia.                            |
| —   | Excepciones de autoridad ERP        | Tratar tipo de aplicación, marca y especificación técnica como ERP también en las plantillas 4, 46 y 35.  |
| —   | Categorías                          | Validar la ruta de CLEANERS y el nivel 1 de VOLANTE MOTOR con el árbol de AX.                             |

Antes de la aplicación al catálogo, regenerar el manifiesto desde el último libro confirmado y definir la migración de SKU de las plantillas 22.x, 23.x y 42.x, incluida la reasignación del slug 42.1 a CLEANERS.

Completar además el mapeo de `codigoProveedor` y su alcance de unicidad por proveedor o marca, la normalización y precedencia de la marca y el tratamiento de la ruta `ADQUISICIONES/MERCADERÍAS`. La asociación al grupo de equivalencia requiere definir el alta y el tratamiento de conflictos. Conservar la fecha de modificación de AX como dato de origen y confirmar el uso de la fecha de creación.

El receptor conserva el historial independientemente de si está activo el procesamiento. Código de aduana, medidas, homólogos y OEM requieren una versión posterior del contrato. EAN, peso y unidades por caja se mantienen bajo la autoridad de usuario o fuente externa según la plantilla.
