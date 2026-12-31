import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { addReminder, listReminders, upsertUser } from '@/lib/store';
import type { ReminderRepeat } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId') || undefined;
  return jsonOk({ reminders: listReminders(userId) });
}

export async function POST(req: Request) {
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
    const userId = body.userId?.trim() || 'default-user';
    upsertUser({ id: userId });

    const reminder = addReminder({
      userId,
      title: body.title.trim(),
      speakText: body.speakText?.trim() || body.title.trim(),
      triggerAtIso: body.triggerAtIso,
      repeat: body.repeat || 'none',
    });
    return jsonOk({ reminder }, 201);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Invalid body');
  }
}
