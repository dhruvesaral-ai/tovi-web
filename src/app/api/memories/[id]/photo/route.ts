import { requireAuth } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import {
  attachMemoryPhoto,
  getMemoryById,
  savePhotoFile,
  stripEmbedding,
} from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(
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

  try {
    const body = (await req.json()) as {
      imageBase64?: string;
      imageMimeType?: string;
    };
    if (!body.imageBase64?.trim()) {
      return jsonError('imageBase64 is required.');
    }
    const photoUrl = savePhotoFile(
      id,
      body.imageBase64,
      body.imageMimeType || 'image/jpeg',
    );
    const updated = await attachMemoryPhoto(id, photoUrl);
    if (!updated) {
      return jsonError('Memory not found.', 404);
    }
    return jsonOk({ memory: stripEmbedding(updated), photoUrl });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Upload failed', 500);
  }
}
