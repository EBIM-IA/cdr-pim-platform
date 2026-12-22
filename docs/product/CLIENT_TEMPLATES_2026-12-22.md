# Revisión del PIM · 22 de diciembre de 2026

**Se recibieron 124 de 130 números de plantilla (95,4 %).** La matriz marca las 27 hojas del tramo 98–124 como completadas. El libro completo aún falla en la prueba de carga local. La entrega permite avanzar en la configuración y las pruebas, con las correcciones indicadas abajo.

El tramo se identificó por numeración consecutiva y por las 27 altas anunciadas. El manifiesto de pruebas disponible para comparar corresponde a octubre, cuando había 52 hojas de plantilla y 97 SKU. Los 97 siguen en el libro actual. Falta la versión inmediatamente anterior para comprobar el cambio exacto de esta entrega.

## Resultado de las pruebas locales

| Control                                                | Lote 98–124 | Libro completo |
| ------------------------------------------------------ | ----------: | -------------: |
| Hojas de plantilla                                     |          27 |            125 |
| Campos con encabezado, sumados por hoja                |         947 |          4.505 |
| Filas con SKU y código unificador                      |          28 |          1.257 |
| SKU distintos                                          |          28 |          1.255 |
| Hojas que pasan individualmente tal como llegaron      |          13 |             89 |
| Hojas que pasan al omitir rótulos en la columna de SKU |          26 |            115 |
| Hojas con alguna regla de campo vacía                  |          17 |             68 |
| Hojas con peso marcado como archivo o imagen           |          21 |             43 |

La variante **42.1** lleva el total a 125 hojas de plantilla. Con las ocho auxiliares hay 133 hojas. En la columna I de `CATEGORIAS-BUSQUEDA` constan 120 números base. La columna J marca 115 como completados y cinco como pendientes. Otros cuatro números tienen hoja propia y carecen de asignación en la matriz. Las seis plantillas anunciadas para esta semana siguen pendientes de entrega y su identidad queda por confirmar.

Las pruebas usaron el generador del proyecto y el validador de la API en memoria. La primera aisló cada hoja con la matriz. La segunda excluyó 31 rótulos «PLANO REFERENCIAL» y uno «BUJE» sin código unificador. Las 115 hojas que pasaron también superaron la prueba juntas con 172 filas de ejemplo y las ocho auxiliares. Este resultado mide la estructura que acepta el sistema. Los 115 números base marcados como completados corresponden a un recuento distinto.

## Decisiones que necesita el equipo del cliente

1. **Aclarar los dos diámetros de la hoja 109, Acople manzana.** Z11 y AB11 producen la misma clave de atributo al eliminar la puntuación. Z12 y AB12 contienen valores diferentes. Confirmar el significado y la unidad de cada valor. Esta hoja detiene la prueba conjunta de las 27.
2. **Resolver dos SKU con categorías diferentes.** Un SKU figura en 86!C927 y 100!C12. Otro figura en 86!C223 y 111!C12. Los códigos de proveedor también coinciden. Confirmar la categoría de cada SKU y si las 1.070 filas de la hoja 86 son ejemplos o datos de catálogo.
3. **Completar las reglas de campo.** En 15 de las 27 hojas hay 60 campos con las ocho reglas vacías, incluidos tipo, obligatoriedad y permisos. Otros 38 campos tienen una regla pendiente. Entre ellos está la visibilidad de Ecommerce para Compras en L8 de las hojas 114–124. La tabla inferior identifica las columnas.
4. **Revisar el bloque de documentos y peso.** Las hojas 98–113 clasifican el peso en kg como archivo o imagen y las 115–119 clasifican el peso en lb como imagen. En 98–113 también aparece la ficha técnica como alfanumérica. Confirmar la alineación de las columnas antes de activar estas reglas.
5. **Confirmar la exigencia del EAN y las fuentes.** Los 28 ejemplos tienen el EAN obligatorio vacío o con guion, en S salvo la hoja 105, que usa AH. En total se identificaron 104 valores obligatorios sin dato en esas filas. La matriz deja E–H vacías en las 27 altas y D vacía en 21. Los 28 ejemplos indican aplicación industrial.
6. **Conciliar la matriz.** En las hojas 103 y 111 la categoría del ejemplo difiere del nombre de la matriz. La 103 dice «Sistema» en singular y la matriz usa «Sistemas». La 111 añade «Sincrónica». La tabla siguiente detalla las incidencias anteriores al lote.

## Correspondencias y campos del resto del libro

