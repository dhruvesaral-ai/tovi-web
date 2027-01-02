import { pregenerateReminderAudio } from '@/lib/audio';
import { requireAuth } from '@/lib/auth';
import {
  answerMemoryQuestionWithGemini,
  generateEmbedding,
  getGeminiConfig,
  parseWithGemini,
  transcribeAudioWithGemini,
} from '@/lib/gemini';
import { jsonError, jsonOk, optionsResponse } from '@/lib/http';
import {
  addMemory,
  addReminder,
  appendConversation,
  attachMemoryPhoto,
  getMemoryById,
  listReminders,
  savePhotoFile,
  searchMemoriesForUser,
  stripEmbedding,
  upsertUser,
} from '@/lib/store';
import type {
  AssistantRequest,
  AssistantResponse,
  SupportedLanguage,
} from '@/lib/types';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const { auth, error } = requireAuth(req);
  if (error) return error;

  try {
    const body = (await req.json()) as AssistantRequest;
    const userId =
      auth.role === 'admin' && body.userId?.trim()
        ? body.userId.trim()
        : auth.sub;
    const language: SupportedLanguage = body.language || 'hinglish';
    const text = body.text?.trim() || '';
    const hasAudio = Boolean(body.audioBase64 && body.audioMimeType);
    const hasImage = Boolean(body.imageBase64);

    if (!text && !hasAudio && !hasImage) {
      return jsonError('Please provide voice, text, or a photo.');
    }

    const user = await upsertUser({
      id: userId,
      name: body.userName,
      preferredLanguage: language,
    });

    const geminiConfig = getGeminiConfig();
    const mode: 'gemini' | 'demo' = geminiConfig.configured ? 'gemini' : 'demo';

    if (body.attachToMemoryId && body.imageBase64) {
      const targetMemory = await getMemoryById(body.attachToMemoryId);
      if (!targetMemory) {
        return jsonError('Memory not found.', 404);
      }
      if (auth.role !== 'admin' && targetMemory.userId !== user.id) {
        return jsonError('Forbidden.', 403);
      }
      const photoUrl = savePhotoFile(
        body.attachToMemoryId,
        body.imageBase64,
        body.imageMimeType || 'image/jpeg',
      );
      const updated = await attachMemoryPhoto(body.attachToMemoryId, photoUrl);
      if (updated) {
        const reply =
          user.preferredLanguage === 'en'
            ? 'Perfect! I attached this photo to your note so you can recognize it easily.'
            : 'Bahut badhiya! Maine yeh photo bhi aapki baat ke saath save kar li.';
        await appendConversation({
          userId: user.id,
          role: 'user',
          text: '[Photo attached]',
          intent: 'SAVE_MEMORY',
          mode,
        });
        await appendConversation({
          userId: user.id,
          role: 'assistant',
          text: reply,
          intent: 'SAVE_MEMORY',
          mode,
        });
        return jsonOk<AssistantResponse>({
          intent: 'SAVE_MEMORY',
          mode,
          transcript: 'Photo attached',
          reply,
          suggestPhoto: false,
          savedMemory: stripEmbedding(updated),
        });
      }
    }

    let effectiveText = text;
    let transcribedByGemini = false;
    if (hasAudio && !effectiveText && geminiConfig.configured) {
      const transcribed = await transcribeAudioWithGemini({
        audioBase64: body.audioBase64 as string,
        audioMimeType: body.audioMimeType as string,
        language: user.preferredLanguage,
      });
      if (transcribed) {
        effectiveText = transcribed;
        transcribedByGemini = true;
      }
    }

    const parsed = await parseWithGemini({
      text: effectiveText,
      // Skip sending raw audio a second time when Gemini 3.5 Transcribe succeeded
      audioBase64: transcribedByGemini ? undefined : body.audioBase64,
      audioMimeType: transcribedByGemini ? undefined : body.audioMimeType,
      imageBase64: body.imageBase64,
      imageMimeType: body.imageMimeType || (hasImage ? 'image/jpeg' : undefined),
      language: user.preferredLanguage,
      userName: user.name,
      nowIso: new Date().toISOString(),
      timezoneOffsetMinutes: body.timezoneOffsetMinutes,
    });

    const userTranscript =
      parsed.transcript || text || (hasImage ? '[Photo]' : '[Voice message]');
    await appendConversation({
      userId: user.id,
      role: 'user',
      text: userTranscript,
      intent: parsed.intent,
      mode,
    });

    const response: AssistantResponse = {
      intent: parsed.intent,
      mode,
      transcript: userTranscript,
      reply: parsed.reply,
      suggestPhoto: parsed.suggestPhoto,
    };

    if (parsed.intent === 'SAVE_MEMORY') {
      const memDraft = parsed.memory ?? {
        category: 'other' as const,
        subject: userTranscript.slice(0, 32),
        summary: userTranscript,
        keywords: userTranscript.toLowerCase().split(/\s+/).slice(0, 8),
      };
      const embeddingText = `${memDraft.subject}. ${memDraft.summary}. ${memDraft.keywords.join(', ')}`;
      const embedding = await generateEmbedding(embeddingText);

      const saved = await addMemory({
        userId: user.id,
        category: memDraft.category,
        subject: memDraft.subject,
        summary: memDraft.summary,
        rawText: userTranscript,
        keywords: memDraft.keywords,
        embedding,
      });
      if (body.imageBase64) {
        const photoUrl = savePhotoFile(
          saved.id,
          body.imageBase64,
          body.imageMimeType || 'image/jpeg',
        );
        const withPhoto =
          (await attachMemoryPhoto(saved.id, photoUrl)) ?? saved;
        response.savedMemory = stripEmbedding(withPhoto);
        response.suggestPhoto = false;
      } else {
        response.savedMemory = stripEmbedding(saved);
      }
    } else if (parsed.intent === 'SET_REMINDER' && parsed.reminder) {
      const created = await addReminder({
        userId: user.id,
        title: parsed.reminder.title,
        speakText: parsed.reminder.speakText,
        triggerAtIso: parsed.reminder.triggerAtIso,
        repeat: parsed.reminder.repeat,
      });
      pregenerateReminderAudio(
        created.id,
        created.speakText,
        user.preferredLanguage,
      );
      response.createdReminder = created;
    } else if (parsed.intent === 'ASK_MEMORY') {
      const query = parsed.searchQuery || userTranscript;
      const queryEmbedding = await generateEmbedding(query);
      const matched = await searchMemoriesForUser(
        user.id,
        query,
        queryEmbedding,
        8,
      );
      const reply = await answerMemoryQuestionWithGemini({
        question: userTranscript,
        language: user.preferredLanguage,
        userName: user.name,
        memories: matched,
      });
      response.reply = reply;
      response.matchedMemories = matched.map(stripEmbedding);
    } else if (parsed.intent === 'LIST_REMINDERS') {
      const upcoming = (await listReminders(user.id)).filter(
        (r) => r.status === 'scheduled',
      );
      response.upcomingReminders = upcoming;
      if (upcoming.length === 0) {
        response.reply =
          user.preferredLanguage === 'en'
            ? 'You have no upcoming reminders right now.'
            : 'Abhi aapka koi reminder scheduled nahi hai.';
      } else {
        const summary = upcoming
          .slice(0, 3)
          .map((r) => r.title)
          .join(', ');
        response.reply =
          user.preferredLanguage === 'en'
            ? `You have ${upcoming.length} upcoming reminder(s): ${summary}.`
            : `Aapke ${upcoming.length} reminder hain: ${summary}.`;
      }
    }

    await appendConversation({
      userId: user.id,
      role: 'assistant',
      text: response.reply,
      intent: parsed.intent,
      mode,
    });

    return jsonOk(response);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unexpected server error';
    return jsonError(message, 500);
  }
}
