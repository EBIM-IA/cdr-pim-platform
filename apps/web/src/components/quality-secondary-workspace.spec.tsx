import type { WorkspaceDto } from '@cdr/contracts';
import { DOCX_MIME_TYPE } from '@cdr/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  QualitySecondaryWorkspace,
  coerceExtractedValue,
  type QualitySecondaryView,
} from './quality-secondary-workspace';

const mocks = vi.hoisted(() => ({
  extractAssetCandidates: vi.fn(),
  generateCommercialProposal: vi.fn(),
  fetchProducts: vi.fn(),
  fetchProduct: vi.fn(),
  fetchProductAttributeSheet: vi.fn(),
  patchProductAttributes: vi.fn(),
  listProductAssets: vi.fn(),
  listQualityReviews: vi.fn(),
  decideQualityReview: vi.fn(),
}));

vi.mock('@/lib/quality-governance-api', () => ({
  listQualityProductChanges: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  listQualityReviews: mocks.listQualityReviews,
  getQualityReview: vi.fn(),
  decideQualityReview: mocks.decideQualityReview,
  detectQualityDuplicates: vi.fn(),
  updateQualitySourcePriority: vi.fn(),
  createQualityConflict: vi.fn(),
}));
vi.mock('@/lib/ai-api', () => ({
  extractAssetCandidates: mocks.extractAssetCandidates,
  generateCommercialProposal: mocks.generateCommercialProposal,
}));
vi.mock('@/lib/catalog-api', () => ({
  fetchProducts: mocks.fetchProducts,
  fetchProduct: mocks.fetchProduct,
}));
vi.mock('@/lib/dynamic-catalog-api', () => ({
  fetchProductAttributeSheet: mocks.fetchProductAttributeSheet,
  patchProductAttributes: mocks.patchProductAttributes,
}));
vi.mock('@/lib/product-assets-api', () => ({
  listProductAssets: mocks.listProductAssets,
  productAssetDownloadUrl: (id: string) => `/assets/${id}`,
}));
vi.mock('@/lib/catalog-admin-api', () => ({
  listAdminCategories: vi.fn().mockResolvedValue([
    {
      id: '11111111-1111-4111-8111-111111111111',
      parentId: null,
      slug: 'pastillas-de-freno',
      name: 'Pastillas de freno',
      path: 'pastillas-de-freno',
      application: 'AUTOMOTRIZ',
      sourcePriority: { tecdoc: 1, fabricante: 2, archivo: 3, manual: 4 },
      position: 0,
      active: true,
      updatedAt: '2026-10-05T10:00:00.000Z',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      parentId: null,
      slug: 'kit-distribucion',
      name: 'Kit de distribución',
      path: 'kit-distribucion',
      application: null,
      sourcePriority: {},
      position: 1,
      active: false,
      updatedAt: '2026-10-05T10:00:00.000Z',
    },
  ]),
}));

const workspace: WorkspaceDto = {
  slug: 'quality',
  operationalStatus: 'partial',
  generatedAt: '2026-10-05T10:00:00.000Z',
  metrics: [],
  columns: [],
  rows: [],
  totalRows: 0,
  notices: [],
  actions: [
    {
      id: 'generate-commercial-proposal',
      label: 'Generar propuesta comercial',
      availability: 'supported',
      method: 'POST',
      endpoint: '/api/v1/ai/products/:productId/commercial-proposal',
    },
    {
      id: 'extract-asset-candidates',
      label: 'Extraer candidatos',
      availability: 'supported',
      method: 'POST',
      endpoint: '/api/v1/ai/assets/:assetId/extraction-candidates',
    },
    {
      id: 'persist-ai-candidate',
      label: 'Persistir candidato',
      availability: 'blocked',
      reason: 'La persistencia automática permanece deshabilitada.',
    },
  ],
};

