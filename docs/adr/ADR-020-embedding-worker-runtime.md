# ADR-020 — Runtime de indexación para el worker

**Estado:** Aceptado para implementación. Complementa ADR-003 y ADR-006.

El worker de importación ya reutiliza los adaptadores de API a través de un punto de composición sin HTTP. La generación de embeddings necesita esa misma base de datos, el repositorio de catálogo, el proveedor configurado y el índice vectorial.

El worker usa un segundo punto de composición de API que construye estas dependencias sin arrancar Nest. La conexión del worker conserva los controles de identidad de base de datos y TLS verificado de los entornos hospedados. Los trabajos individuales siguen en SQS.

La reconciliación periódica del índice consulta productos sin vector o con una huella distinta para el modelo configurado. No almacena una cola de trabajo en PostgreSQL. El límite por réplica lo fija el operador y su valor inicial es cero. Se conserva la misma representación del producto y la misma clave de modelo en la API y en el worker.

Esta composición reemplaza la extracción anticipada de un paquete de base de datos mencionada en ADR-003. Evita mover las tablas y puertos de sus módulos actuales y conserva la posibilidad de extraer los adaptadores si aparecen más consumidores que lo requieran.
