import {
  attachSessionCookie,
  getAuthConfig,
  signAuthToken,
  verifyAdminPassword,
} from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const cfg = getAuthConfig();
    if (!cfg.adminPasswordConfigured) {
      return jsonError(
        'ADMIN_PASSWORD is not configured in .env. Set ADMIN_PASSWORD (or add your number to ADMIN_PHONES and use OTP login).',
        503,
      );
    }

    const body = (await req.json()) as { password?: string };
    if (!verifyAdminPassword(body.password || '')) {
      return jsonError('Invalid admin password.', 401);
    }

    const token = signAuthToken({
      userId: 'admin',
      role: 'admin',
      ttlSeconds: 60 * 60 * 24 * 7,
    });

    const res = jsonOk({
      ok: true,
      token,
      user: { id: 'admin', name: 'Admin', role: 'admin' },
    });
    attachSessionCookie(res, token);
    return res;
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Login failed', 500);
  }
}
