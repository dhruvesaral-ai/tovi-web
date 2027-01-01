import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  AssistantIntent,
  ConversationMessage,
  MemoryCategory,
  MemoryRecord,
  ReminderRecord,
  ReminderRepeat,
  ReminderStatus,
  SupportedLanguage,
  ToviDatabase,
  ToviUser,
  UserRole,
} from './types';

const DATA_DIR = path.join(process.cwd(), 'data');
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');
const DB_FILE = path.join(DATA_DIR, 'tovi-db.json');

const EMPTY_DB: ToviDatabase = {
  users: [],
  memories: [],
  reminders: [],
  conversations: [],
};

function ensureDbFile(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!existsSync(DB_FILE)) {
    writeFileSync(DB_FILE, JSON.stringify(EMPTY_DB, null, 2), 'utf8');
  }
}

export function readDb(): ToviDatabase {
  ensureDbFile();
  try {
    const raw = readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ToviDatabase>;
    return {
      users: Array.isArray(parsed.users)
        ? parsed.users.map((u) => ({
            ...u,
            role: u.role === 'admin' ? 'admin' : 'user',
          }))
        : [],
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      conversations: Array.isArray(parsed.conversations)
        ? parsed.conversations
        : [],
    };
  } catch {
    return { users: [], memories: [], reminders: [], conversations: [] };
  }
}

function writeDb(db: ToviDatabase): void {
  ensureDbFile();
  writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

export function stripEmbedding(
  memory: MemoryRecord,
): Omit<MemoryRecord, 'embedding'> {
  const { embedding: _embedding, ...rest } = memory;
  void _embedding;
  return rest;
}

export function getUserById(id: string): ToviUser | null {
  return readDb().users.find((u) => u.id === id) ?? null;
}

export function findOrCreateUserByPhone(
  phone: string,
  options?: { name?: string; preferredLanguage?: SupportedLanguage; role?: UserRole },
): ToviUser {
  const db = readDb();
  const now = new Date().toISOString();
  const existing = db.users.find((u) => u.phone === phone);

  if (existing) {
    if (options?.name?.trim()) existing.name = options.name.trim();
    if (options?.preferredLanguage) {
      existing.preferredLanguage = options.preferredLanguage;
    }
    if (options?.role) {
      existing.role = options.role;
    }
    existing.lastActiveAt = now;
    writeDb(db);
    return existing;
  }

  const created: ToviUser = {
    id: `usr_${randomUUID().slice(0, 12)}`,
    phone,
    role: options?.role || 'user',
    name: options?.name?.trim() || 'Friend',
    preferredLanguage: options?.preferredLanguage || 'hinglish',
    createdAt: now,
    lastActiveAt: now,
  };
  db.users.push(created);
  writeDb(db);
  return created;
}

export function upsertUser(input: {
  id?: string;
  phone?: string;
  role?: UserRole;
  name?: string;
  preferredLanguage?: SupportedLanguage;
}): ToviUser {
  const db = readDb();
  const now = new Date().toISOString();
  const userId = input.id?.trim() || 'default-user';
  const existing = db.users.find((u) => u.id === userId);

  if (existing) {
    if (input.name?.trim()) existing.name = input.name.trim();
    if (input.phone?.trim()) existing.phone = input.phone.trim();
    if (input.role) existing.role = input.role;
    if (input.preferredLanguage) {
      existing.preferredLanguage = input.preferredLanguage;
    }
    existing.lastActiveAt = now;
    writeDb(db);
    return existing;
  }

  const created: ToviUser = {
    id: userId,
    phone: input.phone?.trim(),
    role: input.role || 'user',
    name: input.name?.trim() || 'Friend',
    preferredLanguage: input.preferredLanguage || 'hinglish',
    createdAt: now,
    lastActiveAt: now,
  };
  db.users.push(created);
  writeDb(db);
  return created;
}

export function listUsers(): ToviUser[] {
  return readDb().users.sort((a, b) =>
    b.lastActiveAt.localeCompare(a.lastActiveAt),
  );
}

export function savePhotoFile(
  memoryId: string,
  base64Data: string,
  mimeType = 'image/jpeg',
): string {
  if (!existsSync(PHOTOS_DIR)) {
    mkdirSync(PHOTOS_DIR, { recursive: true });
  }
  const cleanBase64 = base64Data.includes(',')
    ? base64Data.split(',').pop() || ''
    : base64Data;
  const ext =
    mimeType.includes('png')
      ? 'png'
      : mimeType.includes('webp')
        ? 'webp'
        : 'jpg';
  const safeId = memoryId.replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `${safeId}.${ext}`;
  const fullPath = path.join(PHOTOS_DIR, filename);
  writeFileSync(fullPath, Buffer.from(cleanBase64, 'base64'));
  return `/api/photos/${filename}`;
}

export function getPhotoFilePath(filename: string): string | null {
  const safeName = path.basename(filename);
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(safeName)) {
    return null;
  }
  const fullPath = path.join(PHOTOS_DIR, safeName);
  if (!existsSync(fullPath)) return null;
  return fullPath;
}

export function attachMemoryPhoto(
  id: string,
  photoUrl: string,
): MemoryRecord | null {
  const db = readDb();
  const existing = db.memories.find((m) => m.id === id);
  if (!existing) return null;
  existing.photoUrl = photoUrl;
  existing.updatedAt = new Date().toISOString();
  writeDb(db);
  return existing;
}

