import { pregenerateReminderAudio } from '@/lib/audio';
import { requireAuth } from '@/lib/auth';
import { generateEmbedding } from '@/lib/gemini';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import {
  addMemory,
  addReminder,
  appendConversation,
  listReminders,
  searchMemoriesForUser,
  stripEmbedding,
  upsertUser,
} from '@/lib/store';
import type { MemoryCategory, ReminderRepeat } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  try {
    const body = (await req.json()) as {
      name?: string;
      arguments?: Record<string, unknown>;
    };
    const toolName = body.name?.trim();
    const args = body.arguments ?? {};

    if (!toolName) {
      return jsonError('Tool name is required.', 400);
    }

    await upsertUser({ id: auth.sub });

    if (toolName === 'save_memory') {
      const allowedCats: MemoryCategory[] = [
        'item_location',
        'thought',
        'health',
        'person',
        'other',
      ];
      const rawCat = String(args.category || 'other') as MemoryCategory;
      const category: MemoryCategory = allowedCats.includes(rawCat)
        ? rawCat
        : 'other';
      const subject = String(args.subject || 'Saved note').trim();
      const summary = String(args.summary || args.raw_text || subject).trim();
      const rawText = String(args.raw_text || summary).trim();
      const keywords = Array.isArray(args.keywords)
        ? args.keywords.map((k) => String(k))
        : subject.toLowerCase().split(/\s+/);

      const embedding = await generateEmbedding(
        `${subject}. ${summary}. ${keywords.join(', ')}`,
      );
      const saved = await addMemory({
        userId: auth.sub,
        category,
        subject,
        summary,
        rawText,
        keywords,
        embedding,
      });

      const suggestPhoto =
        category === 'item_location' || category === 'health';

      await appendConversation({
        userId: auth.sub,
        role: 'user',
        text: rawText,
        intent: 'SAVE_MEMORY',
        mode: 'gemini',
      });

      return jsonOk({
        result: {
          ok: true,
          memoryId: saved.id,
          subject: saved.subject,
          summary: saved.summary,
          suggestPhoto,
        },
        suggestPhoto,
        savedMemory: stripEmbedding(saved),
      });
    }

    if (toolName === 'ask_memory') {
      const query = String(args.query || '').trim();
      const queryEmbedding = await generateEmbedding(query);
      const matched = await searchMemoriesForUser(
        auth.sub,
        query,
        queryEmbedding,
        6,
      );
      const cleanMatched = matched.map(stripEmbedding);

      await appendConversation({
        userId: auth.sub,
        role: 'user',
        text: query,
        intent: 'ASK_MEMORY',
        mode: 'gemini',
      });

      return jsonOk({
        result: {
          count: cleanMatched.length,
          memories: cleanMatched.map((m) => ({
            subject: m.subject,
            summary: m.summary,
            category: m.category,
            hasPhoto: Boolean(m.photoUrl),
            updatedAt: m.updatedAt,
          })),
        },
        matchedMemories: cleanMatched,
      });
    }

    if (toolName === 'set_reminder') {
      const title = String(args.title || 'Reminder').trim();
      const speakText = String(args.speak_text || title).trim();
      const triggerAtIso = String(
        args.trigger_at_iso || new Date(Date.now() + 3_600_000).toISOString(),
      );
      const rawRepeat = String(args.repeat || 'none');
      const repeat: ReminderRepeat =
        rawRepeat === 'daily' || rawRepeat === 'weekly' ? rawRepeat : 'none';

      const created = await addReminder({
        userId: auth.sub,
        title,
        speakText,
        triggerAtIso,
        repeat,
      });
      const user = await upsertUser({ id: auth.sub });
      pregenerateReminderAudio(
        created.id,
        created.speakText,
        user.preferredLanguage,
      );

      await appendConversation({
        userId: auth.sub,
        role: 'user',
        text: `Reminder: ${title} at ${triggerAtIso}`,
        intent: 'SET_REMINDER',
        mode: 'gemini',
      });

      return jsonOk({
        result: {
          ok: true,
          reminderId: created.id,
          title: created.title,
          triggerAtIso: created.triggerAtIso,
          repeat: created.repeat,
        },
        createdReminder: created,
      });
    }

    if (toolName === 'list_reminders') {
      const upcoming = (await listReminders(auth.sub)).filter(
        (r) => r.status === 'scheduled',
      );
      return jsonOk({
        result: {
          count: upcoming.length,
          reminders: upcoming.slice(0, 8).map((r) => ({
            title: r.title,
            triggerAtIso: r.triggerAtIso,
            repeat: r.repeat,
          })),
        },
        upcomingReminders: upcoming,
      });
    }

    return jsonError(`Unknown live tool: ${toolName}`, 400);
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : 'Live tool execution failed.',
      500,
    );
  }
}
