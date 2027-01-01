import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { NextResponse } from 'next/server';
import { jsonError } from './http';
import type { AuthTokenPayload, UserRole } from './types';

export const SESSION_COOKIE_NAME = 'tovi_session';
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const DATA_DIR = path.join(process.cwd(), 'data');
const SECRET_FILE = path.join(DATA_DIR, '.auth-secret');

let cachedSecret: string | null = null;

function getAuthSecret(): string {
  const envSecret = process.env.AUTH_SECRET?.trim();
  if (envSecret) return envSecret;
  if (cachedSecret) return cachedSecret;

  try {
    if (!existsSync(DATA_DIR)) {
      mkdirSync(DATA_DIR, { recursive: true });
    }
    if (existsSync(SECRET_FILE)) {
      const existing = readFileSync(SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) {
        cachedSecret = existing;
        return existing;
      }
    }
    const generated = randomBytes(32).toString('hex');
    writeFileSync(SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    cachedSecret = generated;
    return generated;
  } catch {
    cachedSecret = randomBytes(32).toString('hex');
    return cachedSecret;
  }
}

export function getAuthConfig() {
  const msg91Enabled = process.env.MSG91_ENABLED?.trim().toLowerCase() === 'true';
  return {
    msg91Enabled,
    otpLength: 4,
    msg91Configured: Boolean(
      process.env.MSG91_AUTH_KEY?.trim() && process.env.MSG91_TEMPLATE_ID?.trim(),
    ),
    adminPasswordConfigured: Boolean(process.env.ADMIN_PASSWORD?.trim()),
  };
}

/**
 * Normalizes Indian 10-digit numbers (or E.164) to "+<country><number>".
 * Returns null if the input doesn't look like a valid phone number.
 */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^91[6-9]\d{9}$/.test(digits)) {
    return `+${digits}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function isValidOtp(raw: string): boolean {
  return /^\d{4}$/.test(raw.trim());
}

export function isAdminPhone(normalizedPhone: string): boolean {
  const list = process.env.ADMIN_PHONES?.trim();
  if (!list) return false;
  const admins = list
    .split(',')
    .map((p) => normalizePhone(p.trim()))
    .filter(Boolean);
  return admins.includes(normalizedPhone);
}

export function verifyAdminPassword(candidate: string): boolean {
  const configured = process.env.ADMIN_PASSWORD?.trim();
  if (!configured || !candidate) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function sendOtp(normalizedPhone: string): Promise<{
  ok: boolean;
  mode: 'msg91' | 'disabled';
  message: string;
}> {
  const cfg = getAuthConfig();

  if (!cfg.msg91Enabled) {
    return {
      ok: true,
      mode: 'disabled',
      message: 'OTP service is disabled for now. Enter any 4 digits to login.',
    };
  }

  const authKey = process.env.MSG91_AUTH_KEY?.trim();
  const templateId = process.env.MSG91_TEMPLATE_ID?.trim();
  if (!authKey || !templateId) {
    throw new Error('MSG91_AUTH_KEY and MSG91_TEMPLATE_ID must be set when MSG91_ENABLED=true.');
  }

  const mobile = normalizedPhone.replace(/^\+/, '');
  const url = `https://control.msg91.com/api/v5/otp?template_id=${encodeURIComponent(
    templateId,
  )}&mobile=${encodeURIComponent(mobile)}&otp_length=4`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      authkey: authKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`MSG91 send OTP failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  return {
    ok: true,
    mode: 'msg91',
    message: '4-digit OTP sent to your phone.',
  };
}

export async function verifyOtp(
  normalizedPhone: string,
  otp: string,
): Promise<{
  verified: boolean;
  mode: 'msg91' | 'disabled';
  error?: string;
}> {
  const cleanOtp = otp.trim();
  if (!isValidOtp(cleanOtp)) {
    return {
      verified: false,
      mode: getAuthConfig().msg91Enabled ? 'msg91' : 'disabled',
      error: 'Please enter a 4-digit OTP.',
    };
  }

  const cfg = getAuthConfig();
  if (!cfg.msg91Enabled) {
    // Dev/disabled mode: any valid 4-digit OTP is accepted.
    return { verified: true, mode: 'disabled' };
  }

  const authKey = process.env.MSG91_AUTH_KEY?.trim();
  if (!authKey) {
    throw new Error('MSG91_AUTH_KEY must be set when MSG91_ENABLED=true.');
  }

  const mobile = normalizedPhone.replace(/^\+/, '');
  const url = `https://control.msg91.com/api/v5/otp/verify?otp=${encodeURIComponent(
    cleanOtp,
  )}&mobile=${encodeURIComponent(mobile)}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: { authkey: authKey },
  });

  const payload = (await res.json().catch(() => ({}))) as {
    type?: string;
    message?: string;
  };

  if (!res.ok || payload.type === 'error') {
    return {
      verified: false,
      mode: 'msg91',
      error: payload.message || 'Invalid or expired OTP.',
    };
  }

  return { verified: true, mode: 'msg91' };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signAuthToken(input: {
  userId: string;
  phone?: string;
  role: UserRole;
  ttlSeconds?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: AuthTokenPayload = {
    sub: input.userId,
    phone: input.phone,
    role: input.role,
    iat: now,
    exp: now + (input.ttlSeconds ?? TOKEN_TTL_SECONDS),
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const data = `${header}.${payload}`;
  const sig = base64UrlEncode(
    createHmac('sha256', getAuthSecret()).update(data).digest(),
  );
  return `${data}.${sig}`;
}

export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const data = `${header}.${payload}`;
    const expectedSig = base64UrlEncode(
      createHmac('sha256', getAuthSecret()).update(data).digest(),
    );
    const a = Buffer.from(signature, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

    const decoded = JSON.parse(base64UrlDecode(payload)) as AuthTokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!decoded.sub || typeof decoded.exp !== 'number' || decoded.exp < now) {
      return null;
    }
    return {
      ...decoded,
      role: decoded.role === 'admin' ? 'admin' : 'user',
    };
  } catch {
    return null;
  }
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

export function extractAuthPayload(req: Request): AuthTokenPayload | null {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      const verified = verifyAuthToken(bearer);
      if (verified) return verified;
    }
  }

  const cookieToken = readCookie(req, SESSION_COOKIE_NAME);
  if (cookieToken) {
    return verifyAuthToken(cookieToken);
  }

  return null;
}

export function requireAuth(
  req: Request,
): { auth: AuthTokenPayload; error?: never } | { auth?: never; error: NextResponse } {
  const auth = extractAuthPayload(req);
  if (!auth) {
    return { error: jsonError('Unauthorized. Please login with OTP.', 401) };
  }
  return { auth };
}

export function requireAdmin(
  req: Request,
): { auth: AuthTokenPayload; error?: never } | { auth?: never; error: NextResponse } {
  const auth = extractAuthPayload(req);
  if (!auth) {
    return { error: jsonError('Unauthorized. Admin login required.', 401) };
  }
  if (auth.role !== 'admin') {
    return { error: jsonError('Forbidden. Admin access required.', 403) };
  }
  return { auth };
}

export function attachSessionCookie(res: NextResponse, token: string): void {
  const isProd = process.env.NODE_ENV === 'production';
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd && process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: TOKEN_TTL_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}
