# Plantillas PIM y comparación con AX

## Revisar la estructura del libro

Desde la raíz del repositorio, con Python 3 y openpyxl, genera un JSON separado para revisión local.

```bash
python3 scripts/generate-client-template-manifest.py --schema-only "$LIBRO" /tmp/estructura-pim.json
(cd apps/api && node --require tsx/cjs -e 'require("./src/database/client-template-manifest.ts").assertClientTemplateManifest(require("/tmp/estructura-pim.json"))')
python3 -B -m unittest scripts/test_generate_client_template_manifest.py
```

La opción `--schema-only` conserva la matriz de categorías, las variantes y las reglas por rol. Los tipos se basan en la definición de la columna, incluso si la longitud en mm o el peso en lb carecen de ejemplos. EAN y Código EAN comparten clave. Las columnas Predeterminado repetidas se distinguen por sección. Una sección ambigua detiene el proceso.

Este JSON excluye productos y relaciones. El proceso no publica plantillas ni modifica el manifiesto de demostración. Antes de usarlo para una migración hay que revisar los avisos de categorías incompletas, archivos sin correspondencia, tipos de archivo compartidos y peso clasificado como archivo. El peso en kg se conserva como texto en ese último caso. El modo completo mantiene las validaciones de identificación de productos, duplicados y referencias.

## Preparar datos complementarios de artículos reales

Genera la estructura con la versión actual del script para conservar la posición de cada columna. Desde la raíz del repositorio, usa el mismo libro y un nombre de ZIP nuevo.

```bash
python3 -B -m unittest scripts/test_prepare_pim_enrichment.py
python3 -B scripts/prepare_pim_enrichment.py "$LIBRO" /tmp/estructura-pim.json /tmp/complementos-pim.zip --expected 130 --assignments "$ASIGNACIONES"
```

El archivo opcional de asignaciones contiene únicamente decisiones confirmadas por SKU exacto, por ejemplo `{"0001":"42.1"}`. Omite `--assignments "$ASIGNACIONES"` si aún no hay decisiones. El preparador comprueba el SHA-256 del Excel y cuenta variantes adicionales por separado al calcular las siete plantillas base pendientes.

Cada CSV identifica artículos por SKU y contiene solo atributos de autoridad PIM importables por Administración. Las celdas vacías y el guion de borrado se omiten. La asignación automática requiere una sola plantilla coincidente con los tres niveles de categoría y la hoja. Las rutas ambiguas y los SKU repetidos quedan fuera salvo asignación explícita. Los valores compartidos contradictorios o sin unificador fiable se apartan, igual que números dudosos y errores de Excel.

Descomprime el ZIP y revisa `revision.json`. Allí se indican las filas de origen de cada CSV, rutas por resolver, incidencias y campos obligatorios sin dato en el libro. Un faltante en el Excel puede estar cubierto en el PIM. En **Importaciones**, selecciona la categoría y la plantilla correspondientes, comprueba el mapeo y abre la vista previa del CSV. Verifica los SKU, los permisos del usuario, las diferencias frente a valores existentes y los grupos afectados antes de confirmar. La preparación local no publica plantillas ni escribe en el catálogo.

## Previsualizar relaciones

1. En Importaciones, abre una nueva importación y selecciona OEM, Homólogos o Aplicaciones. Sube el libro XLSX del cliente. Repite la operación por destino.
2. Comprueba el nombre de la hoja, las filas que se enviarán a validación y los avisos con sus números de fila originales. En el diseño con encabezados desde C10 se apartan los homólogos sin marca y las repeticiones exactas de OEM. Las celdas numéricas con formato científico se apartan hasta contar con los códigos originales como texto. El archivo de origen se conserva.
3. Revisa el mapeo y la vista previa. ACTIVO e INACTIVO se aplican al campo de actividad. La aprobación es independiente. Una marca compuesta con barra se mantiene tal como figura en el archivo. La API valida la existencia del grupo y las reglas del destino antes de la confirmación.

El navegador acepta hasta 16 MB de XLSX para relaciones y procesa la hoja elegida localmente. Se mantienen los límites de 2 MB por carga de datos y 10 000 registros. Los archivos de una hoja y las exportaciones Datos con Instrucciones siguen admitiendo encabezados en la primera fila. La carga por categoría mantiene el límite de 2 MB.

## Interpretar el monitor

En Integraciones, tanto el monitor como el detalle de lotes muestran los códigos distintos de todo el histórico AX y cuántos coinciden con un SKU actual. La comparación es exacta, conserva los ceros iniciales e incluye productos sin plantilla. Los registros adicionales pueden ser reenvíos o cambios. La tabla y el CSV del lote indican la coincidencia de cada fila.

Una coincidencia no acredita que el lote haya actualizado el producto. La recepción y la comparación son independientes de la aplicación al catálogo. Para conciliar una entrega concreta se deben identificar sus lotes, porque el histórico también incluye pruebas.
