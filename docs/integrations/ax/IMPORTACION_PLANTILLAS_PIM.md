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

## Previsualizar relaciones

1. En Importaciones, abre una nueva importación y selecciona OEM, Homólogos o Aplicaciones. Sube el libro XLSX del cliente. Repite la operación por destino.
2. Comprueba el nombre de la hoja, las filas que se enviarán a validación y los avisos con sus números de fila originales. En el diseño con encabezados desde C10 se apartan los homólogos sin marca y las repeticiones exactas de OEM. Las celdas numéricas con formato científico se apartan hasta contar con los códigos originales como texto. El archivo de origen se conserva.
3. Revisa el mapeo y la vista previa. ACTIVO e INACTIVO se aplican al campo de actividad. La aprobación es independiente. Una marca compuesta con barra se mantiene tal como figura en el archivo. La API valida la existencia del grupo y las reglas del destino antes de la confirmación.

El navegador acepta hasta 16 MB de XLSX para relaciones y procesa la hoja elegida localmente. Se mantienen los límites de 2 MB por carga de datos y 10 000 registros. Los archivos de una hoja y las exportaciones Datos con Instrucciones siguen admitiendo encabezados en la primera fila. La carga por categoría mantiene el límite de 2 MB.

## Interpretar el monitor

En Integraciones, tanto el monitor como el detalle de lotes muestran los códigos distintos de todo el histórico AX y cuántos coinciden con un SKU actual. La comparación es exacta, conserva los ceros iniciales e incluye productos sin plantilla. Los registros adicionales pueden ser reenvíos o cambios. La tabla y el CSV del lote indican la coincidencia de cada fila.

Una coincidencia no acredita que el lote haya actualizado el producto. La recepción y la comparación son independientes de la aplicación al catálogo. Para conciliar una entrega concreta se deben identificar sus lotes, porque el histórico también incluye pruebas.
