import { requireAdmin, requireAuth } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { listUsers, upsertUser } from '@/lib/store';
import type { SupportedLanguage } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const { error } = requireAdmin(req);
  if (error) return error;
  return jsonOk({ users: await listUsers() });
}

export async function POST(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  try {
    const body = (await req.json()) as {
      id?: string;
      name?: string;
      preferredLanguage?: SupportedLanguage;
    };
    const targetId =
      auth.role === 'admin' && body.id?.trim() ? body.id.trim() : auth.sub;
    const user = await upsertUser({
      id: targetId,
      phone: targetId === auth.sub ? auth.phone : undefined,
      role: targetId === auth.sub ? auth.role : undefined,
      name: body.name,
      preferredLanguage: body.preferredLanguage,
    });
    return jsonOk({ user }, 200);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Invalid body');
  }
}
