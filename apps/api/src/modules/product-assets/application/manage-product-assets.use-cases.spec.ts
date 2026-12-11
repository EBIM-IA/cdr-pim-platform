import { describe, expect, it, vi } from 'vitest';
import { FixedClock, assertUuid } from '@cdr/shared';

import { makeDocxFixture, makeStoredZipFixture } from '../../../../test/fixtures/docx-fixture';
import { Product } from '../../catalog/domain/entities/product';
import type { ProductRepositoryPort } from '../../catalog/domain/ports/product-repository.port';
import type { AuthenticatedActor } from '../../identity/domain/entities/role';
import type {
  ArchiveReaderPort,
  AssetBinaryStoragePort,
  ProductAssetRepositoryPort,
} from '../domain/ports/product-asset-repository.port';
import { SafeZipReaderAdapter } from '../infrastructure/archive/safe-zip-reader.adapter';
import {
  ListProductAssetBatchUseCase,
  ProcessProductAssetArchiveUseCase,
  UploadProductAssetUseCase,
} from './manage-product-assets.use-cases';

const now = new Date('2026-10-07T10:00:00.000Z');
const product = Product.create({
  id: assertUuid('10000000-0000-4000-8000-000000000009'),
  sku: '6205-2RS1',
  name: 'Rodamiento 6205',
  now,
});
const actor: AuthenticatedActor = { id: 'buyer-1', email: 'buyer@example.test', roles: [] };

describe('UploadProductAssetUseCase', () => {
  it('loads one bounded asset batch and preserves empty product rows', async () => {
    const repository = repositoryFake();
    repository.listByProductIds = vi.fn().mockResolvedValue([]);
    const useCase = new ListProductAssetBatchUseCase(repository);
    const first = '10000000-0000-4000-8000-000000000009';
    const second = '10000000-0000-4000-8000-000000000010';

    await expect(useCase.execute({ productIds: [first, second] })).resolves.toEqual([
      { productId: first, assets: [] },
      { productId: second, assets: [] },
    ]);
    expect(repository.listByProductIds).toHaveBeenCalledTimes(1);
  });

  it('retains a failed upload for the durable 30-day orphan reconciler', async () => {
    const deleted: string[] = [];
    const storage = storageFake(deleted);
    const repository = repositoryFake();
    repository.saveReplacing = vi.fn().mockRejectedValue(new Error('database unavailable'));
    const useCase = new UploadProductAssetUseCase(
      productRepositoryFake(),
      repository,
      storage,
      new FixedClock(now),
    );

    await expect(
      useCase.execute(
        {
          selector: { productId: product.id },
          type: 'FT',
          filename: '6205-2RS1__FT.pdf',
          declaredMimeType: 'application/pdf',
          content: new TextEncoder().encode('%PDF-1.7\ncontent'),
        },
        actor,
      ),
    ).rejects.toThrow('database unavailable');

    expect(deleted).toHaveLength(0);
  });

  it('supplies the metadata transaction with a field-level audit event', async () => {
    const repository = repositoryFake();
    repository.saveReplacing = vi.fn(async (asset, _actorId, _time, audit) => {
      const event = audit(asset, null);
      expect(event.resourceType).toBe('product_asset');
      expect(event.action).toBe('created');
      expect(event.changes.filename?.after).toBe('6205-2RS1__FT.pdf');
      return { saved: asset, replaced: null };
    });
    const useCase = new UploadProductAssetUseCase(
      productRepositoryFake(),
      repository,
      storageFake([]),
      new FixedClock(now),
    );

    await expect(
      useCase.execute(
        {
          selector: { sku: product.sku },
          type: 'FT',
          filename: '6205-2RS1__FT.pdf',
          declaredMimeType: 'application/pdf',
          content: new TextEncoder().encode('%PDF-1.7\ncontent'),
        },
        actor,
      ),
    ).resolves.toBeInstanceOf(Object);
  });

  it('rejects an archive filename containing a path before reading ZIP bytes', async () => {
    const archiveReader: ArchiveReaderPort = { read: vi.fn(() => []) };
    const repository = repositoryFake();
    const uploader = new UploadProductAssetUseCase(
      productRepositoryFake(),
      repository,
      storageFake([]),
      new FixedClock(now),
    );
    const useCase = new ProcessProductAssetArchiveUseCase(
      archiveReader,
      productRepositoryFake(),
      repository,
      uploader,
    );

    await expect(
      useCase.execute({
        archiveName: '../documentos.zip',
        content: new Uint8Array([1]),
        mode: 'validate',
        actor,
      }),
    ).rejects.toThrow(/\.zip file/);
    expect(archiveReader.read).not.toHaveBeenCalled();
  });

  it('previews a Word technical sheet from a document archive without persisting it', async () => {
    const repository = repositoryFake();
    const storage = storageFake([]);
    const store = vi.spyOn(storage, 'put');
    const products = productRepositoryFake();
    const useCase = new ProcessProductAssetArchiveUseCase(
      new SafeZipReaderAdapter(),
      products,
      repository,
      new UploadProductAssetUseCase(products, repository, storage, new FixedClock(now)),
    );
    const filename = `${product.sku}__FT.docx`;

    await expect(
      useCase.execute({
        archiveName: 'documentos.zip',
        content: makeStoredZipFixture({ [filename]: makeDocxFixture() }),
        mode: 'validate',
        actor,
      }),
    ).resolves.toMatchObject({
      valid: 1,
      errors: 0,
      items: [{ filename, sku: product.sku, type: 'FT', status: 'ready' }],
    });
    expect(store).not.toHaveBeenCalled();
  });

  it('bounds manifiesto.csv before parsing its rows', async () => {
    const archiveReader: ArchiveReaderPort = {
      read: () => [
        {
          path: 'manifiesto.csv',
          content: new Uint8Array(1024 * 1024 + 1),
        },
      ],
    };
    const repository = repositoryFake();
    const uploader = new UploadProductAssetUseCase(
      productRepositoryFake(),
      repository,
      storageFake([]),
      new FixedClock(now),
    );
    const useCase = new ProcessProductAssetArchiveUseCase(
      archiveReader,
      productRepositoryFake(),
      repository,
      uploader,
    );

    await expect(
      useCase.execute({
        archiveName: 'documentos.zip',
        content: new Uint8Array([1]),
        mode: 'validate',
        actor,
      }),
    ).rejects.toThrow(/1 MB safety limit/);
  });
});

function productRepositoryFake(): ProductRepositoryPort {
  return {
    findById: async (id) => (id === product.id ? product : null),
    findBySku: async (sku) => (sku.toUpperCase() === product.sku ? product : null),
    save: async () => undefined,
    list: async () => ({ items: [product], total: 1 }),
  };
}

function repositoryFake(): ProductAssetRepositoryPort {
  return {
    listByProductId: async () => [],
    listByProductIds: async () => [],
    findById: async () => null,
    findActiveSlot: async () => null,
    nextGalleryPosition: async () => 1,
    reorder: async () => {},
    saveReplacing: async (asset, _actorId, _time, audit) => {
      audit(asset, null);
      return { saved: asset, replaced: null };
    },
    softDelete: async () => null,
  };
}

function storageFake(deleted: string[]): AssetBinaryStoragePort {
  return {
    put: async (input) => ({
      key: `stored/${input.key}`,
      bucket: 'memory',
      mimeType: input.mimeType,
      size: input.content.byteLength,
      checksum: 'checksum',
    }),
    get: async () => new Uint8Array(),
    exists: async () => true,
    delete: async (key) => {
      deleted.push(key);
    },
  };
}
