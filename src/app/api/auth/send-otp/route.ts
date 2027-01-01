import { getAuthConfig, normalizePhone, sendOtp } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { phone?: string };
    const normalized = normalizePhone(body.phone || '');
    if (!normalized) {
      return jsonError('Please enter a valid 10-digit mobile number.', 400);
    }

    const result = await sendOtp(normalized);
    return jsonOk({
      ...result,
      phone: normalized,
      otpLength: getAuthConfig().otpLength,
    });
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : 'Could not send OTP.',
      500,
    );
  }
}