const product = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  sku: '6202-2RS',
  name: 'Rodamiento rígido de bolas',
  description: 'Rodamiento con descripción técnica aprobada.',
  brand: 'FAG',
  category: 'Rodamientos',
  application: 'AUTOMOTRIZ',
  status: 'in_review' as const,
  completeness: 80,
  attributes: [],
};

async function selectCatalogProduct() {
  const select = await screen.findByLabelText<HTMLSelectElement>('Producto real del catálogo');
  await waitFor(() =>
    expect([...select.options].some((option) => option.value === product.id)).toBe(true),
  );
  fireEvent.change(select, { target: { value: product.id } });
}

const numberColumn = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  key: 'diametro',
  label: 'Diámetro',
  dataType: 'measurement' as const,
  unit: 'mm',
  allowedValues: [],
  required: false,
  replicable: false,
  searchable: true,
  includeInTechnicalSheet: true,
  sourceAuthority: 'pim' as const,
  position: 0,
  permissions: { edit: true, import: true, export: true },
};

const sheet = {
  schema: {
    category: {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      slug: 'rodamientos',
      name: 'Rodamientos',
    },
    template: {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      name: 'Rodamiento',
      version: 1,
    },
    columns: [
      numberColumn,
      {
        ...numberColumn,
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        key: 'solo_erp',
        label: 'Solo ERP',
        sourceAuthority: 'erp' as const,
        permissions: { edit: false, import: false, export: true },
      },
    ],
  },
  product: {
    id: product.id,
    sku: product.sku,
    name: product.name,
    brand: product.brand,
    status: product.status,
    attributes: {
      diametro: {
        value: 20,
        version: 4,
        source: 'manual' as const,
        updatedAt: '2026-10-07T12:00:00.000Z',
      },
    },
  },
};

const asset = {
  id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  productId: product.id,
  sku: product.sku,
  kind: 'document' as const,
  type: 'FT' as const,
  filename: 'ficha-tecnica.pdf',
  mimeType: 'application/pdf',
  size: 1_024,
  checksum: 'checksum',
  position: null,
  source: 'manual' as const,
  uploadedBy: 'admin',
  uploadedAt: '2026-10-07T12:00:00.000Z',
  replacesAssetId: null,
};

const expectedHeading: Record<QualitySecondaryView, string> = {
  extraction: 'Atributos sugeridos',
  commercial: 'Comparación técnica y comercial',
  duplicates: 'Alertas para revisión humana',
  review: 'Solicitudes',
  sources: 'Prioridad de fuentes por categoría',
  conflict: 'Candidatos por fuente',
};

