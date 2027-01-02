import type {
  AssistantIntent,
  MemoryCategory,
  MemoryRecord,
  ReminderRepeat,
  SupportedLanguage,
} from './types';
import { LANGUAGE_LABELS } from './types';

export interface GeminiConfig {
  configured: boolean;
  model: string;
  fallbackModels: string[];
  embeddingModel: string;
  transcribeModel: string;
  liveModel: string;
  liveVoice: string;
}

export interface ParsedAssistantAction {
  transcript: string;
  intent: AssistantIntent;
  reply: string;
  /** True when Tovi gently asks the user to also share a photo */
  suggestPhoto?: boolean;
  searchQuery?: string;
  memory?: {
    category: MemoryCategory;
    subject: string;
    summary: string;
    keywords: string[];
  };
  reminder?: {
    title: string;
    speakText: string;
    triggerAtIso: string;
    repeat: ReminderRepeat;
  };
}

export function getGeminiConfig(): GeminiConfig {
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const fallbackRaw =
    process.env.GEMINI_FALLBACK_MODELS?.trim() ||
    'gemini-3.1-flash-lite,gemini-3.8-flash';
  const fallbackModels = fallbackRaw
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m && m !== model);
  return {
    configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    model,
    fallbackModels,
    embeddingModel:
      process.env.GEMINI_EMBEDDING_MODEL?.trim() || 'gemini-embedding-2',
    transcribeModel:
      process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || 'gemini-3.5-transcribe',
    liveModel: process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-4-live',
    liveVoice: process.env.GEMINI_LIVE_VOICE?.trim() || 'Fola',
  };
}

function getTranscribeLanguageCodes(language: SupportedLanguage): string[] {
  // Hinglish benefits from empty list (auto code-switching across Hindi + English)
  switch (language) {
    case 'hi':
      return ['hi-IN'];
    case 'en':
      return ['en-IN'];
    case 'gu':
      return ['gu-IN'];
    case 'mr':
      return ['mr-IN'];
    case 'hinglish':
    default:
      return [];
  }
}

/**
 * Transcribes short voice clips via Gemini 3.5 Transcribe (Interactions API).
 * Returns null if no key is configured or if transcription fails so caller can fall back.
 */
export async function transcribeAudioWithGemini(input: {
  audioBase64: string;
  audioMimeType: string;
  language: SupportedLanguage;
}): Promise<string | null> {
  const apiKey = getApiKey();
  if (!apiKey || !input.audioBase64.trim()) return null;

  const { transcribeModel } = getGeminiConfig();
  const url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const cleanBase64 = input.audioBase64.includes(',')
    ? input.audioBase64.split(',').pop() || ''
    : input.audioBase64;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: transcribeModel,
        input: [
          {
            type: 'audio',
            data: cleanBase64,
            mime_type: input.audioMimeType || 'audio/mp4',
          },
        ],
        generation_config: {
          transcription_config: {
            language_codes: getTranscribeLanguageCodes(input.language),
          },
        },
      }),
    });

    if (!res.ok) return null;

    const data = (await res.json()) as {
      output_text?: string;
      outputs?: Array<{
        type?: string;
        text?: string;
        content?: Array<{ type?: string; text?: string }>;
      }>;
    };

    if (typeof data.output_text === 'string' && data.output_text.trim()) {
      return data.output_text.trim();
    }

    const parts: string[] = [];
    for (const out of data.outputs || []) {
      if (typeof out.text === 'string' && out.text.trim()) {
        parts.push(out.text.trim());
      }
      for (const c of out.content || []) {
        if (typeof c.text === 'string' && c.text.trim()) {
          parts.push(c.text.trim());
        }
      }
    }
    const joined = parts.join(' ').trim();
    return joined || null;
  } catch {
    return null;
  }
}

