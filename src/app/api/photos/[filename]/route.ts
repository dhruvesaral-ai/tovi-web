import { readFileSync } from 'node:fs';
import { getPhotoFilePath } from '@/lib/store';

export async function GET(
  _req: Request,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename } = await context.params;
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
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
