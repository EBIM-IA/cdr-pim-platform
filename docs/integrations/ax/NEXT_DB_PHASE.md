# AX → PIM — decisiones para aplicar los datos al catálogo

## Resuelto

- AX/Sismetic envía los productos al PIM. El lote y sus registros se guardan antes de responder `202 RECIBIDO`. La consulta de recepción se hace en `GET /api/v1/productos/sincronizaciones/{idLote}`.
- El mismo `idLote` con el mismo hash devuelve el recibo. Con un hash distinto, la respuesta es `409`.
- La [guía del contrato v1.2](./CDR_AX_QAS_INTEGRATION.md) define la recepción de los 13 atributos ERP de la plantilla PIM (4), cuatro campos del sobre y tres campos adicionales de producto (`codigoLinea`, `descripcion` y `fechaModificacion`). El transporte admite 1–100 productos y 512 KiB por lote.
- El formato Sismetic permite recibir sin `idLote`, `codigoProveedor` ni `codigoLinea`. El PIM devuelve el identificador generado y registra advertencias por códigos de producto ausentes. El texto de `categorizacion` aporta los nombres de cada nivel al monitor.
- La categoría de tercer nivel de AX determina la categoría y la plantilla del SKU.
- Los campos gobernados por AX conservan autoridad ERP y la edición manual se limita a atributos PIM.
- Un valor distinto entre AX y Excel crea un conflicto, pone el SKU en revisión y exige que un administrador seleccione el candidato correcto.

El brief «Contrato AX → PIM v1.2» del 30 de noviembre de 2026 remite a la «Especificación Técnica de Integración de Catálogo v2.1» como referencia para estas decisiones. La [guía del contrato](./CDR_AX_QAS_INTEGRATION.md) y el [JSON Schema de negocio](./CDR_PIM_AX_v1.2_schema.json) están disponibles en el repositorio.

## Confirmaciones para aplicar datos al catálogo

| #   | Regla                               | Propuesta pendiente de confirmación                                                                       |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1   | Identidad del producto              | Usar `codigoArticulo` como SKU del PIM, conservando los ceros iniciales.                                  |
| 2   | Nombre obligatorio                  | Usar `descripcion` al crear el SKU, o `codigoProveedor` si falta. Conservar el nombre en actualizaciones. |
| 4   | Ausente / `null` / vacío            | Enviar todas las claves como foto completa. Un valor `null` borra el dato ERP al aplicar el lote.         |
| 5   | Mensajes antiguos                   | Usar `fechaModificacion` y descartar la fila como `ANTIGUO` si es anterior a la última aplicada.          |
| 6   | Mapeo exacto de categoría           | Usar `codigoLinea` como código de categoría de nivel 3. CDR entrega los códigos de referencia.            |
| 7   | Resultado por producto              | `CREADO`, `ACTUALIZADO`, `SIN_CAMBIOS`, `ANTIGUO`, `RECHAZADO` o `CONFLICTO`.                             |
| 8   | Frecuencia y reintentos             | Cambios cada 15 minutos y carga inicial en lotes de 100. Confirmar la ventana de reintentos.              |
| 9   | Seguridad y conectividad productiva | Red privada o VPN y credencial propia de producción. Confirmar el mecanismo de rotación.                  |
| —   | Bajas                               | Marcar `bloqueadoVenta` y `bloqueadoCompra` como `true`.                                                  |
| —   | Frecuencia y tipo de aplicación     | Confirmar las listas publicadas y el significado de los códigos de frecuencia.                            |
| —   | Excepciones de autoridad ERP        | Tratar tipo de aplicación, marca y especificación técnica como ERP también en las plantillas 4, 46 y 35.  |
| —   | Especificación técnica vacía        | Aceptar `null` y dejar el campo pendiente en la completitud del SKU.                                      |
| —   | Categorías                          | Crear CLEANERS en AX con ruta y `codigoLinea` y completar el nivel 1 de VOLANTE MOTOR.                    |

Antes de la aplicación al catálogo, regenerar el manifiesto desde la plantilla PIM (4) confirmada y definir la migración de SKU de las plantillas 22.x, 23.x y 42.x, incluida la reasignación del slug 42.1 a CLEANERS.

Completar además el mapeo de `codigoProveedor` y su alcance de unicidad por proveedor o marca, la normalización y precedencia de la marca y el tratamiento de la ruta `ADQUISICIONES/MERCADERÍAS`. La asociación al grupo de equivalencia requiere definir el alta y el tratamiento de conflictos. Conservar la fecha de modificación de AX como dato de origen y confirmar el uso de la fecha de creación.

El receptor seguirá guardando lotes en el buzón mientras se confirman estas reglas y se implementa el procesador. Código de aduana, medidas, homólogos y OEM requieren una versión posterior del contrato. EAN, peso y unidades por caja se mantienen bajo la autoridad de usuario o fuente externa según la plantilla.
