import { getAuthConfig, requireAdmin } from '@/lib/auth';
import { getGeminiConfig } from '@/lib/gemini';
import { jsonOk, optionsResponse } from '@/lib/http';
import { getAdminOverviewData } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const { error } = requireAdmin(req);
  if (error) return error;

  const overview = await getAdminOverviewData();
  const gemini = getGeminiConfig();
  const auth = getAuthConfig();

  return jsonOk({
    gemini,
    auth,
    ...overview,
  });
}
