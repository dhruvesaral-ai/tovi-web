import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { listUsers, upsertUser } from '@/lib/store';
import type { SupportedLanguage } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  return jsonOk({ users: listUsers() });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      id?: string;
      name?: string;
      preferredLanguage?: SupportedLanguage;
    };
    const user = upsertUser({
      id: body.id,
      name: body.name,
      preferredLanguage: body.preferredLanguage,
    });
    return jsonOk({ user }, 201);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Invalid body');
  }
}
