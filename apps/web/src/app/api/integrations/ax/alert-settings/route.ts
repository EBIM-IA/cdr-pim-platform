import { axAlertSettingsSchema, saveAxAlertSettingsSchema } from '@cdr/contracts';
import type { NextRequest } from 'next/server';
import { proxyPrivateApi } from '@/lib/private-api-route';

export const dynamic = 'force-dynamic';

export function GET(request: NextRequest) {
  return proxyPrivateApi({
    request,
    method: 'GET',
    path: '/integrations/ax/alert-settings',
    outputSchema: axAlertSettingsSchema,
  });
}

export function PUT(request: NextRequest) {
  return proxyPrivateApi({
    request,
    method: 'PUT',
    path: '/integrations/ax/alert-settings',
    inputSchema: saveAxAlertSettingsSchema,
    outputSchema: axAlertSettingsSchema,
  });
}
