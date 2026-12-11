# Consulta del catálogo por Narviz en QAS

La especificación PIM–eCommerce v0.2 del 20 de noviembre de 2026 documenta las rutas de producto, búsqueda, datos comerciales y archivos. En la reunión del 2 de diciembre CDR confirmó que el eCommerce consultará productos y usará el buscador del PIM. CDR descartó la integración de pedidos en esa reunión.

CDR propuso probar la consulta desde la tienda después de la primera carga de artículos de Sismetic. Cuando los artículos estén incorporados al catálogo, CDR podrá elegir qué SKU publicados autoriza para la prueba con Narviz.

## Configuración del ambiente

- Configurar `ECOMMERCE_QAS_EMAIL` con una cuenta técnica separada de los usuarios del PIM.
- Inyectar `ECOMMERCE_QAS_PASSWORD` desde el almacén de secretos. Usar un secreto aleatorio de al menos 32 caracteres. La rotación de la clave también invalida los JWT emitidos con la anterior.
- Configurar `ECOMMERCE_QAS_PRODUCT_IDS` con los UUID de prueba autorizados por CDR, separados por comas. Solo se consultan los productos en esa lista que estén en estado `published`.

Los tres valores se configuran juntos y solo en QAS. Sin ellos, el acceso técnico está deshabilitado. La URL compartida y el acceso al ambiente se acuerdan con Narviz por el canal de integración.

## Validación de las rutas compartidas

| Ruta                          | Alcance del acceso técnico                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/auth/login`     | Recibe `email` y `password`. Devuelve un JWT de 15 minutos en `accessToken`, `expiresIn` y el `actor` técnico.                                                                                                                                    |
| `GET /api/v1/auth/me`         | Comprueba el token Bearer y devuelve la identidad con capacidades `catalog:read` e `identity:self:read`. `roles` está vacío para la cuenta técnica.                                                                                               |
| `GET /api/v1/products`        | Lista y pagina el conjunto autorizado. La consulta textual utiliza SKU, nombre y marca.                                                                                                                                                           |
| `GET /api/v1/products/{id}`   | Devuelve el producto autorizado por UUID. Si está fuera del alcance, devuelve `404`.                                                                                                                                                              |
| `GET /api/v1/search/semantic` | Permite validar el mismo esquema `query`, `model`, `dimensions` y `hits`. En el perfil técnico de QAS ejecuta coincidencias textuales sobre SKU, nombre y marca. Devuelve `model: "catalog-text"`, `dimensions: 0` y `score: 1` por coincidencia. |

El producto base conserva el esquema compartido, con `description: null` y el identificador SKU. Los resultados de búsqueda conservan `productId`, `sku`, `name` y `score`. El perfil de QAS comprueba transporte y estructura sin consultar el índice vectorial interno.

El PIM devuelve los resultados de la búsqueda. El eCommerce controla cómo se muestran y las acciones que siguen en la tienda, como abrir una ficha o solicitar una cotización.

Validar con un SKU autorizado y otro fuera de alcance, una consulta sin resultados y un token vencido. Verificar que la cuenta solo pueda usar los `GET` de la tabla. Para la migración inicial de fotos desde PrestaShop se usa el puente de Narviz, que tiene su propia [guía de validación](./IMAGENES_ECOMMERCE.md).

## Definiciones para completar el canal

CDR y Narviz deben aprobar el universo productivo, los atributos y activos que pueden salir del PIM y el tratamiento de variantes, nulos y productos retirados. La consulta de atributos, nombres y descripciones comerciales, documentos e imágenes requiere esas reglas para habilitarse a la cuenta técnica. La equivalencia de la búsqueda IA requiere un índice restringido a contenido autorizado del canal y la validación de las consultas del cliente. El aviso incremental y su política de entrega y reintentos siguen sujetos al acuerdo entre ambos equipos.
