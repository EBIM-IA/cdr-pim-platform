import { Reflector } from '@nestjs/core';
import { describe, it, expect } from 'vitest';
import { axCatalogCommandSchema, axCatalogSettingsSchema } from '@cdr/contracts';
import { PUBLIC_ROUTE } from '../../../shared/http/public.decorator';
import { REQUIRED_CAPABILITIES } from '../../../shared/http/capability.decorator';
import { AxCatalogController } from './ax-catalog.controller';

describe('AX catalog management', () => {
  it.each(['apply', 'configure'] as const)(
    'protects %s with all three human permissions',
    (method) => {
      const reflector = new Reflector();
      const targets = [AxCatalogController.prototype[method], AxCatalogController];
      expect(reflector.getAllAndOverride(PUBLIC_ROUTE, targets)).not.toBe(true);
      expect(reflector.getAllAndOverride(REQUIRED_CAPABILITIES, targets)).toEqual([
        'administration:manage',
        'integrations:manage',
        'catalog:write',
      ]);
    },
  );
  it('requires a preview token, a precise scope and a settings revision', () => {
    expect(axCatalogCommandSchema.safeParse({ action: 'apply', batchId: 'A' }).success).toBe(false);
    expect(axCatalogSettingsSchema.safeParse({ action: 'from', revision: 0 }).success).toBe(false);
    expect(
      axCatalogSettingsSchema.safeParse({ action: 'new', batchId: 'A', revision: 0 }).success,
    ).toBe(false);
    expect(axCatalogSettingsSchema.safeParse({ action: 'resume' }).success).toBe(false);
  });
});