describe('QualitySecondaryWorkspace', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listQualityReviews.mockResolvedValue({ items: [], total: 0 });
    mocks.decideQualityReview.mockResolvedValue({});
    window.history.replaceState({}, '', '/quality');
    mocks.fetchProduct.mockResolvedValue(product);
    mocks.fetchProducts.mockResolvedValue({
      items: [product],
      total: 1,
      page: 1,
      pageSize: 25,
      totalPages: 1,
    });
    mocks.fetchProductAttributeSheet.mockResolvedValue(sheet);
    mocks.listProductAssets.mockResolvedValue([asset]);
    mocks.patchProductAttributes.mockResolvedValue({ productId: product.id, attributes: [] });
    mocks.generateCommercialProposal.mockResolvedValue({
      productId: product.id,
      sku: product.sku,
      channel: 'b2c',
      model: 'gpt-6-luna',
      proposal: 'Propuesta comercial verificable.',
      usage: { inputTokens: 120, outputTokens: 24 },
      persisted: true,
      reviewIds: ['10000000-0000-4000-8000-000000000001'],
      requiresHumanReview: true,
    });
    mocks.extractAssetCandidates.mockResolvedValue({
      assetId: asset.id,
      productId: product.id,
      sku: product.sku,
      filename: asset.filename,
      model: 'gpt-6-luna',
      candidates: [{ key: 'diametro', value: '25,5', confidence: 0.91 }],
      persisted: true,
      reviewIds: ['10000000-0000-4000-8000-000000000001'],
      requiresHumanReview: true,
    });
  });

  it.each(Object.entries(expectedHeading) as [QualitySecondaryView, string][])(
    'renders the approved %s hierarchy without invented records',
    (view, heading) => {
      const { unmount } = render(<QualitySecondaryWorkspace view={view} workspace={workspace} />);
      expect(screen.getByText(heading)).toBeInTheDocument();
      if (view === 'sources') {
        expect(
          screen.getByText('Consultando prioridades persistidas por categoría…'),
        ).toBeInTheDocument();
      }
      expect(screen.queryByText('DUP-127')).not.toBeInTheDocument();
      expect(screen.queryByText('REV-224')).not.toBeInTheDocument();
      unmount();
    },
  );

  it('preserves the exact document selected from the documents workspace', async () => {
    const another = {
      ...asset,
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      filename: 'documento_elegido.docx',
      mimeType: DOCX_MIME_TYPE,
    };
    window.history.replaceState(
      {},
      '',
      `/quality?view=extraction&productId=${product.id}&assetId=${another.id}`,
    );
    mocks.fetchProduct.mockResolvedValue(product);
    mocks.listProductAssets.mockResolvedValue([asset, another]);
    render(<QualitySecondaryWorkspace view="extraction" workspace={workspace} />);
    expect(await screen.findByText('documento_elegido.docx', { selector: 'strong' })).toBeVisible();
    expect(screen.getByLabelText('Documento compatible (PDF, Word o imagen)')).toHaveValue(
      another.id,
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Extraer candidatos' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Extraer candidatos' }));
    expect(mocks.extractAssetCandidates).toHaveBeenCalledWith(
      another.id,
      { expectedAttributes: ['diametro'] },
      expect.any(AbortSignal),
    );
  });
  it('keeps automatic merges at zero as an explicit invariant', () => {
    render(<QualitySecondaryWorkspace view="duplicates" workspace={workspace} />);
    expect(screen.getByText('Fusiones automáticas')).toBeInTheDocument();
    expect(screen.getByText('El PIM nunca fusiona SKU')).toBeInTheDocument();
  });

  it('shows source priorities from persisted category metadata and keeps gaps explicit', async () => {
    render(<QualitySecondaryWorkspace view="sources" workspace={workspace} />);
    expect(await screen.findByText('1 configuradas · 1 pendientes')).toBeInTheDocument();
    expect(screen.getByText('Pastillas de freno')).toBeInTheDocument();
    expect(screen.getByText('Kit de distribución')).toBeInTheDocument();
    expect(screen.getByText('Configuración persistida')).toBeInTheDocument();
    expect(screen.getAllByText('Pendiente').length).toBeGreaterThan(0);
  });

  it('opens the requested SKU from publication or a sheet even outside the first search page', async () => {
    window.history.replaceState({}, '', `/quality?view=commercial&productId=${product.id}`);
    mocks.fetchProducts.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
      totalPages: 0,
    });
    render(<QualitySecondaryWorkspace view="commercial" workspace={workspace} />);
    await waitFor(() =>
      expect(screen.getByLabelText('Producto real del catálogo')).toHaveValue(product.id),
    );
    expect(mocks.fetchProduct).toHaveBeenCalledWith(product.id, expect.any(AbortSignal));
    expect(screen.getByRole('link', { name: 'Abrir ficha técnica' })).toHaveAttribute(
      'href',
      `/products/${product.id}`,
    );
    expect(screen.getByRole('button', { name: 'Generar propuesta' })).toBeEnabled();
  });

  it('keeps the same SKU when opening its extraction documents', async () => {
    window.history.replaceState({}, '', `/quality?view=extraction&productId=${product.id}`);
    render(<QualitySecondaryWorkspace view="extraction" workspace={workspace} />);
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Ir a imágenes y documentos' })).toHaveAttribute(
        'href',
        `/documents?productId=${product.id}`,
      ),
    );
  });

  it('highlights six visible enrichment attributes while keeping ERP facts in the full comparison', async () => {
    const columns = [
      ...Array.from({ length: 7 }, (_, index) => ({
        ...numberColumn,
        key: `erp_${index}`,
        label: `ERP ${index}`,
        sourceAuthority: 'erp' as const,
      })),
      ...Array.from({ length: 6 }, (_, index) => ({
        ...numberColumn,
        key: `pim_${index}`,
        label: `Enriquecimiento ${index}`,
      })),
    ];
    mocks.fetchProductAttributeSheet.mockResolvedValue({
      ...sheet,
      schema: { ...sheet.schema, columns },
      product: {
        ...sheet.product,
        attributes: Object.fromEntries(
          columns.map((column, index) => [
            column.key,
            {
              value: index,
              version: 1,
              source: column.sourceAuthority === 'erp' ? 'erp' : 'manual',
              updatedAt: '2026-11-16T10:00:00Z',
            },
          ]),
        ),
      },
    });
    render(<QualitySecondaryWorkspace view="commercial" workspace={workspace} />);
    await selectCatalogProduct();
    await screen.findByText('Enriquecimiento 0');
    const summary = screen.getByRole('heading', {
      name: 'Datos técnicos disponibles',
    }).parentElement!;
    expect(
      within(summary)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(Array.from({ length: 6 }, (_, index) => `Enriquecimiento ${index}`));
    fireEvent.click(screen.getByRole('button', { name: 'Generar propuesta' }));
    await screen.findByText('Propuesta comercial verificable.');
    fireEvent.click(screen.getByRole('button', { name: 'Comparar versiones' }));
    expect(within(screen.getByRole('dialog')).getByText('ERP 0: 0 mm')).toBeVisible();
  });

  it('generates and copies an persisted commercial proposal for a real product', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<QualitySecondaryWorkspace view="commercial" workspace={workspace} />);

    await selectCatalogProduct();
    fireEvent.change(screen.getByLabelText('Canal'), { target: { value: 'b2b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generar propuesta' }));

    expect(await screen.findByText('Propuesta comercial verificable.')).toBeInTheDocument();
    expect(screen.getByText('gpt-6-luna')).toBeInTheDocument();
    expect(screen.getByText('120 tokens')).toBeInTheDocument();
    expect(screen.getByText('Guardada en bandeja')).toBeInTheDocument();
    expect(screen.getByText('Revisión humana')).toBeInTheDocument();
    expect(mocks.generateCommercialProposal).toHaveBeenCalledWith(
      product.id,
      { channel: 'b2b', maxOutputTokens: 320 },
      expect.any(AbortSignal),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Propuesta comercial verificable.'));
  });

  it('extracts only visible editable keys and atomically applies a human-selected candidate', async () => {
    render(<QualitySecondaryWorkspace view="extraction" workspace={workspace} />);

    await selectCatalogProduct();
    expect(await screen.findByText('ficha-tecnica.pdf')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Extraer candidatos' }));

    expect(await screen.findByText('Confianza 91%')).toBeInTheDocument();
    expect(mocks.extractAssetCandidates).toHaveBeenCalledWith(
      asset.id,
      { expectedAttributes: ['diametro'] },
      expect.any(AbortSignal),
    );
    expect(screen.getByText('Valor actual')).toBeInTheDocument();
    expect(screen.getByText('20 mm')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar decisiones' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar Diámetro' }));
    expect(screen.getByText('Aceptada · pendiente de aplicar')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Motivo de las decisiones IA'), {
      target: { value: 'Validado contra documento.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar decisiones' }));
    await waitFor(() =>
      expect(mocks.decideQualityReview).toHaveBeenCalledWith(
        '10000000-0000-4000-8000-000000000001',
        { version: 1, action: 'approve', chosenIndex: 0, reason: 'Validado contra documento.' },
      ),
    );
    expect(await screen.findByText(/1 decisiones guardadas/)).toBeInTheDocument();
    expect(mocks.patchProductAttributes).not.toHaveBeenCalled();
  });

  it('shows real document evidence and persists rejection with a reason without a catalog write', async () => {
    render(<QualitySecondaryWorkspace view="extraction" workspace={workspace} />);
    await selectCatalogProduct();
    await screen.findByText(asset.filename);
    fireEvent.click(screen.getByRole('button', { name: 'Extraer candidatos' }));
    await screen.findByText('Confianza 91%');
    fireEvent.click(screen.getByRole('button', { name: 'Evidencia' }));
    expect(screen.getByRole('dialog', { name: 'Evidencia de la sugerencia' })).toHaveTextContent(
      'no incluye una cita ni una ubicación',
    );
    expect(screen.getByRole('link', { name: 'Abrir documento de origen' })).toHaveAttribute(
      'href',
      `/assets/${asset.id}`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar configuración' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rechazar Diámetro' }));
    expect(screen.getByText('Rechazo pendiente de guardar')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar decisiones' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Motivo de las decisiones IA'), {
      target: { value: 'Documento no corresponde.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar decisiones' }));
    await waitFor(() =>
      expect(mocks.decideQualityReview).toHaveBeenCalledWith(
        '10000000-0000-4000-8000-000000000001',
        expect.objectContaining({ action: 'reject', reason: 'Documento no corresponde.' }),
      ),
    );
    expect(mocks.patchProductAttributes).not.toHaveBeenCalled();
  });

  it('edits and compares a commercial draft locally and copies the edited text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<QualitySecondaryWorkspace view="commercial" workspace={workspace} />);
    await selectCatalogProduct();
    fireEvent.click(screen.getByRole('button', { name: 'Generar propuesta' }));
    await screen.findByText('Propuesta comercial verificable.');
    fireEvent.click(screen.getByRole('button', { name: 'Editar propuesta' }));
    fireEvent.change(screen.getByLabelText('Borrador comercial'), {
      target: { value: 'Borrador revisado por la persona.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador local' }));
    expect(screen.getByText('Borrador local editado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('Borrador revisado por la persona.'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Comparar versiones' }));
    const comparison = screen.getByRole('dialog', { name: 'Comparación de versiones' });
    expect(comparison).toHaveTextContent('Propuesta comercial verificable.');
    expect(comparison).toHaveTextContent('Borrador revisado por la persona.');
    expect(mocks.generateCommercialProposal).toHaveBeenCalledTimes(1);
    expect(mocks.patchProductAttributes).not.toHaveBeenCalled();
  });

  it('aborts an in-flight commercial generation from the visible cancel control', async () => {
    mocks.generateCommercialProposal.mockImplementation(
      (_productId: string, _input: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted', 'AbortError')),
          );
        }),
    );
    render(<QualitySecondaryWorkspace view="commercial" workspace={workspace} />);
    await selectCatalogProduct();
    fireEvent.click(screen.getByRole('button', { name: 'Generar propuesta' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Generando propuesta…');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByText('Generando propuesta…')).not.toBeInTheDocument());
  });

  it('coerces extraction values conservatively by catalog data type', () => {
    expect(coerceExtractedValue(numberColumn, '25,5')).toEqual({ ok: true, value: 25.5 });
    expect(coerceExtractedValue(numberColumn, '25 mm')).toEqual({
      ok: false,
      message: 'Diámetro requiere un número sin texto ni unidad adicional.',
    });
    expect(
      coerceExtractedValue({ ...numberColumn, dataType: 'boolean', label: 'Sellado' }, 'sí'),
    ).toEqual({ ok: true, value: true });
    expect(
      coerceExtractedValue({ ...numberColumn, dataType: 'date', label: 'Fecha' }, '2026-02-30'),
    ).toEqual({ ok: false, message: 'Fecha requiere una fecha válida.' });
  });
});
