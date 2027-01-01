import { requireAuth } from '@/lib/auth';
import { generateEmbedding } from '@/lib/gemini';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { addMemory, listMemories, stripEmbedding, upsertUser } from '@/lib/store';
import type { MemoryCategory } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const requestedUserId = searchParams.get('userId')?.trim() || undefined;
  const effectiveUserId = auth.role === 'admin' ? requestedUserId : auth.sub;
  const memories = (await listMemories(effectiveUserId)).map(stripEmbedding);
  return jsonOk({ memories });
}

export async function POST(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  try {
    const body = (await req.json()) as {
      userId?: string;
      category?: MemoryCategory;
      subject?: string;
      summary?: string;
      rawText?: string;
      keywords?: string[];
    };
    const text = body.summary?.trim() || body.rawText?.trim();
    if (!text) return jsonError('Memory summary or rawText is required.');

    const userId =
      auth.role === 'admin' && body.userId?.trim()
        ? body.userId.trim()
        : auth.sub;
    await upsertUser({ id: userId });

    const subject = body.subject?.trim() || text.slice(0, 32);
    const keywords = Array.isArray(body.keywords)
      ? body.keywords
      : text.toLowerCase().split(/\s+/).slice(0, 8);
    const embedding = await generateEmbedding(
      `${subject}. ${text}. ${keywords.join(', ')}`,
    );

    const memory = await addMemory({
      userId,
      category: body.category || 'other',
      subject,
      summary: text,
      rawText: body.rawText?.trim() || text,
      keywords,
      embedding,
    });
    return jsonOk({ memory: stripEmbedding(memory) }, 201);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Invalid body');
  }
}
