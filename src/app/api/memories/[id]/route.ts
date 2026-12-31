import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { deleteMemory } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const deleted = deleteMemory(id);
  if (!deleted) return jsonError('Memory not found.', 404);
  return jsonOk({ deleted: true, id });
}
