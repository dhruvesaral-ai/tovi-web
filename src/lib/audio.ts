import fs from 'node:fs';
import path from 'node:path';
import { getGeminiConfig } from './gemini';
import { LANGUAGE_LABELS, type SupportedLanguage } from './types';

const AUDIO_DIR = path.join(process.cwd(), 'data', 'reminder-audio');

// Deduplicate concurrent synthesis requests for the same reminder ID
const inflightByReminder = new Map<string, Promise<Buffer | null>>();

function sanitizeReminderId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export function getReminderAudioPath(reminderId: string): string {
  const safe = sanitizeReminderId(reminderId);
  return path.join(AUDIO_DIR, `${safe}.wav`);
}

export function readReminderAudioFile(reminderId: string): Buffer | null {
  try {
    const filePath = getReminderAudioPath(reminderId);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    return buf.length > 44 ? buf : null;
  } catch {
    return null;
  }
}

export function saveReminderAudioFile(reminderId: string, wav: Buffer): string {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  const filePath = getReminderAudioPath(reminderId);
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, wav);
  fs.renameSync(tmpPath, filePath);
  return filePath;
}

export function deleteReminderAudioFile(reminderId: string): void {
  try {
    const filePath = getReminderAudioPath(reminderId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Wraps raw 16-bit signed LE mono PCM into a standard 44-byte RIFF WAVE file.
 */
function wrapPcmAsWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function readWsPayloadText(data: unknown): Promise<string | null> {
  if (typeof data === 'string') return data;
  if (data && typeof (data as Blob).text === 'function') {
    return await (data as Blob).text();
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString('utf8');
  }
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
      'utf8',
    );
  }
  return null;
}

/**
 * Synthesizes a short spoken reminder clip via gemini-4-live (Fola voice,
 * unlimited RPM/RPD on the free tier) into a 24 kHz mono WAV buffer.
 *
 * Swap this function later if you move to Sarvam AI (Bulbul) or
 * Google Cloud TTS (Chirp 3 / Neural2) — the mobile app needs no change.
 */
export async function synthesizeSpeechWav(
  text: string,
  language: SupportedLanguage = 'hinglish',
): Promise<Buffer | null> {
  const clean = text.trim();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!clean || !apiKey) return null;

  const { liveModel, liveVoice } = getGeminiConfig();
  const modelResource = liveModel.startsWith('models/')
    ? liveModel
    : `models/${liveModel}`;
  const languageLabel = LANGUAGE_LABELS[language] || 'Hinglish';
  const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
    apiKey,
  )}`;

  return await new Promise<Buffer | null>((resolve) => {
    const chunks: Buffer[] = [];
    let settled = false;
    let ws: WebSocket | null = null;

    const finish = (result: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        // Ignore close errors
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      if (chunks.length > 0) {
        finish(wrapPcmAsWav(Buffer.concat(chunks), 24000, 1));
      } else {
        finish(null);
      }
    }, 15_000);

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      finish(null);
      return;
    }

    ws.onopen = () => {
      ws?.send(
        JSON.stringify({
          setup: {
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
              thinkingConfig: {
                thinkingLevel: 'MINIMAL',
              },
            },
            systemInstruction: {
              parts: [
                {
                  text: `You are Tovi's lively, playfully sassy reminder voice speaking in ${languageLabel}. Read ONLY the exact reminder sentence given by the user, verbatim, clearly and with cheeky warmth. Do not add any greeting, explanation, or extra words.`,
                },
              ],
            },
          },
        }),
      );
    };

    ws.onmessage = async (event) => {
      try {
        const raw = await readWsPayloadText(event.data);
        if (!raw) return;
        const msg = JSON.parse(raw) as {
          setupComplete?: Record<string, unknown>;
          serverContent?: {
            modelTurn?: {
              parts?: Array<{ inlineData?: { data?: string } }>;
            };
            turnComplete?: boolean;
          };
          error?: unknown;
        };

        if (msg.setupComplete) {
          ws?.send(
            JSON.stringify({
              realtimeInput: { text: clean },
            }),
          );
          return;
        }

        if (msg.serverContent?.modelTurn?.parts) {
          for (const part of msg.serverContent.modelTurn.parts) {
            if (part.inlineData?.data) {
              const pcm = Buffer.from(part.inlineData.data, 'base64');
              // Skip tiny all-zero leading PCM frames
              if (pcm.length <= 4 && pcm.every((b) => b === 0)) continue;
              chunks.push(pcm);
            }
          }
        }

        if (msg.serverContent?.turnComplete) {
          if (chunks.length > 0) {
            finish(wrapPcmAsWav(Buffer.concat(chunks), 24000, 1));
          } else {
            finish(null);
          }
        } else if (msg.error) {
          finish(null);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => finish(null);
    ws.onclose = () => {
      if (!settled) {
        finish(
          chunks.length > 0
            ? wrapPcmAsWav(Buffer.concat(chunks), 24000, 1)
            : null,
        );
      }
    };
  });
}

/**
 * Returns the cached WAV for a reminder, synthesizing and saving it once if missing.
 * Concurrent calls for the same reminder share a single synthesis request.
 */
export async function ensureReminderAudio(
  reminderId: string,
  speakText: string,
  language: SupportedLanguage = 'hinglish',
): Promise<Buffer | null> {
  const existing = readReminderAudioFile(reminderId);
  if (existing) return existing;

  const inflight = inflightByReminder.get(reminderId);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const wav = await synthesizeSpeechWav(speakText, language);
      if (wav) {
        saveReminderAudioFile(reminderId, wav);
      }
      return wav;
    } finally {
      inflightByReminder.delete(reminderId);
    }
  })();

  inflightByReminder.set(reminderId, task);
  return task;
}

/**
 * Fire-and-forget pre-generation right when a reminder is created so the phone
 * downloads a ready-made WAV immediately without slowing down live voice replies.
 */
export function pregenerateReminderAudio(
  reminderId: string,
  speakText: string,
  language: SupportedLanguage = 'hinglish',
): void {
  void ensureReminderAudio(reminderId, speakText, language).catch(() => {
    // Lazy generation on GET /api/reminders/[id]/audio will retry if needed
  });
}