async function generateWithFallback(
  apiKey: string,
  body: Record<string, unknown>,
): Promise<{ candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }> {
  const { model, fallbackModels } = getGeminiConfig();
  const candidates = [model, ...fallbackModels];
  let lastError = 'Gemini API request failed.';

  for (const candidate of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      return (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
    }
    const errText = await res.text();
    lastError = `Gemini API error on ${candidate} (${res.status}): ${errText.slice(0, 300)}`;
    // Fall back on rate limits (429) or transient unavailability (503) or unknown model ID (404)
    if (res.status !== 429 && res.status !== 503 && res.status !== 404) {
      throw new Error(lastError);
    }
  }
  throw new Error(lastError);
}

function getApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key ? key : null;
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

export async function generateEmbedding(
  text: string,
): Promise<number[] | undefined> {
  const apiKey = getApiKey();
  if (!apiKey || !text.trim()) return undefined;

  const { embeddingModel } = getGeminiConfig();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(embeddingModel)}:embedContent`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: `models/${embeddingModel}`,
        content: {
          parts: [{ text: text.trim() }],
        },
      }),
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { embedding?: { values?: number[] } };
    return Array.isArray(data.embedding?.values)
      ? data.embedding.values
      : undefined;
  } catch {
    return undefined;
  }
}

export async function parseWithGemini(input: {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  imageBase64?: string;
  imageMimeType?: string;
  language: SupportedLanguage;
  userName: string;
  nowIso: string;
  timezoneOffsetMinutes?: number;
}): Promise<ParsedAssistantAction> {
  const apiKey = getApiKey();
  if (!apiKey) {
    return parseWithDemoFallback(input);
  }

  const languageLabel = LANGUAGE_LABELS[input.language] || 'Hinglish';
  const tzOffset =
    typeof input.timezoneOffsetMinutes === 'number'
      ? input.timezoneOffsetMinutes
      : -330; // Default IST (+05:30)
  const localNow = new Date(
    new Date(input.nowIso).getTime() - tzOffset * 60 * 1000,
  )
    .toISOString()
    .replace('Z', '');

  const hasPhoto = Boolean(input.imageBase64 && input.imageMimeType);

  const systemPrompt = `You are Tovi, a witty, playfully sassy, warm-hearted personal memory and reminder assistant for forgetful users in India.
User name: ${input.userName}
Preferred reply language: ${languageLabel}
Current UTC time: ${input.nowIso}
Current local time (approx): ${localNow}
Timezone offset minutes (JS getTimezoneOffset convention, IST is -330): ${tzOffset}
Photo attached right now: ${hasPhoto ? 'YES' : 'NO'}

Classify the user's message into EXACTLY ONE intent and return ONLY valid JSON matching this shape:
{
  "transcript": "what the user said (verbatim or cleaned; if photo only, describe briefly)",
  "intent": "SAVE_MEMORY" | "SET_REMINDER" | "ASK_MEMORY" | "LIST_REMINDERS" | "CHAT",
  "reply": "short, punchy, playfully sassy yet affectionate spoken reply (1-2 sentences) strictly in ${languageLabel}",
  "suggestPhoto": true or false,
  "searchQuery": "clean search terms if intent is ASK_MEMORY",
  "memory": {
    "category": "item_location" | "thought" | "health" | "person" | "other",
    "subject": "short item or topic name",
    "summary": "clear 1-sentence fact including where/when (and visual details if a photo is attached)",
    "keywords": ["6 to 10 synonyms in English, Hinglish, and Hindi/Devanagari for easy retrieval"]
  },
  "reminder": {
    "title": "short reminder title",
    "speakText": "playfully sassy yet clear spoken alert in ${languageLabel}",
    "triggerAtIso": "ISO 8601 UTC timestamp for when to remind",
    "repeat": "none" | "daily" | "weekly"
  }
}