| Hoja                      | Evidencia y resolución pendiente                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 88 · Convertidor de óxido | I4 de la matriz está vacía y J4 indica incompleto. F12:H12 del ejemplo indica aislamiento térmico. Confirmar la ruta.                                        |
| 89 · Cadenas              | I250 está vacía y J250 indica incompleto. Los ejemplos corresponden a cadena.                                                                                |
| 90 · Candado              | Las filas 251 y 254 de la matriz contienen candado y medio candado sin número. La hoja presenta ambas descripciones. Confirmar si comparten plantilla.       |
| 91 · Inserto              | El ejemplo usa la ruta de la fila 243 de la matriz, ya asignada a la 108. Confirmar si son variantes. Este es el primer fallo al procesar el libro completo. |
| 92–96                     | Las cinco hojas existen y J30, J35, J56, J61 y J71 indican pendiente industrial. En la 94, H12 dice bomba manual hidráulica y la matriz indica engrasadora.  |
| 39, 42, 42.1 y 51         | Se repite «Predeterminado» en W11/X11, AF11/AG11, AA11/AB11 e Y12/Z12, respectivamente. Cada par genera una clave duplicada.                                 |
| 57 · Volante bimasa       | Falta la categoría principal en A239 de la matriz. El ejemplo de la hoja indica transmisión automotriz.                                                      |
| 86 · Banda en V           | Además de los dos SKU compartidos con el lote nuevo, nueve códigos de proveedor se repiten dentro de la hoja. Véanse las filas más abajo.                    |
| 87 · Tubulares            | Las filas 8 y 9 contienen tipo y obligatoriedad en lugar de las vistas de Compras y Ventas. Los cinco ejemplos difieren de la ruta de la matriz.             |
| Matriz, filas 94 y 97     | Se repite la ruta de pistola neumática sin número asignado.                                                                                                  |

La segunda prueba individual falla en diez hojas. Cuatro carecen de número en la matriz (88–91), cinco repiten una clave de atributo (39, 42, 42.1, 51 y 109) y una repite códigos de proveedor (86). Las demás observaciones pueden pasar la validación técnica y, aun así, afectar los datos.

## Control por plantilla nueva

«Reglas» cuenta los campos con algún vacío entre tipo, obligatoriedad, fuente, réplica, ficha técnica y las tres vistas por rol. «Sin tipo» identifica las columnas que también carecen de obligatoriedad. «Peso» señala la columna clasificada como archivo o imagen. «Rótulo» indica la celda que se excluyó de la prueba en memoria. El guion indica que esa incidencia no se encontró.

| Hoja                            | Fila en matriz | Ejemplos | Reglas | Sin tipo                                | Peso | Rótulo   |
| ------------------------------- | -------------: | -------: | -----: | --------------------------------------- | ---- | -------- |
| 98. MICROMETRO                  |             87 |        1 |      8 | X, Y, Z, AC, AE, AF, AG, AH             | AN   | C14      |
| 99. MEDIDOR DE VIBRACIONES      |             86 |        1 |     11 | X, Y, Z, AA, AD, AF, AG, AH, AI, AJ, AK | AQ   | C14      |
| 100. MEDIDOR DE BANDAS          |             85 |        1 |      3 | X, AA, AC                               | AI   | C14      |
| 101. TUERCA HIDRAULICA DE MONTA |            111 |        1 |      7 | X, AA, AB, AC, AD, AF, AG               | AM   | C14      |
| 102. RECOGEDOR FLEXIBLE MAGNETI |            104 |        1 |      2 | Z, AA                                   | AH   | C14      |
| 103. SISTEMA DE LUBRICACION     |            108 |        1 |      9 | X, Y, AB, AD, AE, AF, AG, AH, AI        | AO   | C14      |
| 104. PIÑON                      |            258 |        1 |      0 | —                                       | AI   | C14      |
| 105. POLEA INDUSTRIAL           |            259 |        1 |      0 | —                                       | AU   | R15      |
| 106. ACOPLE BUJE                |            240 |        1 |      0 | —                                       | AG   | C13, C14 |
| 107. ACOPLE DE CADENA           |            241 |        1 |      0 | —                                       | AG   | C13      |
| 108. ACOPLE INSERTO             |            243 |        1 |      0 | —                                       | AG   | C13      |
| 109. ACOPLE MANZANA             |            244 |        1 |      0 | —                                       | AI   | C13      |
| 110. REDUCTOR                   |            260 |        1 |      0 | —                                       | AZ   | C13      |
| 111. DE DISTRIBUCION            |            247 |        1 |      0 | —                                       | AF   | —        |
| 112. ACANALADA                  |            245 |        1 |      0 | —                                       | AE   | —        |
| 113. CALENTADOR DE INDUCCION    |             23 |        2 |      0 | —                                       | AS   | C14      |
| 114. CARBON                     |            183 |        1 |      7 | Y, AB, AC, AI                           | —    | —        |
| 115. GRAFITO                    |            184 |        1 |      5 | Y                                       | AI   | —        |
| 116. KEVLAR GRAFITO             |            185 |        1 |      5 | Y                                       | AI   | —        |
| 117. SINTETICO GRAFITADO        |            186 |        1 |      5 | Y                                       | AI   | —        |
| 118. TEFLON                     |            188 |        1 |      5 | Y                                       | AI   | —        |
| 119. TEFLON GRAFITO             |            189 |        1 |      5 | Y                                       | AI   | —        |
| 120. CAUCHO                     |            191 |        1 |      4 | —                                       | —    | —        |
| 121. DE NEOPRENO                |            193 |        1 |      4 | —                                       | —    | —        |
| 122. DE GRAFITO                 |            192 |        1 |      8 | W, X, Y, AA, AH                         | —    | —        |
| 123. TELA-CINTA FIBRA DE VIDRIO |            195 |        1 |      6 | V, W, X, Y, AE                          | —    | —        |
| 124. SINTETICA                  |            196 |        1 |      4 | AF                                      | —    | —        |

