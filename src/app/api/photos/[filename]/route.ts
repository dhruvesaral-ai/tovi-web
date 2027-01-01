import { readFileSync } from 'node:fs';
import { requireAuth } from '@/lib/auth';
import { jsonError } from '@/lib/http';
import { getMemoryByPhotoFilename, getPhotoFilePath } from '@/lib/store';

export async function GET(
  req: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const { filename } = await context.params;
  const ownerMemory = await getMemoryByPhotoFilename(filename);
  if (ownerMemory && auth.role !== 'admin' && ownerMemory.userId !== auth.sub) {
    return jsonError('Forbidden.', 403);
  }

  const fullPath = getPhotoFilePath(filename);
  if (!fullPath) {
    return new Response('Photo not found', { status: 404 });
  }
  const bytes = readFileSync(fullPath);
  const lower = filename.toLowerCase();
  const contentType = lower.endsWith('.png')
    ? 'image/png'
    : lower.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=3600',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