Rules:
- Only include "memory" when intent is SAVE_MEMORY.
- If intent is SAVE_MEMORY for a physical item location or medicine (category "item_location" or "health") AND no photo is attached right now, set "suggestPhoto": true AND sassily ask the user in ${languageLabel} to share a photo too so they don't lose track or blame you later (for example: "Acha ji, yaad rakh lungi — par photo bhi bhej do, warna baad mein mujhe mat bolna!").
- If a photo IS attached right now, set "suggestPhoto": false, inspect the photo carefully, include helpful visual details in "summary" (color, drawer, shelf, medicine label, nearby objects), and confirm with playful sass that both the note and photo are saved.
- Only include "reminder" when intent is SET_REMINDER. If the user says e.g. "mujhe 5 bje dava ka yaad dilana" and it's currently before 5 PM, assume today 17:00 local time; if past 5 PM, assume tomorrow 17:00 local time (or next morning if context clearly implies morning). Convert to valid UTC ISO timestamp.
- Only include "searchQuery" when intent is ASK_MEMORY.
- Keep your sass playful, cheeky, and caring — never mean or rude, and ALWAYS keep exact times, locations, and facts crystal clear.
- Never invent memories you haven't been given.`;

  const parts: Array<Record<string, unknown>> = [];
  if (input.audioBase64 && input.audioMimeType) {
    parts.push({
      inlineData: {
        mimeType: input.audioMimeType,
        data: input.audioBase64,
      },
    });
  }
  if (input.imageBase64 && input.imageMimeType) {
    parts.push({
      inlineData: {
        mimeType: input.imageMimeType,
        data: input.imageBase64,
      },
    });
  }
  if (input.text?.trim()) {
    parts.push({ text: input.text.trim() });
  } else if (hasPhoto) {
    parts.push({
      text: 'The user shared this photo so they can remember where something is or what it is. Save it as a helpful memory.',
    });
  } else if (input.audioBase64) {
    parts.push({
      text: 'Listen to the user audio and return the JSON object.',
    });
  }

  const payload = await generateWithFallback(apiKey, {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
    },
  });
  const textOut =
    payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '{}';
  const parsed = JSON.parse(extractJsonObject(textOut)) as Partial<ParsedAssistantAction>;

  const validIntents: AssistantIntent[] = [
    'SAVE_MEMORY',
    'SET_REMINDER',
    'ASK_MEMORY',
    'LIST_REMINDERS',
    'CHAT',
  ];
  const intent: AssistantIntent =
    parsed.intent && validIntents.includes(parsed.intent)
      ? parsed.intent
      : 'CHAT';

  const shouldSuggestPhoto =
    Boolean(parsed.suggestPhoto) ||
    (!hasPhoto &&
      intent === 'SAVE_MEMORY' &&
      (parsed.memory?.category === 'item_location' ||
        parsed.memory?.category === 'health'));

  return {
    transcript: parsed.transcript?.trim() || input.text?.trim() || '',
    intent,
    reply: parsed.reply?.trim() || 'Ji, maine sun liya.',
    suggestPhoto: hasPhoto ? false : shouldSuggestPhoto,
    searchQuery: parsed.searchQuery?.trim(),
    memory: parsed.memory,
    reminder: parsed.reminder,
  };
}

export async function answerMemoryQuestionWithGemini(input: {
  question: string;
  language: SupportedLanguage;
  userName: string;
  memories: MemoryRecord[];
}): Promise<string> {
  const apiKey = getApiKey();
  if (!apiKey) {
    return answerMemoryQuestionDemo(input.question, input.memories, input.language);
  }

  const languageLabel = LANGUAGE_LABELS[input.language] || 'Hinglish';
  const contextLines =
    input.memories.length > 0
      ? input.memories
          .map(
            (m, i) =>
              `${i + 1}. [${m.category}] ${m.subject}: ${m.summary} (saved: ${m.updatedAt}, raw: "${m.rawText}")`,
          )
          .join('\n')
      : 'No saved memories found yet.';

  const prompt = `You are Tovi, a witty, playfully sassy, warm-hearted assistant for forgetful users.
Reply strictly in ${languageLabel} in 1-2 short, punchy sentences suitable for speaking aloud (playful teasing is great, never mean, always clear on the actual fact).
User (${input.userName}) asked: "${input.question}"

Relevant saved memories (newest updates first):
${contextLines}

If multiple memories mention the same item, trust the MOST RECENT one.
If nothing matches, cheekily say you don't have it saved yet and tell them to spill it next time so you can remember. Do not make up facts.`;

  let payload;
  try {
    payload = await generateWithFallback(apiKey, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
    });
  } catch {
    return answerMemoryQuestionDemo(input.question, input.memories, input.language);
  }
  return (
    payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
    answerMemoryQuestionDemo(input.question, input.memories, input.language)
  );
}

