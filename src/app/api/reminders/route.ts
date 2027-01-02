import { pregenerateReminderAudio } from '@/lib/audio';
import { requireAuth } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import {
  addReminder,
  getUserById,
  listReminders,
  upsertUser,
} from '@/lib/store';
import type { ReminderRepeat } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const { searchParams } = new URL(req.url);
  const requestedUserId = searchParams.get('userId')?.trim() || undefined;
  const effectiveUserId = auth.role === 'admin' ? requestedUserId : auth.sub;
  return jsonOk({ reminders: await listReminders(effectiveUserId) });
}

export async function POST(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  try {
    const body = (await req.json()) as {
      userId?: string;
      title?: string;
      speakText?: string;
      triggerAtIso?: string;
      repeat?: ReminderRepeat;
    };
    if (!body.title?.trim() || !body.triggerAtIso) {
      return jsonError('title and triggerAtIso are required.');
    }
    const userId =
      auth.role === 'admin' && body.userId?.trim()
        ? body.userId.trim()
        : auth.sub;
    await upsertUser({ id: userId });

    const reminder = await addReminder({
      userId,
      title: body.title.trim(),
      speakText: body.speakText?.trim() || body.title.trim(),
      triggerAtIso: body.triggerAtIso,
      repeat: body.repeat || 'none',
    });
    const owner = await getUserById(userId);
    pregenerateReminderAudio(
      reminder.id,
      reminder.speakText,
      owner?.preferredLanguage || 'hinglish',
    );
    return jsonOk({ reminder }, 201);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Invalid body');
  }
}
