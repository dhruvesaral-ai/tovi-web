import {
  attachSessionCookie,
  isAdminPhone,
  signAuthToken,
  verifyOtp,
} from '@/lib/auth';
import { normalizePhone } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { findOrCreateUserByPhone } from '@/lib/store';
import type { SupportedLanguage } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      phone?: string;
      otp?: string;
      name?: string;
      language?: SupportedLanguage;
    };

    const normalized = normalizePhone(body.phone || '');
    if (!normalized) {
      return jsonError('Please enter a valid 10-digit mobile number.', 400);
    }

    const check = await verifyOtp(normalized, body.otp || '');
    if (!check.verified) {
      return jsonError(check.error || 'Invalid OTP.', 401);
    }

    const role = isAdminPhone(normalized) ? 'admin' : 'user';
    const user = findOrCreateUserByPhone(normalized, {
      name: body.name,
      preferredLanguage: body.language,
      role,
    });

    const token = signAuthToken({
      userId: user.id,
      phone: user.phone,
      role: user.role,
    });

    const res = jsonOk({
      ok: true,
      mode: check.mode,
      token,
      user,
    });
    attachSessionCookie(res, token);
    return res;
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : 'OTP verification failed.',
      500,
    );
  }
}