/**
 * Local fallback parser used ONLY when GEMINI_API_KEY is not configured yet.
 * Lets developers test the complete mobile + admin flow offline before adding a key.
 */
function parseWithDemoFallback(input: {
  text?: string;
  imageBase64?: string;
  language: SupportedLanguage;
  nowIso: string;
  timezoneOffsetMinutes?: number;
}): ParsedAssistantAction {
  const raw = (input.text || '').trim();
  const hasPhoto = Boolean(input.imageBase64);
  const lower = raw.toLowerCase();

  if (!raw && !hasPhoto) {
    return {
      transcript: '',
      intent: 'CHAT',
      reply:
        input.language === 'en'
          ? 'Please speak or share a photo with Tovi.'
          : 'Kripya bolkar ya photo bhejkar batayein.',
    };
  }

  if (!raw && hasPhoto) {
    return {
      transcript: 'Photo shared',
      intent: 'SAVE_MEMORY',
      suggestPhoto: false,
      reply:
        input.language === 'en'
          ? 'Saved your photo! When you ask later, I will show it to you.'
          : 'Thik hai, maine aapki photo save kar li! Jab aap poochoge, main dikha dunga.',
      memory: {
        category: 'item_location',
        subject: 'Saved Photo',
        summary: 'Photo saved for visual recall',
        keywords: ['photo', 'image', 'tasveer', 'saved'],
      },
    };
  }

  // Reminder detection (English / Hinglish / Hindi)
  const isReminder =
    /remind|yaad|alarm|baje|bje|बजे|याद/.test(lower) &&
    !/kaha|where|kab|what|list|show|dikhao/.test(lower);

  if (isReminder) {
    const triggerAt = computeSimpleTriggerTime(
      lower,
      input.nowIso,
      input.timezoneOffsetMinutes,
    );
    const cleanedTitle = extractReminderTitle(raw);
    const repeat: ReminderRepeat = /daily|roz|har din|every day|रोज/.test(lower)
      ? 'daily'
      : /weekly|har hafte|every week/.test(lower)
        ? 'weekly'
        : 'none';
    const localTimeText = triggerAt.toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });

    return {
      transcript: raw,
      intent: 'SET_REMINDER',
      reply:
        input.language === 'en'
          ? `Okay, I will remind you about "${cleanedTitle}" at ${localTimeText}.`
          : `Thik hai, main aapko ${localTimeText} par "${cleanedTitle}" ki yaad dila dunga.`,
      reminder: {
        title: cleanedTitle,
        speakText:
          input.language === 'en'
            ? `Reminder: ${cleanedTitle}`
            : `Yaad dilana hai: ${cleanedTitle}`,
        triggerAtIso: triggerAt.toISOString(),
        repeat,
      },
    };
  }

  // List reminders
  if (/my reminder|reminders|yaad list|mere reminder/.test(lower)) {
    return {
      transcript: raw,
      intent: 'LIST_REMINDERS',
      reply:
        input.language === 'en'
          ? 'Here are your upcoming reminders.'
          : 'Yeh rahe aapke aane wale reminders.',
    };
  }

  // Ask memory
  const isQuestion =
    raw.includes('?') ||
    /kaha|kahan|kidhar|where|what did i|batao|find|search|कहाँ|कहा|किधर/.test(
      lower,
    );
  if (isQuestion) {
    return {
      transcript: raw,
      intent: 'ASK_MEMORY',
      searchQuery: raw,
      reply: '',
    };
  }

  // Default: save as memory
  const isLocation =
    /rakha|rakhi|rakh diya|kept|put|on the|inside|drawer|door|table|almari|shelf|fridge|bag|room|रखा|रखी/.test(
      lower,
    );
  const category: MemoryCategory = /dava|dawai|medicine|pill|doctor|bp|sugar|दवा/.test(
    lower,
  )
    ? 'health'
    : isLocation
      ? 'item_location'
      : 'thought';

  const words = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const subject = words.slice(0, 3).join(' ') || 'Saved note';
  const suggestPhoto =
    !hasPhoto && (category === 'item_location' || category === 'health');

  let reply: string;
  if (hasPhoto) {
    reply =
      input.language === 'en'
        ? `Got it, I saved your note and photo: "${raw}".`
        : `Thik hai, maine yeh baat aur photo dono yaad rakh liye: "${raw}".`;
  } else if (suggestPhoto) {
    reply =
      input.language === 'en'
        ? `Okay, I will remember that! If you can, please share a photo too so it is easier to recall.`
        : `Thik hai, main yeh yaad rakhunga! Agar photo share kar sako to woh bhi kar do.`;
  } else {
    reply =
      input.language === 'en'
        ? `Got it, I saved that: "${raw}".`
        : `Ji, maine yaad rakh liya: "${raw}".`;
  }

  return {
    transcript: raw,
    intent: 'SAVE_MEMORY',
    suggestPhoto,
    reply,
    memory: {
      category,
      subject: subject.charAt(0).toUpperCase() + subject.slice(1),
      summary: raw,
      keywords: words.slice(0, 10),
    },
  };
}

