import { identityEnrollmentReceiptSchema, identityUserSchema } from '@cdr/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { proxyPrivateApi } from '@/lib/private-api-route';
import { securePrivateResponse } from '@/lib/http-security';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = identityUserSchema.shape.id.safeParse((await params).id);
  if (!id.success)
    return securePrivateResponse(
      NextResponse.json({ message: 'Identificador inválido.' }, { status: 400 }),
    );
  return proxyPrivateApi({
    request,
    method: 'POST',
    path: `/identity/users/${id.data}/reset-enrollment`,
    outputSchema: identityEnrollmentReceiptSchema,
  });
}
