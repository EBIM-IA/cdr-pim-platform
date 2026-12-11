import { identityUserSchema, updateIdentityUserSchema } from '@cdr/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { proxyPrivateApi } from '@/lib/private-api-route';
import { securePrivateResponse } from '@/lib/http-security';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = identityUserSchema.shape.id.safeParse((await params).id);
  if (!id.success)
    return securePrivateResponse(
      NextResponse.json({ message: 'Identificador inválido.' }, { status: 400 }),
    );
  return proxyPrivateApi({
    request,
    method: 'PATCH',
    path: `/identity/users/${id.data}`,
    inputSchema: updateIdentityUserSchema,
    outputSchema: identityUserSchema,
  });
}
