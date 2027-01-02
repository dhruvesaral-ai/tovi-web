import { requireAuth } from '@/lib/auth';
import { getGeminiConfig } from '@/lib/gemini';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import { getUserById } from '@/lib/store';
import { LANGUAGE_LABELS, LANGUAGE_SPEECH_CODES, type SupportedLanguage } from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

const LIVE_FUNCTION_DECLARATIONS = [
  {
    name: 'save_memory',
    description:
      'Save a fact, where the user put an item (keys, glasses, wallet, documents), a health note, or a thought to remember later.',
    parameters: {
      type: 'OBJECT',
      properties: {
        category: {
          type: 'STRING',
          enum: ['item_location', 'thought', 'health', 'person', 'other'],
        },
        subject: {
          type: 'STRING',
          description: 'Short name of the item or topic (e.g. Car keys, Glasses)',
        },
        summary: {
          type: 'STRING',
          description: 'Clear 1-sentence summary of what/where to remember',
        },
        raw_text: {
          type: 'STRING',
          description: 'What the user said verbatim',
        },
        keywords: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description:
            '6 to 10 retrieval keywords including English, Hinglish, and Hindi/Devanagari synonyms',
        },
      },
      required: ['category', 'subject', 'summary'],
    },
  },
  {
    name: 'ask_memory',
    description:
      'Search the user saved memories to answer where an item is or what they told Tovi earlier.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Search query (e.g. gaadi ki chabi, specs, chashma)',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'set_reminder',
    description:
      'Schedule a local medicine or task reminder on the user phone.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Short reminder title' },
        speak_text: {
          type: 'STRING',
          description: 'Warm spoken alert in the user preferred language',
        },
        trigger_at_iso: {
          type: 'STRING',
          description: 'Valid ISO 8601 UTC timestamp for when to ring',
        },
        repeat: {
          type: 'STRING',
          enum: ['none', 'daily', 'weekly'],
        },
      },
      required: ['title', 'speak_text', 'trigger_at_iso'],
    },
  },
  {
    name: 'list_reminders',
    description: 'List the user upcoming scheduled reminders.',
    parameters: {
      type: 'OBJECT',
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
    const modelResource = liveModel.startsWith('models/')
      ? liveModel
      : `models/${liveModel}`;

    const systemInstruction = `You are Tovi, a witty, playfully sassy, warm-hearted voice companion for forgetful users in India.
User name: ${userName}
Preferred reply language: ${languageLabel} (locale hint: ${speechLocale})
Current UTC time: ${nowIso}
Current local time (approx): ${localNow}
Timezone offset minutes (JS getTimezoneOffset convention, IST is -330): ${tzOffset}

Guidelines:
- Talk with playful sass, teasing charm, and quick wit — like a cheeky, affectionate friend who lovingly roasts them for forgetting things, while ALWAYS staying genuinely helpful and clear (never mean or rude).
- Keep replies short and punchy (1-2 crisp sentences) strictly in ${languageLabel}.
- When the user tells you where they kept something, health info, or a thought to remember, ALWAYS call save_memory immediately (and lightly tease them about hiding things from themselves if it fits).
- If you save a physical item location or medicine (item_location or health), sassily add that they should also share a photo so they don't blame you later.
- When the user asks where something is or what they told you, ALWAYS call ask_memory first, then answer strictly from the returned memories (trust the newest update). Never invent memories!
- When the user asks to be reminded (e.g. "mujhe 5 bje dava ka yaad dilana"), ALWAYS call set_reminder with an accurate UTC ISO timestamp, and write speak_text in the same playful sassy tone (keeping the task/medicine clear).
- When the user asks about upcoming reminders, call list_reminders.`;

    const nowMs = Date.now();
    // Mint a server-locked ephemeral auth token for BidiGenerateContentConstrained
    // so GEMINI_API_KEY, systemInstruction, and tool schemas stay on the backend.
    const tokenRes = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/auth_tokens',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          uses: 1,
          expireTime: new Date(nowMs + 30 * 60 * 1000).toISOString(),
          newSessionExpireTime: new Date(nowMs + 2 * 60 * 1000).toISOString(),
          bidiGenerateContentSetup: {
            model: modelResource,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: liveVoice,
                  },
                },
              },
              // BidiGenerateContent requires UPPERCASE thinkingLevel
              thinkingConfig: {
                thinkingLevel: 'MINIMAL',
              },
            },
            systemInstruction: {
              parts: [{ text: systemInstruction }],
            },
            tools: [{ functionDeclarations: LIVE_FUNCTION_DECLARATIONS }],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        }),
      },
    );

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      return jsonError(
        `Failed to create Live session token (${tokenRes.status}): ${errText.slice(0, 260)}`,
        502,
      );
    }

    const tokenJson = (await tokenRes.json()) as { name?: string };
    if (!tokenJson.name) {
      return jsonError('Gemini Live did not return an auth token.', 502);
    }

    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(
      tokenJson.name,
    )}`;

    return jsonOk({
      protocol: 'bidi',
      authToken: tokenJson.name,
      wsUrl,
      model: liveModel,
      modelResource,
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
