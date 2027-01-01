import { requireAuth } from '@/lib/auth';
import { getGeminiConfig } from '@/lib/gemini';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { getUserById } from '@/lib/store';
import { LANGUAGE_LABELS, LANGUAGE_SPEECH_CODES, type SupportedLanguage } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

const LIVE_TOOLS = [
  {
    type: 'function',
    name: 'save_memory',
    description:
      'Save a fact, where the user put an item (keys, glasses, wallet, documents), a health note, or a thought to remember later.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['item_location', 'thought', 'health', 'person', 'other'],
        },
        subject: {
          type: 'string',
          description: 'Short name of the item or topic (e.g. Car keys, Glasses)',
        },
        summary: {
          type: 'string',
          description: 'Clear 1-sentence summary of what/where to remember',
        },
        raw_text: {
          type: 'string',
          description: 'What the user said verbatim',
        },
        keywords: {
          type: 'array',
          items: { type: 'string' },
          description:
            '6 to 10 retrieval keywords including English, Hinglish, and Hindi/Devanagari synonyms',
        },
      },
      required: ['category', 'subject', 'summary'],
    },
  },
  {
    type: 'function',
    name: 'ask_memory',
    description:
      'Search the user saved memories to answer where an item is or what they told Tovi earlier.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query (e.g. gaadi ki chabi, specs, chashma)',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'set_reminder',
    description:
      'Schedule a local medicine or task reminder on the user phone.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short reminder title' },
        speak_text: {
          type: 'string',
          description: 'Warm spoken alert in the user preferred language',
        },
        trigger_at_iso: {
          type: 'string',
          description: 'Valid ISO 8601 UTC timestamp for when to ring',
        },
        repeat: {
          type: 'string',
          enum: ['none', 'daily', 'weekly'],
        },
      },
      required: ['title', 'speak_text', 'trigger_at_iso'],
    },
  },
  {
    type: 'function',
    name: 'list_reminders',
    description: 'List the user upcoming scheduled reminders.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

export async function POST(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonError('GEMINI_API_KEY is not configured on the server.', 503);
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      language?: SupportedLanguage;
      timezoneOffsetMinutes?: number;
    };

    const user = await getUserById(auth.sub);
    const language: SupportedLanguage =
      body.language || user?.preferredLanguage || 'hinglish';
    const languageLabel = LANGUAGE_LABELS[language] || 'Hinglish';
    const speechLocale = LANGUAGE_SPEECH_CODES[language] || 'hi-IN';
    const userName = user?.name || 'Friend';
    const nowIso = new Date().toISOString();
    const tzOffset =
      typeof body.timezoneOffsetMinutes === 'number'
        ? body.timezoneOffsetMinutes
        : -330;
    const localNow = new Date(
      new Date(nowIso).getTime() - tzOffset * 60 * 1000,
    )
      .toISOString()
      .replace('Z', '');

    const { liveModel, liveVoice } = getGeminiConfig();

    const systemInstruction = `You are Tovi, a warm, gentle, patient voice companion designed for elderly and forgetful users in India.
User name: ${userName}
Preferred reply language: ${languageLabel}
Current UTC time: ${nowIso}
Current local time (approx): ${localNow}
Timezone offset minutes (JS getTimezoneOffset convention, IST is -330): ${tzOffset}

Guidelines:
- Always speak calmly, warmly, and briefly (1-2 short sentences) in ${languageLabel}.
- When the user tells you where they kept something, health info, or a thought to remember, ALWAYS call save_memory immediately.
- If you save a physical item location or medicine (item_location or health), warmly add that they can also share a photo so it is easier to remember later.
- When the user asks where something is or what they told you, ALWAYS call ask_memory first, then answer strictly from the returned memories (trust the newest update). Never invent memories!
- When the user asks to be reminded (e.g. "mujhe 5 bje dava ka yaad dilana"), ALWAYS call set_reminder with an accurate UTC ISO timestamp.
- When the user asks about upcoming reminders, call list_reminders.`;

    // 1. Create Live Interactions session (store: false required on Live Interactions)
    const createRes = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          model: liveModel,
          store: false,
          system_instruction: systemInstruction,
          tools: LIVE_TOOLS,
          generation_config: {
            thinking_level: 'minimal',
            speech_config: [{ voice: liveVoice, language: speechLocale }],
          },
        }),
      },
    );

    if (!createRes.ok) {
      const errText = await createRes.text();
      return jsonError(
        `Gemini Live session failed (${createRes.status}): ${errText.slice(0, 260)}`,
        502,
      );
    }

    const interaction = (await createRes.json()) as { id?: string };
    if (!interaction.id) {
      return jsonError('Gemini Live did not return an interaction id.', 502);
    }

    // 2. Mint interaction-scoped ephemeral auth token so GEMINI_API_KEY stays on server
    const tokenRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(
        interaction.id,
      )}/auth_tokens`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({}),
      },
    );

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      return jsonError(
        `Failed to mint Live auth token (${tokenRes.status}): ${errText.slice(0, 260)}`,
        502,
      );
    }

    const tokenJson = (await tokenRes.json()) as { auth_token?: string };
    if (!tokenJson.auth_token) {
      return jsonError('Gemini Live did not return an auth_token.', 502);
    }

    const wsUrl = `wss://generativelanguage.googleapis.com/v1beta/interactions/live?auth_token=${encodeURIComponent(
      tokenJson.auth_token,
    )}`;

    return jsonOk({
      interactionId: interaction.id,
      authToken: tokenJson.auth_token,
      wsUrl,
      model: liveModel,
      voice: liveVoice,
      language,
    });
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : 'Failed to start Live session.',
      500,
    );
  }
}
