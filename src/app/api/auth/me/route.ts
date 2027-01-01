import { requireAuth } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { getUserById } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  if (auth.role === 'admin' && auth.sub === 'admin') {
    return jsonOk({
      user: {
        id: 'admin',
        role: 'admin',
        name: 'Admin',
        phone: auth.phone,
        preferredLanguage: 'en',
      },
    });
  }

  const user = await getUserById(auth.sub);
  if (!user) {
    return jsonError('User account not found. Please log in again.', 401);
  }
  return jsonOk({ user });
}
