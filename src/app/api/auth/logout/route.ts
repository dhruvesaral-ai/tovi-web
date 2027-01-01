import { clearSessionCookie } from '@/lib/auth';
import { jsonOk, optionsResponse } from '@/lib/http';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST() {
  const res = jsonOk({ ok: true });
  clearSessionCookie(res);
  return res;
}
