import { z } from 'zod';

import { uuidSchema } from './common';

export const technicalSheetVisibilitySchema = z.object({
  productId: uuidSchema,
  visible: z.boolean(),
  /** Effective access for this actor; the saved visibility remains separate. */
  canView: z.boolean().optional(),
  version: z.number().int().nonnegative(),
});
export type TechnicalSheetVisibilityDto = z.infer<typeof technicalSheetVisibilitySchema>;
export const technicalSheetVisibilityListSchema = z.array(technicalSheetVisibilitySchema).max(100);
export const updateTechnicalSheetVisibilitySchema = z
  .object({
    visible: z.boolean(),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();
export type UpdateTechnicalSheetVisibilityInput = z.infer<
  typeof updateTechnicalSheetVisibilitySchema
>;

/** Limits enforced by both the HTTP boundary and the asset application service. */
export const PRODUCT_ASSET_MAX_BYTES = 20 * 1024 * 1024;
export const ECOMMERCE_PHOTO_MAX_BYTES = 30_000_000;
export const PRODUCT_ASSET_ZIP_MAX_BYTES = 100 * 1024 * 1024;
export const PRODUCT_ASSET_ZIP_MAX_FILES = 250;
export const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const DOCUMENT_EXTRACTION_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  DOCX_MIME_TYPE,
]);

export function supportsDocumentExtraction(mimeType: string): boolean {
  return DOCUMENT_EXTRACTION_MIME_TYPES.has(mimeType);
}

export const productAssetTypeSchema = z.enum(['FT', 'MSDS', 'CERT', 'PLANO', 'FOTO']);
export type ProductAssetType = z.infer<typeof productAssetTypeSchema>;

export const productAssetKindSchema = z.enum(['image', 'document']);
export type ProductAssetKind = z.infer<typeof productAssetKindSchema>;

export const productAssetSchema = z
  .object({
    id: uuidSchema,
    productId: uuidSchema,
    sku: z.string().min(1).max(64),
    kind: productAssetKindSchema,
    type: productAssetTypeSchema,
    filename: z.string().min(1).max(180),
    mimeType: z.string().min(1).max(120),
    size: z.number().int().positive().max(ECOMMERCE_PHOTO_MAX_BYTES),
    checksum: z.string().min(1).max(128),
    position: z.number().int().positive().nullable(),
    source: z.enum(['manual', 'bulk', 'narviz']),
    uploadedBy: z.string().min(1).max(200),
    uploadedAt: z.string().datetime(),
    replacesAssetId: uuidSchema.nullable(),
  })
  .refine(
    (asset) =>
      asset.source === 'narviz' ? asset.type === 'FOTO' : asset.size <= PRODUCT_ASSET_MAX_BYTES,
    { message: 'El tipo o tamaño del archivo no corresponde a su origen.' },
  );
export type ProductAssetDto = z.infer<typeof productAssetSchema>;

export const productAssetListSchema = z.array(productAssetSchema);
export type ProductAssetListDto = z.infer<typeof productAssetListSchema>;

const productAssetBatchIdsSchema = z.preprocess(
  (value) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      : value,
  z.array(uuidSchema).min(1).max(100),
);

/** A bounded batch keeps the documents matrix at one asset query per catalog page. */
export const productAssetBatchQuerySchema = z.object({
  productIds: productAssetBatchIdsSchema.transform((ids) => [...new Set(ids)]),
});
export type ProductAssetBatchQuery = z.infer<typeof productAssetBatchQuerySchema>;

export const productAssetBatchItemSchema = z.object({
  productId: uuidSchema,
  assets: productAssetListSchema,
});
export type ProductAssetBatchItemDto = z.infer<typeof productAssetBatchItemSchema>;

export const productAssetBatchSchema = z.array(productAssetBatchItemSchema).max(100);
export type ProductAssetBatchDto = z.infer<typeof productAssetBatchSchema>;

export const productAssetSelectorSchema = z
  .object({
    productId: uuidSchema.optional(),
    sku: z.string().trim().min(1).max(64).optional(),
  })
  .superRefine((value, context) => {
    if (Number(Boolean(value.productId)) + Number(Boolean(value.sku)) !== 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide exactly one of productId or sku',
        path: ['productId'],
      });
    }
  });
export type ProductAssetSelector = z.infer<typeof productAssetSelectorSchema>;

export const productAssetUploadMetadataSchema = productAssetSelectorSchema.and(
  z.object({
    type: productAssetTypeSchema,
    position: z.coerce.number().int().min(1).max(10_000).optional(),
    replacesAssetId: uuidSchema.optional(),
  }),
);
export type ProductAssetUploadMetadata = z.infer<typeof productAssetUploadMetadataSchema>;

export const productAssetBulkModeSchema = z.enum(['validate', 'commit']);
export type ProductAssetBulkMode = z.infer<typeof productAssetBulkModeSchema>;

export const productAssetBulkItemSchema = z.object({
  filename: z.string().min(1).max(260),
  sku: z.string().min(1).max(64).nullable(),
  type: productAssetTypeSchema.nullable(),
  status: z.enum(['ready', 'will_replace', 'uploaded', 'replaced', 'error', 'ignored']),
  message: z.string().max(1_000).nullable(),
  asset: productAssetSchema.nullable(),
});
export type ProductAssetBulkItemDto = z.infer<typeof productAssetBulkItemSchema>;

export const productAssetBulkResultSchema = z.object({
  mode: productAssetBulkModeSchema,
  archiveName: z.string().min(1).max(180),
  total: z.number().int().nonnegative(),
  valid: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
  affectedSkus: z.number().int().nonnegative(),
  items: z.array(productAssetBulkItemSchema).max(PRODUCT_ASSET_ZIP_MAX_FILES),
});
export type ProductAssetBulkResultDto = z.infer<typeof productAssetBulkResultSchema>;

export const deleteProductAssetResultSchema = z.object({
  id: uuidSchema,
  deleted: z.literal(true),
});
export type DeleteProductAssetResultDto = z.infer<typeof deleteProductAssetResultSchema>;

export const reorderProductAssetsSchema = z
  .object({
    productId: uuidSchema,
    type: z.enum(['FOTO', 'PLANO']),
    assetIds: z
      .array(uuidSchema)
      .min(1)
      .max(1000)
      .refine((ids) => new Set(ids).size === ids.length, 'Los archivos no pueden repetirse.'),
  })
  .strict();
export type ReorderProductAssetsInput = z.infer<typeof reorderProductAssetsSchema>;
