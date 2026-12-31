import { getGeminiConfig } from '@/lib/gemini';
import { jsonOk, optionsResponse } from '@/lib/http';
import { readDb } from '@/lib/store';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  const db = readDb();
  const gemini = getGeminiConfig();
  return jsonOk({
    status: 'ok',
    service: 'tovi-web-backend',
    mode: gemini.configured ? 'gemini' : 'demo',
    gemini,
    counts: {
      users: db.users.length,
      memories: db.memories.length,
      reminders: db.reminders.length,
      conversations: db.conversations.length,
    },
  });
}