## Prueba de conservación de datos

Al excluir temporalmente la hoja 109 y los rótulos, las otras 26 hojas nuevas pasaron juntas con 27 ejemplos. La comparación con los valores originales reveló dos fallos de lectura.

- El generador omitió **15 pesos con dato** en las hojas 98–105, 113 y 115–119. El control local conserva los valores y la columna de cada uno.
- El voltaje de 113!AH12 presenta un formato de tiempo. La prueba lo convirtió en una duración expresada en días. El dato requiere validar su formato y unidad. También se detectaron formatos horarios en 75!U12 y 76!AO12:AQ12.

Las hojas 22, 23, 66 y 113 emplean encabezados parciales adicionales. En la hoja 113, AJ11 indica kVA y el ejemplo de AJ22 expresa su dato en kW bajo el encabezado de la fila 21. La fila 17 de la hoja 66 contiene datos de un bloque sin SKU ni unificador.

El libro contiene 30 errores de Excel `#VALUE!`. Siete corresponden a «Plano» en la hoja 1, columna AI, filas 15, 16, 25 y 28 a 31. Los otros 23 están fuera de las filas con SKU y unificador. La hoja 11 repite rótulos de sección en 47.746 filas al final, sin SKU. El recuento de productos excluye esas filas.

### Códigos de proveedor repetidos dentro de la hoja 86

| Número de incidencia | Celdas      |
| -------------------: | ----------- |
|                    1 | D38 y D713  |
|                    2 | D100 y D730 |
|                    3 | D131 y D691 |
|                    4 | D173 y D774 |
|                    5 | D269 y D685 |
|                    6 | D353 y D628 |
|                    7 | D442 y D897 |
|                    8 | D745 y D749 |
|                    9 | D827 y D839 |

## Comprobación del ZIP y de las relaciones

Se verificaron los 27 archivos mediante el control de integridad del ZIP. Hay 26 contenidos distintos. El Excel extraído coincide byte por byte con el original.

- **Homólogos y OEM.** Hay tres ejemplos por hoja, una aplicación y nueve filas de código unificador. Los registros de las cuatro hojas coinciden con el manifiesto local de octubre. Los archivos definitivos anunciados siguen pendientes.
- **Fichas.** Hay ocho fichas técnicas PDF y tres diseños de CDR en PDF y AI. Los tres pares de diseños coinciden en texto. Se localizaron cuatro referencias por SKU en la hoja de grasas y una en la hoja de rodamientos.
- **Sinónimos.** El PDF contiene 17 términos de AX y 29 asociaciones. Una expresión aparece vinculada a dos términos distintos.
- **Prefijos y sufijos.** Hay siete PDF y dos fotografías. Dos PDF son idénticos. Se detectaron diferencias de designación entre los ejemplos de búsqueda y una referencia comparativa. Deben verificarse por marca y serie.
- **Textos.** Se identificaron dos casos de búsqueda y un enlace externo a catálogos. La revisión abarcó los archivos contenidos en el ZIP. El destino del enlace queda fuera de esta comprobación.

## Datos de la revisión

El [control técnico](client-template-audit-2026-12-22.json) contiene los recuentos, resultados agrupados y ubicaciones de las incidencias. Los archivos íntegros de trabajo correspondientes al catálogo recibido permanecen en la carpeta de recepción del proyecto. La carga en QAS está pendiente.

Fuente de los recuentos y referencias de celdas · `PLANTILLAS PIM_OFICIAL 22.12.2026.xlsx`.

SHA-256 del libro recibido: `64feb47846d2618688a184ec5c8d93645b8c93ffd5eb09bb78e2c4f30cbbb309`.
