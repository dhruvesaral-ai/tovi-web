import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { deleteReminder, updateReminderStatus } from '@/lib/store';
import type { ReminderStatus } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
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
    const updated = updateReminderStatus(id, body.status);
    if (!updated) return jsonError('Reminder not found.', 404);
    return jsonOk({ reminder: updated });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : 'Invalid body');
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const deleted = deleteReminder(id);
  if (!deleted) return jsonError('Reminder not found.', 404);
  return jsonOk({ deleted: true, id });
}
