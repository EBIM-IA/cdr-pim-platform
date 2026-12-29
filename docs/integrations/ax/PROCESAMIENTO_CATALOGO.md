# Procesar lotes de AX en el catálogo

La migración 0064 instala el control en pausa. La recepción sigue respondiendo `202 RECIBIDO` después de guardar el lote original. El proceso de catálogo tiene un resultado independiente y conserva el recibo de AX.

## Primera ejecución

1. En **Integraciones → Lotes Sismetic / AX**, selecciona un lote o escribe su identificador exacto. El listado muestra las últimas 50 recepciones. Comprueba el origen y la hora. Selecciona una entrega de negocio identificada, ya que el histórico puede incluir pruebas.
2. Usa **Simular este lote**. Revisa los códigos, las altas, los cambios y los motivos de revisión. La simulación no escribe en el catálogo. Si se modifica el plan antes de confirmar, la API solicita una nueva simulación.
3. Usa **Confirmar y procesar solo este lote** para aplicar las filas aptas del lote seleccionado. Comprueba el resultado en la tabla, el CSV y Productos. Una segunda confirmación del mismo lote devuelve el resultado guardado. Un conflicto o rechazo no modifica el SKU.
4. Para automatizar, la API debe estar configurada en modo `AX_INTEGRATION_MODE=inbound`. Elige el alcance y confirma por separado. **Activar solo lotes nuevos** empieza desde la activación. **Activar desde este lote** incluye los lotes pendientes con fecha de recepción igual o posterior a la del seleccionado y los envíos futuros, de todos los orígenes del buzón. El alcance incluye los empates de hora. No se filtra por nombre de lote ni se descartan automáticamente pruebas.
5. **Pausar automático** detiene la selección de nuevos lotes. Se conservan los cambios confirmados. **Reanudar pendientes** mantiene el punto de inicio anterior e incluye lo recibido durante la pausa. Usa **Actualizar lote** para consultar los resultados.

La simulación y el procesamiento requieren la recepción de AX habilitada y los permisos de administración, gestión de integraciones y escritura del catálogo. La credencial de transporte de AX solo sirve para recepción y consulta de recibos.

## Criterios operativos

- Se compara el SKU exacto, incluidos ceros iniciales. Los códigos con espacios extremos, las colisiones de mayúsculas y los identificadores de otro producto se apartan. Las altas son borradores. El nombre inicial se obtiene de descripción, código de proveedor o SKU, en ese orden. Los nombres y estados existentes se conservan.
- Se normalizan mayúsculas, tildes y espacios en la ruta de categorías. Solo se asigna automáticamente una plantilla activa de categoría final con una coincidencia única. Si el tercer nivel repite el segundo, también se busca la ruta de dos niveles cuando no exista una de tres. Sin coincidencia única se crea la ficha básica sin plantilla y se indica el motivo de revisión. No se reasignan plantillas ni se crean grupos de equivalencia.
- Se aplican marca, descripción y atributos de texto o indicadores de autoridad ERP habilitados en la plantilla. El unificador puede guardarse como atributo ERP. Cambiar el unificador o contradecir una pertenencia a grupo requiere revisión. Los campos vacíos no borran información y los indicadores en falso se conservan. Los atributos de autoridad PIM se excluyen. Las discrepancias con datos locales protegidos se apartan.
- La fecha de modificación de AX determina el orden por artículo. Se omiten versiones antiguas y se detectan reenvíos idénticos. Una versión con la misma fecha y contenido diferente genera un conflicto. La falta de fecha o un valor de lista inválido se marca como rechazo. El resultado de un lote ya procesado es definitivo. Para corregir una fila se requiere resolver la causa y procesar una nueva entrega.
- Los códigos de resultado son `CREADO`, `ACTUALIZADO`, `SIN_CAMBIOS`, `ANTIGUO`, `CONFLICTO` y `RECHAZADO`. El contador de revisión incluye las altas sin plantilla y se superpone con el de altas. Las advertencias de recepción siguen visibles por separado.

## Operación técnica

La sesión de usuario accede a `/api/integrations/ax/catalog` en la web. El servidor reenvía al endpoint privado `/api/v1/integrations/ax/catalog`. POST simula o confirma un lote mediante el identificador y la huella de la simulación. PUT configura el alcance con control de revisión. Las rutas públicas de Sismetic conservan su contrato.

La API procesa un lote por transacción serializable. Una fila de control compartida coordina las instancias y la clave primaria del resultado impide procesar dos veces el mismo lote. Se conserva la versión de origen por producto y el resultado por fila. La auditoría registra altas, cambios y configuración. Ante un error de infraestructura se revierte el lote completo. El proceso automático reintenta con espera creciente hasta un minuto. Si el error persiste, pausa el procesamiento y revisa el primer lote pendiente y la conexión.

La prueba de integración `apps/api/test/integration/ax-catalog.spec.ts` usa PostgreSQL aislado y comprueba el listado real de Productos con 40.000 SKU ficticios y 1.000 reenvíos. No representa el total recibido en QAS.
