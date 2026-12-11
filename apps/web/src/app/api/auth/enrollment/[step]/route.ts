import {
  API_PREFIX,
  identityEnrollmentCompleteSchema,
  identityEnrollmentDetailsSchema,
  identityEnrollmentRequestSchema,
  identityEnrollmentResultSchema,
} from '@cdr/contracts';
import { type NextRequest, NextResponse } from 'next/server';

import { clientAddressFromForwardedFor, hasExpectedOrigin } from '@/lib/auth';
import { env } from '@/lib/env';
import { securePrivateResponse, upstreamTimeoutSignal } from '@/lib/http-security';

function json(body: unknown, status = 200) {
  return securePrivateResponse(NextResponse.json(body, { status }));
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ step: string }> },
) {
  const { step } = await params;
  if (step !== 'prepare' && step !== 'complete') return json({ message: 'No disponible.' }, 404);
  if (!hasExpectedOrigin(request.headers.get('origin'), env.PUBLIC_APP_ORIGIN)) {
    return json({ message: 'Origen de solicitud no permitido.' }, 403);
  }
  const inputSchema =
    step === 'prepare' ? identityEnrollmentRequestSchema : identityEnrollmentCompleteSchema;
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ message: 'Revisa los datos ingresados.' }, 400);
  const address = clientAddressFromForwardedFor(request.headers.get('x-forwarded-for'));
  try {
    const response = await fetch(`${env.API_BASE_URL}${API_PREFIX}/auth/enrollment/${step}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(address ? { 'x-forwarded-for': address } : {}),
      },
      body: JSON.stringify(parsed.data),
      cache: 'no-store',
      signal: upstreamTimeoutSignal(),
    });
    if (response.status === 429)
      return json({ message: 'Demasiados intentos. Espera antes de volver a intentar.' }, 429);
    if (response.status === 401)
      return json(
        {
          message:
            step === 'prepare'
              ? 'El código de activación no es válido o ha vencido.'
              : 'No pudimos validar los códigos. Si el problema persiste, solicita un código nuevo.',
        },
        401,
      );
    if (!response.ok)
      return json(
        { message: 'No fue posible completar la activación.' },
        response.status >= 500 ? 502 : response.status,
      );
    const outputSchema =
      step === 'prepare' ? identityEnrollmentDetailsSchema : identityEnrollmentResultSchema;
    const output = outputSchema.safeParse(await response.json());
    if (output.success) return json(output.data);
  } catch {
    // Use the same response for transport failures and invalid dependency responses.
  }
  return json({ message: 'El servicio de autenticación no está disponible.' }, 502);
}
