export type SupportedLanguage =
  | 'hinglish'
  | 'hi'
  | 'en'
  | 'gu'
  | 'mr';

export type MemoryCategory =
  | 'item_location'
  | 'thought'
  | 'health'
  | 'person'
  | 'other';

export type ReminderRepeat = 'none' | 'daily' | 'weekly';

export type ReminderStatus = 'scheduled' | 'taken' | 'missed' | 'cancelled';

export type AssistantIntent =
  | 'SAVE_MEMORY'
  | 'SET_REMINDER'
  | 'ASK_MEMORY'
  | 'LIST_REMINDERS'
  | 'CHAT';

export type UserRole = 'user' | 'admin';

export interface ToviUser {
  id: string;
  phone?: string;
  role: UserRole;
  name: string;
  preferredLanguage: SupportedLanguage;
  createdAt: string;
  lastActiveAt: string;
}

export interface AuthTokenPayload {
  sub: string;
  phone?: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export interface MemoryRecord {
  id: string;
  userId: string;
  category: MemoryCategory;
  subject: string;
  summary: string;
  rawText: string;
  keywords: string[];
  /** Relative URL to stored photo (e.g. /api/photos/mem_abc123.jpg) */
  photoUrl?: string;
  /** Stored vector ready to migrate directly to Postgres pgvector */
  embedding?: number[];
  createdAt: string;
  updatedAt: string;
}

export interface ReminderRecord {
  id: string;
  userId: string;
  title: string;
  speakText: string;
  triggerAtIso: string;
  repeat: ReminderRepeat;
  status: ReminderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationMessage {
  id: string;
  userId: string;
  role: 'user' | 'assistant';
  text: string;
  intent?: AssistantIntent;
  mode: 'gemini' | 'demo';
  createdAt: string;
}

export interface ToviDatabase {
  users: ToviUser[];
  memories: MemoryRecord[];
  reminders: ReminderRecord[];
  conversations: ConversationMessage[];
}

export interface AssistantRequest {
  userId?: string;
  userName?: string;
  language?: SupportedLanguage;
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  imageBase64?: string;
  imageMimeType?: string;
  /** If attaching a photo right after Tovi asked for one */
  attachToMemoryId?: string;
  timezoneOffsetMinutes?: number;
}

export interface AssistantResponse {
  intent: AssistantIntent;
  mode: 'gemini' | 'demo';
  transcript: string;
  reply: string;
  /** True when Tovi gently asks the user to attach a photo for easy recall */
  suggestPhoto?: boolean;
  savedMemory?: Omit<MemoryRecord, 'embedding'>;
  createdReminder?: ReminderRecord;
  matchedMemories?: Array<Omit<MemoryRecord, 'embedding'>>;
  upcomingReminders?: ReminderRecord[];
}

export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  hinglish: 'Hinglish',
  hi: 'हिन्दी (Hindi)',
  en: 'English',
  gu: 'ગુજરાતી (Gujarati)',
  mr: 'मराठी (Marathi)',
};

export const LANGUAGE_SPEECH_CODES: Record<SupportedLanguage, string> = {
  hinglish: 'hi-IN',
  hi: 'hi-IN',
  en: 'en-IN',
  gu: 'gu-IN',
  mr: 'mr-IN',
};
