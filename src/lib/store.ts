import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type {
  Conversation as PrismaConversation,
  Memory as PrismaMemory,
  Reminder as PrismaReminder,
  User as PrismaUser,
} from '@prisma/client';
import { getPrisma, isPostgresEnabled, toPgVectorLiteral } from './db';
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

// -------------------- JSON fallback helpers (local dev without Postgres) --------------------

function ensureDbFile(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!existsSync(DB_FILE)) {
    writeFileSync(DB_FILE, JSON.stringify(EMPTY_DB, null, 2), 'utf8');
  }
}

function readJsonDb(): ToviDatabase {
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

function writeJsonDb(db: ToviDatabase): void {
  ensureDbFile();
  writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

// -------------------- Row mappers (Prisma) --------------------

interface RawMemoryRow {
  id: string;
  user_id: string;
  category: string;
  subject: string;
  summary: string;
  raw_text: string;
  keywords: string[] | null;
  photo_url: string | null;
  vector_score: number | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function mapUser(u: PrismaUser): ToviUser {
  return {
    id: u.id,
    phone: u.phone ?? undefined,
    role: u.role === 'admin' ? 'admin' : 'user',
    name: u.name,
    preferredLanguage: u.preferredLanguage as SupportedLanguage,
    createdAt: u.createdAt.toISOString(),
    lastActiveAt: u.lastActiveAt.toISOString(),
  };
}

function mapMemory(m: PrismaMemory): MemoryRecord {
  return {
    id: m.id,
    userId: m.userId,
    category: m.category as MemoryCategory,
    subject: m.subject,
    summary: m.summary,
    rawText: m.rawText,
    keywords: Array.isArray(m.keywords) ? m.keywords : [],
    photoUrl: m.photoUrl ?? undefined,
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

function mapRawMemory(r: RawMemoryRow): MemoryRecord {
  return {
    id: r.id,
    userId: r.user_id,
    category: r.category as MemoryCategory,
    subject: r.subject,
    summary: r.summary,
    rawText: r.raw_text,
    keywords: Array.isArray(r.keywords) ? r.keywords : [],
    photoUrl: r.photo_url ?? undefined,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

function mapReminder(r: PrismaReminder): ReminderRecord {
  return {
    id: r.id,
    userId: r.userId,
    title: r.title,
    speakText: r.speakText,
    triggerAtIso: r.triggerAtIso.toISOString(),
    repeat: r.repeat as ReminderRepeat,
    status: r.status as ReminderStatus,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function mapConversation(c: PrismaConversation): ConversationMessage {
  return {
    id: c.id,
    userId: c.userId,
    role: c.role === 'assistant' ? 'assistant' : 'user',
    text: c.text,
    intent: (c.intent as AssistantIntent | null) ?? undefined,
    mode: c.mode === 'gemini' ? 'gemini' : 'demo',
    createdAt: c.createdAt.toISOString(),
  };
}

// -------------------- Shared utilities --------------------

export function getStorageBackend(): 'postgres' | 'json' {
  return isPostgresEnabled() ? 'postgres' : 'json';
}

export function stripEmbedding(
  memory: MemoryRecord,
): Omit<MemoryRecord, 'embedding'> {
  const { embedding: _embedding, ...rest } = memory;
  void _embedding;
  return rest;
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
  const ext = mimeType.includes('png')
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

function removePhotoFileByUrl(photoUrl?: string): void {
  if (!photoUrl) return;
  const filename = photoUrl.split('/').pop();
  if (!filename) return;
  const fullPath = getPhotoFilePath(filename);
  if (fullPath) {
    try {
      unlinkSync(fullPath);
    } catch {
      // Ignore missing file on disk
    }
  }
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

// -------------------- Users --------------------

export async function getUserById(id: string): Promise<ToviUser | null> {
  if (isPostgresEnabled()) {
    const user = await getPrisma().user.findUnique({ where: { id } });
    return user ? mapUser(user) : null;
  }
  return readJsonDb().users.find((u) => u.id === id) ?? null;
}

export async function findOrCreateUserByPhone(
  phone: string,
  options?: {
    name?: string;
    preferredLanguage?: SupportedLanguage;
    role?: UserRole;
  },
): Promise<ToviUser> {
  if (isPostgresEnabled()) {
    const prisma = getPrisma();
    const existing = await prisma.user.findUnique({ where: { phone } });
    if (existing) {
      const updated = await prisma.user.update({
        where: { id: existing.id },
        data: {
          name: options?.name?.trim() || existing.name,
          preferredLanguage:
            options?.preferredLanguage || existing.preferredLanguage,
          role: options?.role || existing.role,
          lastActiveAt: new Date(),
        },
      });
      return mapUser(updated);
    }

    const created = await prisma.user.create({
      data: {
        id: `usr_${randomUUID().slice(0, 12)}`,
        phone,
        role: options?.role || 'user',
        name: options?.name?.trim() || 'Friend',
        preferredLanguage: options?.preferredLanguage || 'hinglish',
      },
    });
    return mapUser(created);
  }

  const db = readJsonDb();
  const now = new Date().toISOString();
  const existing = db.users.find((u) => u.phone === phone);
  if (existing) {
    if (options?.name?.trim()) existing.name = options.name.trim();
    if (options?.preferredLanguage) {
      existing.preferredLanguage = options.preferredLanguage;
    }
    if (options?.role) existing.role = options.role;
    existing.lastActiveAt = now;
    writeJsonDb(db);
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
  writeJsonDb(db);
  return created;
}

export async function upsertUser(input: {
  id?: string;
  phone?: string;
  role?: UserRole;
  name?: string;
  preferredLanguage?: SupportedLanguage;
}): Promise<ToviUser> {
  const userId = input.id?.trim() || 'default-user';

  if (isPostgresEnabled()) {
    const user = await getPrisma().user.upsert({
      where: { id: userId },
      create: {
        id: userId,
        phone: input.phone?.trim() || null,
        role: input.role || 'user',
        name: input.name?.trim() || 'Friend',
        preferredLanguage: input.preferredLanguage || 'hinglish',
      },
      update: {
        ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
        ...(input.role ? { role: input.role } : {}),
        ...(input.name?.trim() ? { name: input.name.trim() } : {}),
        ...(input.preferredLanguage
          ? { preferredLanguage: input.preferredLanguage }
          : {}),
        lastActiveAt: new Date(),
      },
    });
    return mapUser(user);
  }

  const db = readJsonDb();
  const now = new Date().toISOString();
  const existing = db.users.find((u) => u.id === userId);
  if (existing) {
    if (input.name?.trim()) existing.name = input.name.trim();
    if (input.phone?.trim()) existing.phone = input.phone.trim();
    if (input.role) existing.role = input.role;
    if (input.preferredLanguage) {
      existing.preferredLanguage = input.preferredLanguage;
    }
    existing.lastActiveAt = now;
    writeJsonDb(db);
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
  writeJsonDb(db);
  return created;
}

export async function listUsers(): Promise<ToviUser[]> {
  if (isPostgresEnabled()) {
    const users = await getPrisma().user.findMany({
      orderBy: { lastActiveAt: 'desc' },
    });
    return users.map(mapUser);
  }
  return readJsonDb().users.sort((a, b) =>
    b.lastActiveAt.localeCompare(a.lastActiveAt),
  );
}

// -------------------- Memories (Prisma + pgvector raw SQL) --------------------

export async function addMemory(input: {
  userId: string;
  category: MemoryCategory;
  subject: string;
  summary: string;
  rawText: string;
  keywords: string[];
  photoUrl?: string;
  embedding?: number[];
}): Promise<MemoryRecord> {
  const id = `mem_${randomUUID().slice(0, 12)}`;
  const subject = input.subject.trim() || 'Note';
  const summary = input.summary.trim() || input.rawText.trim();
  const rawText = input.rawText.trim();
  const keywords = Array.from(
    new Set(input.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean)),
  );

  if (isPostgresEnabled()) {
    const prisma = getPrisma();
    const created = await prisma.memory.create({
      data: {
        id,
        userId: input.userId,
        category: input.category,
        subject,
        summary,
        rawText,
        keywords,
        photoUrl: input.photoUrl || null,
      },
    });

    const vecLiteral = toPgVectorLiteral(input.embedding);
    if (vecLiteral) {
      await prisma.$executeRaw`
        UPDATE "memories"
        SET "embedding" = ${vecLiteral}::vector
        WHERE "id" = ${id}
      `;
    }
    return mapMemory(created);
  }

  const db = readJsonDb();
  const now = new Date().toISOString();
  const record: MemoryRecord = {
    id,
    userId: input.userId,
    category: input.category,
    subject,
    summary,
    rawText,
    keywords,
    photoUrl: input.photoUrl,
    embedding: input.embedding,
    createdAt: now,
    updatedAt: now,
  };
  db.memories.unshift(record);
  writeJsonDb(db);
  return record;
}

export async function attachMemoryPhoto(
  id: string,
  photoUrl: string,
): Promise<MemoryRecord | null> {
  if (isPostgresEnabled()) {
    try {
      const updated = await getPrisma().memory.update({
        where: { id },
        data: { photoUrl },
      });
      return mapMemory(updated);
    } catch {
      return null;
    }
  }

  const db = readJsonDb();
  const existing = db.memories.find((m) => m.id === id);
  if (!existing) return null;
  existing.photoUrl = photoUrl;
  existing.updatedAt = new Date().toISOString();
  writeJsonDb(db);
  return existing;
}

export async function getMemoryById(id: string): Promise<MemoryRecord | null> {
  if (isPostgresEnabled()) {
    const memory = await getPrisma().memory.findUnique({ where: { id } });
    return memory ? mapMemory(memory) : null;
  }
  return readJsonDb().memories.find((m) => m.id === id) ?? null;
}

export async function getMemoryByPhotoFilename(
  filename: string,
): Promise<MemoryRecord | null> {
  const safeName = path.basename(filename);
  const targetUrl = `/api/photos/${safeName}`;
  if (isPostgresEnabled()) {
    const memory = await getPrisma().memory.findFirst({
      where: { photoUrl: targetUrl },
    });
    return memory ? mapMemory(memory) : null;
  }
  return readJsonDb().memories.find((m) => m.photoUrl === targetUrl) ?? null;
}

export async function listMemories(userId?: string): Promise<MemoryRecord[]> {
  if (isPostgresEnabled()) {
    const memories = await getPrisma().memory.findMany({
      where: userId ? { userId } : undefined,
      orderBy: { updatedAt: 'desc' },
    });
    return memories.map(mapMemory);
  }
  const all = readJsonDb().memories;
  const filtered = userId ? all.filter((m) => m.userId === userId) : all;
  return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteMemory(id: string): Promise<boolean> {
  if (isPostgresEnabled()) {
    try {
      const deleted = await getPrisma().memory.delete({ where: { id } });
      removePhotoFileByUrl(deleted.photoUrl ?? undefined);
      return true;
    } catch {
      return false;
    }
  }

  const db = readJsonDb();
  const existing = db.memories.find((m) => m.id === id);
  if (!existing) return false;
  db.memories = db.memories.filter((m) => m.id !== id);
  removePhotoFileByUrl(existing.photoUrl);
  writeJsonDb(db);
  return true;
}

const SEARCH_STOP_WORDS = new Set([
  // English
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her',
  'was', 'one', 'our', 'out', 'has', 'have', 'been', 'were', 'they', 'their',
  'what', 'when', 'where', 'which', 'who', 'will', 'with', 'would', 'about',
  'did', 'put', 'kept', 'keep', 'tell', 'find', 'show', 'remember', 'saved',
  'save', 'said', 'please', 'this', 'that', 'from', 'into', 'your', 'mine',
  // Hinglish
  'kaha', 'kahan', 'kidhar', 'hai', 'hain', 'tha', 'thi', 'the', 'mera',
  'meri', 'mere', 'maine', 'mene', 'apna', 'apni', 'apne', 'kya', 'kab',
  'kaun', 'kaise', 'kuch', 'koi', 'rakha', 'rakhi', 'rakhe', 'diya', 'diye',
  'batao', 'bata', 'bataiye', 'yaad', 'haan', 'nahi', 'nahin', 'pe', 'par',
  'mein', 'me', 'se', 'ko', 'ka', 'ki', 'ke', 'tha', 'aur', 'bhi', 'woh',
  'yeh', 'abhi', 'phir', 'fir', 'wala', 'wali', 'wale', 'hoga', 'hogi',
  // Hindi (Devanagari)
  'कहाँ', 'कहा', 'किधर', 'है', 'हैं', 'था', 'थी', 'थे', 'मेरा', 'मेरी', 'मेरे',
  'मैंने', 'अपना', 'अपनी', 'अपने', 'क्या', 'कब', 'कौन', 'कैसे', 'कुछ', 'कोई',
  'रखा', 'रखी', 'रखे', 'दिया', 'दिए', 'बताओ', 'बता', 'बताइए', 'याद', 'हाँ',
  'नहीं', 'पर', 'में', 'से', 'को', 'का', 'की', 'के', 'और', 'भी', 'वह', 'यह',
]);

function extractSearchTokens(query: string): string[] {
  const cleaned = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const meaningful = cleaned.filter((t) => !SEARCH_STOP_WORDS.has(t));
  return meaningful.length > 0 ? meaningful : cleaned;
}

/**
 * Hybrid search using pgvector cosine distance (<=>) via Prisma $queryRaw,
 * combined with multilingual keyword overlap and a recency boost.
 */
export async function searchMemoriesForUser(
  userId: string,
  query: string,
  queryEmbedding?: number[],
  limit = 8,
): Promise<MemoryRecord[]> {
  const qTokens = extractSearchTokens(query);

  if (isPostgresEnabled()) {
    const prisma = getPrisma();
    const vecLiteral = toPgVectorLiteral(queryEmbedding);
    const rows = vecLiteral
      ? await prisma.$queryRaw<RawMemoryRow[]>`
          SELECT id, user_id, category, subject, summary, raw_text, keywords, photo_url, created_at, updated_at,
                 CASE
                   WHEN embedding IS NOT NULL AND vector_dims(embedding) = vector_dims(${vecLiteral}::vector)
                   THEN 1 - (embedding <=> ${vecLiteral}::vector)
                   ELSE 0
                 END AS vector_score
          FROM "memories"
          WHERE user_id = ${userId}
          ORDER BY vector_score DESC, updated_at DESC
          LIMIT 200
        `
      : await prisma.$queryRaw<RawMemoryRow[]>`
          SELECT id, user_id, category, subject, summary, raw_text, keywords, photo_url, created_at, updated_at,
                 0 AS vector_score
          FROM "memories"
          WHERE user_id = ${userId}
          ORDER BY updated_at DESC
          LIMIT 200
        `;

    const scored = rows.map((row) => {
      const memory = mapRawMemory(row);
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
        if (haystack.includes(token)) keywordHits += 1;
      }
      const keywordScore = qTokens.length > 0 ? keywordHits / qTokens.length : 0;
      const vectorScore = Number(row.vector_score ?? 0);
      const ageDays = Math.max(
        0,
        (Date.now() - new Date(memory.updatedAt).getTime()) /
          (1000 * 60 * 60 * 24),
      );
      // Gentle tie-breaker favoring newer memories when scores are close
      const recencyBoost = Math.max(0, 0.05 - ageDays * 0.002);
      const total = vectorScore * 0.65 + keywordScore * 0.35 + recencyBoost;

      // Require a genuine keyword match OR strong semantic similarity
      const hasMatch = keywordHits > 0 || vectorScore >= 0.58;

      return { memory, total, hasMatch };
    });

    return scored
      .filter((s) => s.hasMatch)
      .sort((a, b) => b.total - a.total)
      .slice(0, limit)
      .map((s) => s.memory);
  }

  // JSON fallback
  const memories = await listMemories(userId);
  const scored = memories.map((memory) => {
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
      if (haystack.includes(token)) keywordHits += 1;
    }
    const keywordScore = qTokens.length > 0 ? keywordHits / qTokens.length : 0;
    const vectorScore = cosineSimilarity(memory.embedding, queryEmbedding);
    const ageDays = Math.max(
      0,
      (Date.now() - new Date(memory.updatedAt).getTime()) /
        (1000 * 60 * 60 * 24),
    );
    const recencyBoost = Math.max(0, 0.05 - ageDays * 0.002);
    const total = vectorScore * 0.65 + keywordScore * 0.35 + recencyBoost;
    const hasMatch = keywordHits > 0 || vectorScore >= 0.58;
    return { memory, total, hasMatch };
  });

  return scored
    .filter((s) => s.hasMatch)
    .sort((a, b) => b.total - a.total)
    .slice(0, limit)
    .map((s) => s.memory);
}

// -------------------- Reminders --------------------

export async function addReminder(input: {
  userId: string;
  title: string;
  speakText: string;
  triggerAtIso: string;
  repeat: ReminderRepeat;
}): Promise<ReminderRecord> {
  const id = `rem_${randomUUID().slice(0, 12)}`;
  const title = input.title.trim() || 'Reminder';
  const speakText = input.speakText.trim() || title;
  const repeat = input.repeat || 'none';

  if (isPostgresEnabled()) {
    const created = await getPrisma().reminder.create({
      data: {
        id,
        userId: input.userId,
        title,
        speakText,
        triggerAtIso: new Date(input.triggerAtIso),
        repeat,
        status: 'scheduled',
      },
    });
    return mapReminder(created);
  }

  const db = readJsonDb();
  const now = new Date().toISOString();
  const record: ReminderRecord = {
    id,
    userId: input.userId,
    title,
    speakText,
    triggerAtIso: input.triggerAtIso,
    repeat,
    status: 'scheduled',
    createdAt: now,
    updatedAt: now,
  };
  db.reminders.unshift(record);
  writeJsonDb(db);
  return record;
}

export async function getReminderById(
  id: string,
): Promise<ReminderRecord | null> {
  if (isPostgresEnabled()) {
    const reminder = await getPrisma().reminder.findUnique({ where: { id } });
    return reminder ? mapReminder(reminder) : null;
  }
  return readJsonDb().reminders.find((r) => r.id === id) ?? null;
}

export async function listReminders(userId?: string): Promise<ReminderRecord[]> {
  if (isPostgresEnabled()) {
    const reminders = await getPrisma().reminder.findMany({
      where: userId ? { userId } : undefined,
      orderBy: { triggerAtIso: 'asc' },
    });
    return reminders.map(mapReminder);
  }
  const all = readJsonDb().reminders;
  const filtered = userId ? all.filter((r) => r.userId === userId) : all;
  return filtered.sort((a, b) => a.triggerAtIso.localeCompare(b.triggerAtIso));
}

export async function updateReminderStatus(
  id: string,
  status: ReminderStatus,
): Promise<ReminderRecord | null> {
  if (isPostgresEnabled()) {
    try {
      const updated = await getPrisma().reminder.update({
        where: { id },
        data: { status },
      });
      return mapReminder(updated);
    } catch {
      return null;
    }
  }

  const db = readJsonDb();
  const existing = db.reminders.find((r) => r.id === id);
  if (!existing) return null;
  existing.status = status;
  existing.updatedAt = new Date().toISOString();
  writeJsonDb(db);
  return existing;
}

export async function deleteReminder(id: string): Promise<boolean> {
  if (isPostgresEnabled()) {
    try {
      await getPrisma().reminder.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }

  const db = readJsonDb();
  const before = db.reminders.length;
  db.reminders = db.reminders.filter((r) => r.id !== id);
  if (db.reminders.length === before) return false;
  writeJsonDb(db);
  return true;
}

// -------------------- Conversations --------------------

export async function appendConversation(input: {
  userId: string;
  role: 'user' | 'assistant';
  text: string;
  intent?: AssistantIntent;
  mode: 'gemini' | 'demo';
}): Promise<ConversationMessage> {
  const id = `msg_${randomUUID().slice(0, 12)}`;

  if (isPostgresEnabled()) {
    const created = await getPrisma().conversation.create({
      data: {
        id,
        userId: input.userId,
        role: input.role,
        text: input.text,
        intent: input.intent || null,
        mode: input.mode,
      },
    });
    return mapConversation(created);
  }

  const db = readJsonDb();
  const msg: ConversationMessage = {
    id,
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
  writeJsonDb(db);
  return msg;
}

export async function listConversations(
  userId?: string,
  limit = 120,
): Promise<ConversationMessage[]> {
  if (isPostgresEnabled()) {
    const rows = await getPrisma().conversation.findMany({
      where: userId ? { userId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(mapConversation);
  }
  const all = readJsonDb().conversations;
  const filtered = userId ? all.filter((c) => c.userId === userId) : all;
  return filtered
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

// -------------------- Admin overview helper --------------------

export async function getAdminOverviewData() {
  if (isPostgresEnabled()) {
    const prisma = getPrisma();
    const [users, memories, reminders, conversations, embRows] =
      await Promise.all([
        prisma.user.findMany({ orderBy: { lastActiveAt: 'desc' } }),
        prisma.memory.findMany({ orderBy: { updatedAt: 'desc' } }),
        prisma.reminder.findMany({ orderBy: { triggerAtIso: 'asc' } }),
        prisma.conversation.findMany({
          orderBy: { createdAt: 'desc' },
          take: 120,
        }),
        prisma.$queryRaw<Array<{ count: bigint }>>`
          SELECT COUNT(*)::bigint AS count FROM "memories" WHERE "embedding" IS NOT NULL
        `,
      ]);

    const mappedReminders = reminders.map(mapReminder);
    return {
      storage: 'postgres' as const,
      stats: {
        users: users.length,
        memories: memories.length,
        memoriesWithEmbeddings: Number(embRows[0]?.count ?? 0),
        remindersScheduled: mappedReminders.filter(
          (r) => r.status === 'scheduled',
        ).length,
        remindersTaken: mappedReminders.filter((r) => r.status === 'taken')
          .length,
        conversations: conversations.length,
      },
      users: users.map(mapUser),
      memories: memories.map(mapMemory),
      reminders: mappedReminders,
      conversations: conversations.map(mapConversation),
    };
  }

  const db = readJsonDb();
  const memoriesWithEmbeddings = db.memories.filter(
    (m) => Array.isArray(m.embedding) && m.embedding.length > 0,
  ).length;
  return {
    storage: 'json' as const,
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
  };
}
