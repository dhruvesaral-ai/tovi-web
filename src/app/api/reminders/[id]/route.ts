import { deleteReminderAudioFile } from '@/lib/audio';
import { requireAuth } from '@/lib/auth';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import {
  deleteReminder,
  getReminderById,
  updateReminderStatus,
} from '@/lib/store';
import type { ReminderStatus } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const { id } = await context.params;
  const existing = await getReminderById(id);
  if (!existing) return jsonError('Reminder not found.', 404);
  if (auth.role !== 'admin' && existing.userId !== auth.sub) {
    return jsonError('Forbidden.', 403);
  }

  try {
    const body = (await req.json()) as { status?: ReminderStatus };
    const allowed: ReminderStatus[] = [
      'scheduled',
      'taken',
      'missed',
      'cancelled',
    ];
    if (!body.status || !allowed.includes(body.status)) {
      return jsonError('Invalid status.');
    }
    const updated = await updateReminderStatus(id, body.status);
    if (!updated) return jsonError('Reminder not found.', 404);
    return jsonOk({ reminder: updated });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Invalid body');
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const { id } = await context.params;
  const existing = await getReminderById(id);
  if (!existing) return jsonError('Reminder not found.', 404);
  if (auth.role !== 'admin' && existing.userId !== auth.sub) {
    return jsonError('Forbidden.', 403);
  }

  await deleteReminder(id);
  deleteReminderAudioFile(id);
  return jsonOk({ deleted: true, id });
}
