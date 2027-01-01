import { getAuthConfig, requireAdmin } from '@/lib/auth';
import { getGeminiConfig } from '@/lib/gemini';
import { jsonOk, optionsResponse } from '@/lib/http';
import { readDb, stripEmbedding } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const { error } = requireAdmin(req);
  if (error) return error;

  const db = readDb();
  const gemini = getGeminiConfig();
  const auth = getAuthConfig();

  const memoriesWithEmbeddings = db.memories.filter(
    (m) => Array.isArray(m.embedding) && m.embedding.length > 0,
  ).length;

  return jsonOk({
    gemini,
    auth,
    stats: {
      users: db.users.length,
      memories: db.memories.length,
      memoriesWithEmbeddings,
      remindersScheduled: db.reminders.filter((r) => r.status === 'scheduled')
        .length,
      remindersTaken: db.reminders.filter((r) => r.status === 'taken').length,
      conversations: db.conversations.length,
    },
    users: db.users.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)),
    memories: db.memories
      .map(stripEmbedding)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    reminders: db.reminders.sort((a, b) =>
      a.triggerAtIso.localeCompare(b.triggerAtIso),
    ),
    conversations: db.conversations
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 120),
  });
}
