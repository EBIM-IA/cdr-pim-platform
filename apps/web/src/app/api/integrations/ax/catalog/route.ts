import {
  axCatalogResponseSchema,
  axCatalogCommandSchema,
  axCatalogControlSchema,
  axCatalogSettingsSchema,
} from '@cdr/contracts';
import type { NextRequest } from 'next/server';
import { proxyPrivateApi } from '@/lib/private-api-route';
export const dynamic = 'force-dynamic';
const path = '/integrations/ax/catalog';
export function POST(request: NextRequest) {
  return proxyPrivateApi({
    request,
    method: 'POST',
    path,
    inputSchema: axCatalogCommandSchema,
    outputSchema: axCatalogResponseSchema,
    timeoutMs: 30000,
  });
}
export function PUT(request: NextRequest) {
  return proxyPrivateApi({
    request,
    method: 'PUT',
    path,
    inputSchema: axCatalogSettingsSchema,
    outputSchema: axCatalogControlSchema,
  });
}
