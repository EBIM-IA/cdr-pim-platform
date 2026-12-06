import {
  createIdentityUserSchema,
  identityEnrollmentReceiptSchema,
  identityUsersSchema,
} from '@cdr/contracts';
import type { NextRequest } from 'next/server';
import { proxyPrivateApi } from '@/lib/private-api-route';

export function GET(request: NextRequest) {
  return proxyPrivateApi({
    request,
    method: 'GET',
    path: '/identity/users',
    outputSchema: identityUsersSchema,
  });
}

export function POST(request: NextRequest) {
  return proxyPrivateApi({
    request,
    method: 'POST',
    path: '/identity/users',
    inputSchema: createIdentityUserSchema,
    outputSchema: identityEnrollmentReceiptSchema,
  });
}
