# Casa del Rulimán — PIM / Catálogo Maestro de Productos

Plataforma especializada en información de productos (PIM) con capacidades de IA,
**independiente del ERP**. Monorepo con la aplicación web, la API y el worker.

> **Estado: plataforma operativa en desarrollo.** La base técnica, la navegación y los
> principales flujos del catálogo están conectados a persistencia real. Los módulos distinguen
> las capacidades disponibles, las reglas funcionales confirmadas y las integraciones que
> todavía dependen de contratos o infraestructura del cliente.
> Ver [KNOWN GAPS](#known-gaps).

---

## Arranque rápido

```bash
nvm use                  # Node 24.19.0 (.nvmrc)
corepack enable          # pnpm 10.19.0 (pinned en package.json)
pnpm install

cp .env.example .env     # placeholders locales — sin secretos reales
chmod 600 .env           # solo tu usuario puede leer credenciales locales

docker compose up -d     # PostgreSQL 16 + pgvector
pnpm db:migrate          # aplica drizzle/*.sql
pnpm db:seed:demo        # opcional: 77 productos de la última plantilla del cliente
pnpm dev                 # web :3100 · api :3001 · worker :3002
```

El repositorio declara la misma versión de Node en `.nvmrc` y `.node-version`. Además,
`engine-strict` y el `preinstall` detienen la instalación inmediatamente si el shell está usando
Node 18 u otra versión anterior a la indicada en `engines.node`.

Abre <http://localhost:3100>. La portada consulta el catálogo mediante la API y presenta un
estado de error explícito si el servicio no está disponible.

El acceso requiere iniciar sesión con `AUTH_LOCAL_EMAIL` y `AUTH_LOCAL_PASSWORD` de tu
`.env`. La cuenta local es un puente temporal: la API rechaza `AUTH_MODE=local` en PRD
siempre, y en QAS solo la acepta con `ALLOW_LOCAL_AUTH_IN_QAS=true`, hasta que se conecte la
fuente de identidad acordada con CDR.

La interfaz incluye catálogo y detalle de productos, además de workspaces conectados al backend para
Categorías, Plantillas, Aplicaciones, Equivalencias, Documentos, Catálogos de productos,
Importaciones, IA y Calidad, Publicación, Integraciones, Reportes y Administración. Cada workspace
consulta una proyección autenticada; cuando una operación de escritura aún carece de reglas o
persistencia, el backend la declara bloqueada y explica la dependencia. El workspace de Catálogos
de productos (#37) permite consultar y compartir PDF vigentes según las capacidades del perfil;
Administración y Compras pueden cargar, editar, dar de baja y restaurar catálogos. Los archivos
se almacenan de forma privada, se valida el PDF y los enlaces verifican vigencia, vencimiento y
revocación. El antimalware y la reconciliación de objetos siguen pendientes para producción.
El navegador consume la API mediante route handlers de Next y
`API_BASE_URL` se resuelve en runtime, por lo que la misma imagen puede promoverse entre ambientes.

|                   |                                      |
| ----------------- | ------------------------------------ |
| Web               | <http://localhost:3100>              |
| API               | <http://localhost:3001/api/v1>       |
| OpenAPI / Swagger | <http://localhost:3001/api/v1/docs>  |
| Worker health     | <http://localhost:3002/health/ready> |

Detalle completo en [`docs/architecture/LOCAL_DEVELOPMENT.md`](docs/architecture/LOCAL_DEVELOPMENT.md).

---

## Arquitectura en una pantalla

**Modular monolith + hexagonal (ports & adapters).** La dependencia apunta siempre hacia
adentro:

```
SISTEMA EXTERNO  →  ADAPTER  →  PORT  →  APPLICATION  →  DOMAIN
```

El dominio no conoce NestJS, PostgreSQL, AWS, OpenAI ni Dynamics AX. Por eso reemplazar el
ERP en unos años es escribir un adapter, no reconstruir el PIM.

```
apps/
  web/      Next.js 15 · React 19 · Tailwind v4 · shadcn/ui
  api/      NestJS 11 · Drizzle · PostgreSQL + pgvector
  worker/   Node 24 · consumidor SQS · reintentos + DLQ

packages/
  contracts/       esquemas Zod compartidos (HTTP + jobs)
  shared/          Result, errores de dominio, logger JSON, UUID, reloj, correlación
  config/          esquemas de entorno validados por app
  messaging/       QueuePort + SqsQueueAdapter + InMemoryQueueAdapter
  storage/         ObjectStoragePort + S3StorageAdapter + InMemoryStorageAdapter
  eslint-config/   baseline + reglas de frontera hexagonal
  tsconfig/        configuraciones TypeScript compartidas
```

Los módulos delimitados de la API son `catalog`, `catalog-schema`, `applications`,
`equivalences`, `product-assets`, `code-affixes`, `search`, `ai`, `imports`, `integrations`,
`identity`, `audit`, `health` y el read model transversal `workspaces`.
El estado real de cada uno está en
[`docs/architecture/MODULE_ARCHITECTURE.md`](docs/architecture/MODULE_ARCHITECTURE.md).

**Las reglas se verifican, no se confían:** `apps/api/test/architecture/boundaries.spec.ts`
falla el build si el dominio importa un framework, si un módulo entra en las tripas de otro,
si alguien lee `process.env` fuera del proveedor de configuración, o si el SDK de OpenAI
aparece fuera de su carpeta de adapter.

---

Los cambios de la reunión del 5 de noviembre y la entrega de diseño del 7 de noviembre se detallan en
[`CLIENT_MEETING_2026-11-05.md`](docs/product/CLIENT_MEETING_2026-11-05.md), incluyendo galerías, verificación de aplicaciones y descripciones comerciales por variante.

La navegación superior, el nuevo Inicio y la ficha de Compras y Ventas de la entrega del 12 de noviembre están documentados en
[`CLIENT_MEETING_2026-11-12.md`](docs/product/CLIENT_MEETING_2026-11-12.md), con sus migraciones y pendientes de coordinación.

La entrega del 15 de noviembre y las diferencias del informe v3 se siguen en
[`DESIGN_ALIGNMENT_2026-11-16.md`](docs/product/DESIGN_ALIGNMENT_2026-11-16.md): agrupación por código unificador,
secciones de ficha/PDF, visibilidad por SKU, columnas adicionales de aplicaciones, gobierno de categorías y módulos,
reportes y seguimiento de importaciones. Las importaciones asíncronas usan SQS y el worker con acceso a PostgreSQL;
el modo local en memoria conserva la confirmación síncrona. Las dependencias pendientes de CDR siguen explícitas.

La alineación con el diseño aprobado del 17 de noviembre, incluido el nuevo editor de fichas PDF (#38), se documenta en
[`DESIGN_ALIGNMENT_2026-11-20.md`](docs/product/DESIGN_ALIGNMENT_2026-11-20.md). Requiere aplicar la migración `0057` antes del despliegue.

## Comandos

```bash
pnpm dev                # los tres apps con recarga en caliente
pnpm test               # unitarios + arquitectura (herméticos, sin base de datos)
pnpm test:integration   # requiere docker compose up -d postgres
pnpm lint               # ESLint, incluidas las reglas de frontera
pnpm typecheck          # tsc --noEmit en todo el monorepo
pnpm build              # compila todo
pnpm verify             # format + lint + typecheck + test + build (lo que corre CI)

pnpm db:new <nombre>    # crea la siguiente migración numerada
pnpm db:migrate         # aplica las migraciones pendientes
pnpm db:seed:demo       # repetible para el mismo manifiesto; actualiza filas deterministas
```

Para un solo workspace: `pnpm --filter @cdr/api <script>`.

El seed demo es idempotente cuando se ejecuta varias veces con el mismo manifiesto. Si el
manifiesto se regenera, actualiza las filas que reconoce por sus UUID deterministas y conserva las
filas curadas manualmente. La ausencia de un producto, atributo o relación en una versión nueva no
es una orden general de borrado: retirar datos del fixture requiere una reconciliación o migración
explícita para no eliminar información manual por accidente.

El seed genera sus 77 vectores con `fake-embedding-v1` y nunca consume una clave externa. Al
cambiar `AI_EMBEDDING_PROVIDER` a `openai`, reindexa cada producto con
`POST /api/v1/search/index/:productId` o habilita la actualización por lotes en el worker con
`AI_EMBEDDING_REFRESH_BATCH_SIZE` antes de validar resultados semánticos del proveedor real.

El web separa los artefactos de Next.js por modo: `next dev` escribe en `.next-dev` y
`next build`/`next start` usan `.next-build`. Por ello es seguro compilar mientras el servidor de
desarrollo está activo; ambos procesos dejan de compartir manifiestos y cachés.

---

## Recorrido vertical (walking skeleton)

Verificado end to end contra servicios reales:

**Síncrono** — `GET /api/v1/products/:id`
navegador → route handler de Next.js → cliente API → NestJS → caso de uso →
`ProductRepositoryPort` → adapter Drizzle → PostgreSQL

**Semántico** — `GET /api/v1/search/semantic?q=...`
consulta → `EmbeddingProviderPort` → `vector(1536)` → distancia coseno con índice HNSW →
resultados ordenados

**Asíncrono** — `POST /api/v1/imports/skeleton-ping`
API → `QueuePort` → `SqsQueueAdapter` → SQS real (LocalStack) → worker → `job completed`,
con el mismo `correlationId` en todos los logs

---

## Decisiones

| ADR                                                                    | Decisión                                                 |
| ---------------------------------------------------------------------- | -------------------------------------------------------- |
| [001](docs/adr/ADR-001-modular-monolith.md)                            | Modular monolith, no microservicios                      |
| [002](docs/adr/ADR-002-hexagonal-architecture.md)                      | Arquitectura hexagonal                                   |
| [003](docs/adr/ADR-003-monorepo-platform-two-repositories.md)          | Monorepo + repo de infraestructura                       |
| [004](docs/adr/ADR-004-aws-ecs-fargate.md)                             | AWS ECS Fargate                                          |
| [005](docs/adr/ADR-005-postgresql-pgvector.md)                         | PostgreSQL + pgvector                                    |
| [006](docs/adr/ADR-006-sqs-eventbridge-no-redis.md)                    | SQS + EventBridge, sin Redis                             |
| [007](docs/adr/ADR-007-openai-provider-adapter.md)                     | OpenAI detrás de puertos                                 |
| [008](docs/adr/ADR-008-site-to-site-vpn.md)                            | VPN Site-to-Site hacia la red CDR                        |
| [009](docs/adr/ADR-009-database-access-library.md)                     | Drizzle + migraciones SQL escritas a mano                |
| [010](docs/adr/ADR-010-iac-terraform.md)                               | Terraform                                                |
| [011](docs/adr/ADR-011-unified-code-inheritance-and-homolog-search.md) | Herencia por código unificador y búsqueda por homólogos  |
| [012](docs/adr/ADR-012-template-driven-product-data.md)                | Datos dinámicos gobernados por plantillas                |
| [013](docs/adr/ADR-013-capability-and-attribute-authorization.md)      | Autorización por capacidad y atributo                    |
| [014](docs/adr/ADR-014-executable-unified-code-propagation.md)         | Propagación ejecutable y auditable por código unificador |

Documentación de arquitectura completa en [`docs/architecture/`](docs/architecture/).

---

## Seguridad

- **Ningún secreto en el repositorio.** `.env` está en `.gitignore`; `.env.example` solo
  tiene placeholders evidentes. CI ejecuta gitleaks sobre el historial.
- Configuración validada al arranque: el proceso no arranca mal configurado, y los errores
  nombran la variable, nunca su valor.
- El logger redacta centralmente `password`, `secret`, `token`, `api key`, `authorization`,
  `psk` y similares, a cualquier profundidad.
- **JWT + RBAC están activados y la API es privada por defecto.** Solo login y health usan
  `@Public()`. Para desarrollo existe una cuenta configurada íntegramente por entorno;
  QAS/PRD la rechazan y permanecen fail-closed hasta integrar la identidad definitiva. Los
  límites de esta etapa están en
  [`SECURITY_BASELINE.md`](docs/architecture/SECURITY_BASELINE.md).

---

## KNOWN GAPS

Deliberado, no olvidado. Cada punto está justificado en la documentación enlazada.

| Área                    | Falta                                                                         | Bloqueado por                                                          |
| ----------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Dynamics AX             | Aplicar los lotes recibidos al catálogo maestro                               | Mapeo de campos, precedencia, M2M definitivo y VPN — pendientes de CDR |
| Narviz / PrestaShop     | Completar la consulta de información del PIM desde el eCommerce               | Universo de SKU, campos publicables, accesos y configuración de red    |
| Gobierno de plantillas  | Crear, clonar y publicar nuevas versiones desde la interfaz                   | Flujo de aprobación y diccionario definitivo del cliente               |
| Autenticación           | Activación de cuentas administradas con TOTP y validación del ciclo de sesión | Correos iniciales, configuración de ambiente y política de renovación  |
| Auditoría               | Política final de retención, archivo y acceso a campos sensibles              | Requisitos operativos y regulatorios del cliente                       |
| Búsqueda semántica      | Validar cobertura y relevancia con el catálogo completo                       | Modelo, credencial, cuota y ejemplos de búsqueda del cliente           |
| Activos                 | Antimalware y reconciliación/lifecycle de objetos                             | Servicios y políticas de plataforma de producción                      |
| IA                      | Presupuesto, cuotas distribuidas y flujos completos de revisión humana        | Debe existir antes de generar en volumen con una clave real            |
| AWS                     | Preparar la integración AX definitiva y la promoción protegida a PRD          | M2M definitivo, red/VPN y decisiones del cliente                       |
| Perímetro de producción | WAF y límites de tráfico en el edge                                           | Infraestructura previa a exponer el servicio a internet                |

---

## Estructura del proyecto

Este repositorio es uno de dos:

- **`cdr-pim-platform`** (este) — web, API, worker, librerías compartidas
- **`cdr-pim-infrastructure`** — Terraform para AWS (QAS y PRD)

Cada merge aprobado a `main` publica imágenes inmutables y promueve automáticamente el mismo
SHA a QAS, migraciones incluidas. PRD conserva la promoción manual con revisión. El receptor AX
de QAS está habilitado con autenticación M2M temporal y fue validado el 22 de octubre de 2026.
Infraestructura inyecta `AX_INTEGRATION_MODE=inbound`,
`AX_INTEGRATION_AUTH_MODE=static_bearer` y el secreto `AX_INTEGRATION_TOKEN`; el valor del
token nunca se guarda aquí. El receptor tiene su propio límite por IP, `RATE_LIMIT_AX`
(300 solicitudes por minuto por defecto), separado de los límites generales de la API. Para
repetir la matriz de conectividad, recepción, consulta, idempotencia y seguridad sin persistir
la credencial:

```bash
pnpm test:ax:qas
```

La configuración de PRD permanece deshabilitada hasta aprobar el mecanismo M2M y la VPN
definitivos.

Para trabajar en este código, empieza por [`CLAUDE.md`](CLAUDE.md): contiene las reglas de
dependencia, los flujos habituales y lo que está prohibido.
