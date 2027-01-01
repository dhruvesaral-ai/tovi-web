import { requireAuth } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { deleteMemory, getMemoryById } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const { id } = await context.params;
  const existing = await getMemoryById(id);
  if (!existing) return jsonError('Memory not found.', 404);
  if (auth.role !== 'admin' && existing.userId !== auth.sub) {
    return jsonError('Forbidden.', 403);
  }

  await deleteMemory(id);
  return jsonOk({ deleted: true, id });
}
