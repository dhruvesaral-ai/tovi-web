import { getAuthConfig } from '@/lib/auth';
import { getGeminiConfig } from '@/lib/gemini';
import { jsonOk, optionsResponse } from '@/lib/http';
import { getStorageBackend } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  const gemini = getGeminiConfig();
  const auth = getAuthConfig();
  return jsonOk({
    status: 'ok',
    service: 'tovi-web-backend',
    storage: getStorageBackend(),
    mode: gemini.configured ? 'gemini' : 'demo',
    gemini,
    auth: {
      msg91Enabled: auth.msg91Enabled,
      otpLength: auth.otpLength,
      msg91Configured: auth.msg91Configured,
      adminPasswordConfigured: auth.adminPasswordConfigured,
    },
  });
}
