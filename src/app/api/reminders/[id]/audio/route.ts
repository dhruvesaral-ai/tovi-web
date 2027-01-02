import { ensureReminderAudio } from '@/lib/audio';
import { requireAuth } from '@/lib/auth';
import { jsonError, optionsResponse } from '@/lib/http';
import { getReminderById, getUserById } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const { id } = await context.params;
  const reminder = await getReminderById(id);
  if (!reminder) return jsonError('Reminder not found.', 404);
  if (auth.role !== 'admin' && reminder.userId !== auth.sub) {
    return jsonError('Forbidden.', 403);
  }

  const owner = await getUserById(reminder.userId);
  const wav = await ensureReminderAudio(
    reminder.id,
    reminder.speakText || reminder.title,
    owner?.preferredLanguage || 'hinglish',
  );

  if (!wav) {
    return jsonError('Could not generate reminder audio right now.', 503);
  }

  return new Response(new Uint8Array(wav), {
    status: 200,
    headers: {
      'Content-Type': 'audio/wav',
      'Content-Length': String(wav.length),
      'Cache-Control': 'private, max-age=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