export function addMemory(input: {
  userId: string;
  category: MemoryCategory;
  subject: string;
  summary: string;
  rawText: string;
  keywords: string[];
  photoUrl?: string;
  embedding?: number[];
}): MemoryRecord {
  const db = readDb();
  const now = new Date().toISOString();
  const record: MemoryRecord = {
    id: `mem_${randomUUID().slice(0, 12)}`,
    userId: input.userId,
    category: input.category,
    subject: input.subject.trim() || 'Note',
    summary: input.summary.trim() || input.rawText.trim(),
    rawText: input.rawText.trim(),
    keywords: Array.from(
      new Set(
        input.keywords
          .map((k) => k.trim().toLowerCase())
          .filter(Boolean),
      ),
    ),
    photoUrl: input.photoUrl,
    embedding: input.embedding,
    createdAt: now,
    updatedAt: now,
  };
  db.memories.unshift(record);
  writeDb(db);
  return record;
}

export function getMemoryById(id: string): MemoryRecord | null {
  return readDb().memories.find((m) => m.id === id) ?? null;
}

export function getMemoryByPhotoFilename(filename: string): MemoryRecord | null {
  const safeName = path.basename(filename);
  const targetUrl = `/api/photos/${safeName}`;
  return readDb().memories.find((m) => m.photoUrl === targetUrl) ?? null;
}

export function listMemories(userId?: string): MemoryRecord[] {
  const all = readDb().memories;
  const filtered = userId ? all.filter((m) => m.userId === userId) : all;
  return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function deleteMemory(id: string): boolean {
  const db = readDb();
  const existing = db.memories.find((m) => m.id === id);
  if (!existing) return false;
  db.memories = db.memories.filter((m) => m.id !== id);
  if (existing.photoUrl) {
    const filename = existing.photoUrl.split('/').pop();
    if (filename) {
      const fullPath = getPhotoFilePath(filename);
      if (fullPath) {
        try {
          unlinkSync(fullPath);
        } catch {
          // Ignore missing file on disk
        }
      }
    }
  }
  writeDb(db);
  return true;
}

export function addReminder(input: {
  userId: string;
  title: string;
  speakText: string;
  triggerAtIso: string;
  repeat: ReminderRepeat;
}): ReminderRecord {
  const db = readDb();
  const now = new Date().toISOString();
  const record: ReminderRecord = {
    id: `rem_${randomUUID().slice(0, 12)}`,
    userId: input.userId,
    title: input.title.trim() || 'Reminder',
    speakText: input.speakText.trim() || input.title.trim() || 'Reminder',
    triggerAtIso: input.triggerAtIso,
    repeat: input.repeat || 'none',
    status: 'scheduled',
    createdAt: now,
    updatedAt: now,
  };
  db.reminders.unshift(record);
  writeDb(db);
  return record;
}

export function getReminderById(id: string): ReminderRecord | null {
  return readDb().reminders.find((r) => r.id === id) ?? null;
}

export function listReminders(userId?: string): ReminderRecord[] {
  const all = readDb().reminders;
  const filtered = userId ? all.filter((r) => r.userId === userId) : all;
  return filtered.sort((a, b) => a.triggerAtIso.localeCompare(b.triggerAtIso));
}

export function updateReminderStatus(
  id: string,
  status: ReminderStatus,
): ReminderRecord | null {
  const db = readDb();
  const existing = db.reminders.find((r) => r.id === id);
  if (!existing) return null;
  existing.status = status;
  existing.updatedAt = new Date().toISOString();
  writeDb(db);
  return existing;
}

export function deleteReminder(id: string): boolean {
  const db = readDb();
  const before = db.reminders.length;
  db.reminders = db.reminders.filter((r) => r.id !== id);
  if (db.reminders.length === before) return false;
  writeDb(db);
  return true;
}

export function appendConversation(input: {
  userId: string;
  role: 'user' | 'assistant';
  text: string;
  intent?: AssistantIntent;
  mode: 'gemini' | 'demo';
}): ConversationMessage {
  const db = readDb();
  const msg: ConversationMessage = {
    id: `msg_${randomUUID().slice(0, 12)}`,
    userId: input.userId,
    role: input.role,
    text: input.text,
    intent: input.intent,
    mode: input.mode,
    createdAt: new Date().toISOString(),
  };
  db.conversations.unshift(msg);
  if (db.conversations.length > 500) {
    db.conversations = db.conversations.slice(0, 500);
  }
  writeDb(db);
  return msg;
}

export function listConversations(
  userId?: string,
  limit = 100,
): ConversationMessage[] {
  const all = readDb().conversations;
  const filtered = userId ? all.filter((c) => c.userId === userId) : all;
  return filtered
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

export function searchMemoriesHybrid(
  memories: MemoryRecord[],
  query: string,
  queryEmbedding?: number[],
  limit = 8,
): MemoryRecord[] {
  const qTokens = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const scored = memories.map((memory, index) => {
    const haystack = [
      memory.subject,
      memory.summary,
      memory.rawText,
      memory.keywords.join(' '),
      memory.category,
    ]
      .join(' ')
      .toLowerCase();

    let keywordHits = 0;
    for (const token of qTokens) {
      if (haystack.includes(token)) {
        keywordHits += 1;
      }
    }
    const keywordScore = qTokens.length > 0 ? keywordHits / qTokens.length : 0;
    const vectorScore = cosineSimilarity(memory.embedding, queryEmbedding);
    // Small recency boost so latest location ("keys moved to drawer") wins ties.
    const recencyBoost = Math.max(0, 0.08 - index * 0.005);
    const total = vectorScore * 0.65 + keywordScore * 0.35 + recencyBoost;

    return { memory, total, hasMatch: keywordHits > 0 || vectorScore > 0.35 };
  });

  const matched = scored
    .filter((s) => s.hasMatch)
    .sort((a, b) => b.total - a.total)
    .slice(0, limit)
    .map((s) => s.memory);

  if (matched.length > 0) return matched;
  // Fallback: return most recent memories so Gemini can still reason over them.
  return memories.slice(0, limit);
}