function answerMemoryQuestionDemo(
  _question: string,
  memories: MemoryRecord[],
  language: SupportedLanguage,
): string {
  if (memories.length === 0) {
    return language === 'en'
      ? "I don't have that saved yet. Tell me where you kept it and I will remember."
      : 'Mujhe iske baare mein kuch yaad nahi hai. Aap bata dijiye, main save kar lunga.';
  }
  const top = memories[0];
  return language === 'en'
    ? `You told me: ${top.summary}`
    : `Aapne bataya tha: ${top.summary}`;
}

function computeSimpleTriggerTime(
  lower: string,
  nowIso: string,
  timezoneOffsetMinutes?: number,
): Date {
  const now = new Date(nowIso);
  const minMatch = lower.match(/(\d+)\s*(?:min|minute|minutes|मिनट)/);
  if (minMatch) {
    return new Date(now.getTime() + Number(minMatch[1]) * 60 * 1000);
  }

  const timeMatch = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm|bje|baje|बजे)?/);
  if (timeMatch) {
    let hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2] || 0);
    const meridiem = timeMatch[3];
    if (meridiem === 'pm' && hour < 12) hour += 12;
    else if (meridiem === 'am' && hour === 12) hour = 0;
    else if (
      (meridiem === 'bje' || meridiem === 'baje' || meridiem === 'बजे' || !meridiem) &&
      hour >= 1 &&
      hour <= 11
    ) {
      if (/subah|morning|सुबह/.test(lower)) {
        // Keep AM
      } else if (/shaam|evening|raat|night|शाम|रात|dophar|afternoon/.test(lower)) {
        hour += 12;
      } else if (hour <= 8) {
        // Elderly reminders like "5 bje dava" usually mean PM if in daytime context
        hour += 12;
      }
    }

    const offsetMs = (timezoneOffsetMinutes ?? -330) * 60 * 1000;
    const localNow = new Date(now.getTime() - offsetMs);
    const targetLocal = new Date(localNow);
    targetLocal.setUTCHours(hour, minute, 0, 0);
    if (targetLocal.getTime() <= localNow.getTime()) {
      targetLocal.setUTCDate(targetLocal.getUTCDate() + 1);
    }
    return new Date(targetLocal.getTime() + offsetMs);
  }

  // Default: 1 hour from now
  return new Date(now.getTime() + 60 * 60 * 1000);
}

function extractReminderTitle(raw: string): string {
  const cleaned = raw
    .replace(
      /\b(remind me|remind|mujhe|muze|yaad dilana|yaad dilao|yaad rakhna|ka|ki|ke|at|for|to|daily|roz|subah|shaam|raat|am|pm|bje|baje)\b/gi,
      ' ',
    )
    .replace(/\d{1,2}(:\d{2})?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned
    ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
    : 'Reminder';
}
