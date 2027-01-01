'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AssistantResponse,
  ConversationMessage,
  MemoryCategory,
  MemoryRecord,
  ReminderRecord,
  ReminderStatus,
  SupportedLanguage,
  ToviUser,
} from '@/lib/types';
import { LANGUAGE_LABELS } from '@/lib/types';

type Tab =
  | 'overview'
  | 'memories'
  | 'reminders'
  | 'conversations'
  | 'users'
  | 'simulator';

interface OverviewPayload {
  storage?: 'postgres' | 'json';
  gemini: {
    configured: boolean;
    model: string;
    embeddingModel: string;
  };
  auth?: {
    msg91Enabled: boolean;
    otpLength: number;
    msg91Configured: boolean;
    adminPasswordConfigured: boolean;
  };
  stats: {
    users: number;
    memories: number;
    memoriesWithEmbeddings: number;
    remindersScheduled: number;
    remindersTaken: number;
    conversations: number;
  };
  users: ToviUser[];
  memories: Array<Omit<MemoryRecord, 'embedding'>>;
  reminders: ReminderRecord[];
  conversations: ConversationMessage[];
}

const CATEGORY_STYLES: Record<MemoryCategory, string> = {
  item_location: 'bg-teal-50 text-teal-800 border-teal-200',
  health: 'bg-amber-50 text-amber-800 border-amber-200',
  thought: 'bg-stone-100 text-stone-700 border-stone-200',
  person: 'bg-sky-50 text-sky-800 border-sky-200',
  other: 'bg-stone-100 text-stone-600 border-stone-200',
};

const STATUS_STYLES: Record<ReminderStatus, string> = {
  scheduled: 'bg-amber-50 text-amber-800 border-amber-200',
  taken: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  missed: 'bg-rose-50 text-rose-800 border-rose-200',
  cancelled: 'bg-stone-100 text-stone-600 border-stone-200',
};

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export default function AdminDashboard() {
  const [tab, setTab] = useState<Tab>('overview');
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memoryQuery, setMemoryQuery] = useState('');

  // Admin login state
  const [loginMode, setLoginMode] = useState<'password' | 'otp'>('password');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [adminOtp, setAdminOtp] = useState('');
  const [otpSentMsg, setOtpSentMsg] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Simulator state
  const [simUserId, setSimUserId] = useState('default-user');
  const [simLanguage, setSimLanguage] = useState<SupportedLanguage>('hinglish');
  const [simInput, setSimInput] = useState('');
  const [simPhotoBase64, setSimPhotoBase64] = useState<string | null>(null);
  const [simPhotoMime, setSimPhotoMime] = useState<string>('image/jpeg');
  const [simPhotoName, setSimPhotoName] = useState<string>('');
  const [simBusy, setSimBusy] = useState(false);
  const [simResult, setSimResult] = useState<AssistantResponse | null>(null);

  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/overview', { cache: 'no-store' });
      if (res.status === 401 || res.status === 403) {
        setNeedsLogin(true);
        setData(null);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as OverviewPayload;
      setNeedsLogin(false);
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/overview', { cache: 'no-store' })
      .then(async (res) => {
        if (res.status === 401 || res.status === 403) {
          if (active) {
            setNeedsLogin(true);
            setData(null);
          }
          return null;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as OverviewPayload;
      })
      .then((json) => {
        if (!active || !json) return;
        setNeedsLogin(false);
        setData(json);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load data');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleAdminPasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPassword }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setAdminPassword('');
      await loadOverview();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAdminSendOtp() {
    setAuthBusy(true);
    setAuthError(null);
    setOtpSentMsg(null);
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: adminPhone }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setOtpSentMsg(json.message || '4-digit OTP sent.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to send OTP');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAdminVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: adminPhone, otp: adminOtp }),
      });
      const json = (await res.json()) as {
        user?: { role?: string };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.user?.role !== 'admin') {
        await fetch('/api/auth/logout', { method: 'POST' });
        throw new Error(
          'This phone number is not listed in ADMIN_PHONES in .env.',
        );
      }
      setAdminOtp('');
      setOtpSentMsg(null);
      await loadOverview();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    setData(null);
    setNeedsLogin(true);
  }

  const filteredMemories = useMemo(() => {
    const all = data?.memories ?? [];
    const q = memoryQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (m) =>
        m.subject.toLowerCase().includes(q) ||
        m.summary.toLowerCase().includes(q) ||
        m.rawText.toLowerCase().includes(q) ||
        m.keywords.some((k) => k.toLowerCase().includes(q)),
    );
  }, [data?.memories, memoryQuery]);

  async function handleDeleteMemory(id: string) {
    await fetch(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await loadOverview();
  }

  async function handleReminderStatus(id: string, status: ReminderStatus) {
    await fetch(`/api/reminders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    await loadOverview();
  }

  async function handleDeleteReminder(id: string) {
    await fetch(`/api/reminders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await loadOverview();
  }

  async function handleSimulate(textOverride?: string) {
    const text = (textOverride ?? simInput).trim();
    if (!text && !simPhotoBase64) return;
    setSimBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: simUserId.trim() || 'default-user',
          language: simLanguage,
          text,
          imageBase64: simPhotoBase64 || undefined,
          imageMimeType: simPhotoBase64 ? simPhotoMime : undefined,
          timezoneOffsetMinutes: new Date().getTimezoneOffset(),
        }),
      });
      const json = (await res.json()) as AssistantResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setSimResult(json);
      if (!textOverride) setSimInput('');
      setSimPhotoBase64(null);
      setSimPhotoName('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant request failed');
    } finally {
      setSimBusy(false);
    }
  }

  function handlePickSimPhoto(file: File | null) {
    if (!file) {
      setSimPhotoBase64(null);
      setSimPhotoName('');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',').pop() || '' : result;
      setSimPhotoBase64(base64 || null);
      setSimPhotoMime(file.type || 'image/jpeg');
      setSimPhotoName(file.name);
    };
    reader.readAsDataURL(file);
  }

  const navItems: Array<{ id: Tab; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'memories', label: 'Memories', count: data?.stats.memories },
    {
      id: 'reminders',
      label: 'Reminders',
      count: data?.stats.remindersScheduled,
    },
    {
      id: 'conversations',
      label: 'Conversations',
      count: data?.stats.conversations,
    },
    { id: 'users', label: 'Users', count: data?.stats.users },
    { id: 'simulator', label: 'Live Test' },
  ];

  if (needsLogin) {
    return (
      <main className="min-h-screen bg-[#F8F7F4] flex items-center justify-center p-5">
        <div className="w-full max-w-md bg-white border border-[#E7E5E0] rounded-2xl p-7 space-y-5 shadow-sm">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/tovi-logo.png"
              alt="Tovi logo"
              className="w-11 h-11 rounded-xl shrink-0"
            />
            <div>
              <h1 className="text-xl font-semibold text-[#1C1917]">
                Tovi Admin Login
              </h1>
              <p className="text-xs text-[#78716C]">
                Sign in to manage users, memories &amp; reminders
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 bg-[#F3F1EC] p-1 rounded-xl text-sm font-medium">
            <button
              type="button"
              onClick={() => {
                setLoginMode('password');
                setAuthError(null);
              }}
              className={`py-2 rounded-lg cursor-pointer ${
                loginMode === 'password'
                  ? 'bg-[#0F5C5C] text-white'
                  : 'text-[#57534E]'
              }`}
            >
              Password
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginMode('otp');
                setAuthError(null);
              }}
              className={`py-2 rounded-lg cursor-pointer ${
                loginMode === 'otp'
                  ? 'bg-[#0F5C5C] text-white'
                  : 'text-[#57534E]'
              }`}
            >
              Phone OTP
            </button>
          </div>

          {authError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
              {authError}
            </div>
          )}

          {loginMode === 'password' ? (
            <form onSubmit={handleAdminPasswordLogin} className="space-y-3">
              <label className="block text-sm space-y-1">
                <span className="font-medium text-[#44403C]">
                  Admin Password
                </span>
                <input
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Enter ADMIN_PASSWORD"
                  className="w-full rounded-xl border border-[#D6D3CD] px-4 py-2.5 text-sm outline-none focus:border-[#0F5C5C]"
                  required
                />
              </label>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded-xl bg-[#0F5C5C] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                {authBusy ? 'Signing in...' : 'Sign In'}
              </button>
              <p className="text-xs text-[#78716C]">
                Configure <code className="font-mono">ADMIN_PASSWORD</code> in{' '}
                <code className="font-mono">.env</code> on the server.
              </p>
            </form>
          ) : (
            <form onSubmit={handleAdminVerifyOtp} className="space-y-3">
              <label className="block text-sm space-y-1">
                <span className="font-medium text-[#44403C]">
                  Admin Mobile Number
                </span>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    value={adminPhone}
                    onChange={(e) => setAdminPhone(e.target.value)}
                    placeholder="10-digit number"
                    className="flex-1 rounded-xl border border-[#D6D3CD] px-4 py-2.5 text-sm outline-none focus:border-[#0F5C5C]"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => void handleAdminSendOtp()}
                    disabled={authBusy || !adminPhone.trim()}
                    className="px-3.5 py-2.5 rounded-xl border border-[#0F5C5C] text-[#0F5C5C] text-xs font-semibold whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  >
                    Send OTP
                  </button>
                </div>
              </label>
              {otpSentMsg && (
                <p className="text-xs rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-amber-900">
                  {otpSentMsg}
                </p>
              )}
              <label className="block text-sm space-y-1">
                <span className="font-medium text-[#44403C]">4-Digit OTP</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={adminOtp}
                  onChange={(e) =>
                    setAdminOtp(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="1234"
                  className="w-full rounded-xl border border-[#D6D3CD] px-4 py-2.5 text-sm tracking-[0.35em] font-mono outline-none focus:border-[#0F5C5C]"
                  required
                />
              </label>
              <button
                type="submit"
                disabled={authBusy || adminOtp.length !== 4}
                className="w-full py-2.5 rounded-xl bg-[#0F5C5C] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
              >
                {authBusy ? 'Verifying...' : 'Verify & Login'}
              </button>
              <p className="text-xs text-[#78716C]">
                Add your phone to <code className="font-mono">ADMIN_PHONES</code>{' '}
                in <code className="font-mono">.env</code>.
              </p>
            </form>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      {/* Sidebar */}
      <aside className="w-full md:w-64 shrink-0 bg-white border-b md:border-b-0 md:border-r border-[#E7E5E0] flex flex-col">
        <div className="px-6 py-5 border-b border-[#E7E5E0]">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/tovi-logo.png"
              alt="Tovi logo"
              className="w-10 h-10 rounded-xl shrink-0"
            />
            <div>
              <h1 className="font-semibold text-base tracking-tight text-[#1C1917]">
                Tovi Admin
              </h1>
              <p className="text-xs text-[#78716C]">Backend &amp; Memory Console</p>
            </div>
          </div>
        </div>

        <nav className="p-3 flex md:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#0F5C5C] text-white'
                    : 'text-[#44403C] hover:bg-[#F3F1EC]'
                }`}
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && (
                  <span
                    className={`ml-2 text-xs px-2 py-0.5 rounded-full ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#F3F1EC] text-[#57534E]'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto hidden md:block p-4 border-t border-[#E7E5E0] text-xs text-[#78716C] space-y-2">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                data?.gemini.configured ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span className="font-medium text-[#44403C]">
              {data?.gemini.configured ? 'Gemini Live' : 'Demo Parser Mode'}
            </span>
          </div>
          {data && (
            <p className="font-mono text-[11px] text-[#78716C] break-all">
              {data.gemini.model}
            </p>
          )}
          {data?.auth && (
            <div className="flex items-center gap-2 pt-1">
              <span
                className={`w-2 h-2 rounded-full ${
                  data.auth.msg91Enabled ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="text-[11px] text-[#57534E]">
                {data.auth.msg91Enabled
                  ? 'MSG91 OTP Live'
                  : 'OTP Disabled (Any 4 digits)'}
              </span>
            </div>
          )}
          {data?.storage && (
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  data.storage === 'postgres' ? 'bg-emerald-500' : 'bg-stone-400'
                }`}
              />
              <span className="text-[11px] text-[#57534E]">
                {data.storage === 'postgres'
                  ? 'PostgreSQL + pgvector'
                  : 'Local JSON Store'}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between pt-2">
            <Link
              href="/privacy"
              className="text-[#0F5C5C] hover:underline"
            >
              Privacy Policy →
            </Link>
            <button
              onClick={() => void handleLogout()}
              className="text-rose-700 hover:underline cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-5 md:p-8 max-w-6xl w-full mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-[#1C1917] capitalize">
              {tab === 'simulator' ? 'Live Assistant Test' : tab}
            </h2>
            <p className="text-sm text-[#78716C]">
              Manage Tovi&apos;s memories, reminders, users, and Gemini backend.
            </p>
          </div>
          <button
            onClick={() => void loadOverview()}
            className="px-4 py-2 rounded-lg border border-[#D6D3CD] bg-white text-sm font-medium text-[#1C1917] hover:bg-[#F3F1EC] cursor-pointer"
          >
            Refresh
          </button>
        </div>

        {/* AI mode notice */}
        {data && !data.gemini.configured && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong className="font-semibold">Demo Parser Mode:</strong>{' '}
            Add <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">GEMINI_API_KEY</code>{' '}
            in <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">tovi-web/.env.local</code>{' '}
            to switch on live Gemini understanding, Hinglish audio input, and vector embeddings.
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="rounded-xl border border-[#E7E5E0] bg-white p-8 text-center text-sm text-[#78716C]">
            Loading Tovi backend data...
          </div>
        ) : data ? (
          <>
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <StatCard label="Users" value={data.stats.users} />
                  <StatCard
                    label="Saved Memories"
                    value={data.stats.memories}
                    hint={`${data.stats.memoriesWithEmbeddings} with embeddings`}
                  />
                  <StatCard
                    label="Scheduled Reminders"
                    value={data.stats.remindersScheduled}
                    hint={`${data.stats.remindersTaken} marked taken`}
                  />
                  <StatCard
                    label="Messages Logged"
                    value={data.stats.conversations}
                  />
                </div>

                <div className="grid lg:grid-cols-2 gap-6">
                  <section className="rounded-xl border border-[#E7E5E0] bg-white p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-[#1C1917]">
                        Recent Memories
                      </h3>
                      <button
                        onClick={() => setTab('memories')}
                        className="text-xs font-medium text-[#0F5C5C] hover:underline cursor-pointer"
                      >
                        View all
                      </button>
                    </div>
                    {data.memories.length === 0 ? (
                      <EmptyState text="No memories saved yet. Try the Live Test tab or speak from the Android app." />
                    ) : (
                      <ul className="divide-y divide-[#F0EEE9]">
                        {data.memories.slice(0, 5).map((m) => (
                          <li key={m.id} className="py-3 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-sm text-[#1C1917]">
                                {m.subject}
                              </span>
                              <span
                                className={`text-[11px] px-2 py-0.5 rounded-full border ${CATEGORY_STYLES[m.category]}`}
                              >
                                {m.category.replace('_', ' ')}
                              </span>
                            </div>
                            <p className="text-sm text-[#57534E]">{m.summary}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="rounded-xl border border-[#E7E5E0] bg-white p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold text-[#1C1917]">
                        Upcoming Reminders
                      </h3>
                      <button
                        onClick={() => setTab('reminders')}
                        className="text-xs font-medium text-[#0F5C5C] hover:underline cursor-pointer"
                      >
                        View all
                      </button>
                    </div>
                    {data.reminders.length === 0 ? (
                      <EmptyState text='No reminders yet. Try saying "mujhe 5 bje dava ka yaad dilana".' />
                    ) : (
                      <ul className="divide-y divide-[#F0EEE9]">
                        {data.reminders.slice(0, 5).map((r) => (
                          <li
                            key={r.id}
                            className="py-3 flex items-center justify-between gap-3"
                          >
                            <div>
                              <p className="font-medium text-sm text-[#1C1917]">
                                {r.title}
                              </p>
                              <p className="text-xs text-[#78716C]">
                                {formatDateTime(r.triggerAtIso)} · {r.repeat}
                              </p>
                            </div>
                            <span
                              className={`text-[11px] px-2 py-0.5 rounded-full border ${STATUS_STYLES[r.status]}`}
                            >
                              {r.status}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>

                <section className="rounded-xl border border-[#E7E5E0] bg-white p-5">
                  <h3 className="font-semibold text-[#1C1917] mb-3">
                    API Endpoints for Mobile App
                  </h3>
                  <div className="grid sm:grid-cols-2 gap-2 text-xs font-mono text-[#44403C]">
                    <div className="rounded-lg bg-[#F8F7F4] px-3 py-2 border border-[#ECEAE4]">
                      GET /api/health
                    </div>
                    <div className="rounded-lg bg-[#F8F7F4] px-3 py-2 border border-[#ECEAE4]">
                      POST /api/assistant
                    </div>
                    <div className="rounded-lg bg-[#F8F7F4] px-3 py-2 border border-[#ECEAE4]">
                      GET / POST /api/memories
                    </div>
                    <div className="rounded-lg bg-[#F8F7F4] px-3 py-2 border border-[#ECEAE4]">
                      GET / POST /api/reminders
                    </div>
                  </div>
                </section>
              </div>
            )}

            {tab === 'memories' && (
              <div className="space-y-4">
                <input
                  value={memoryQuery}
                  onChange={(e) => setMemoryQuery(e.target.value)}
                  placeholder="Search memories by keyword (e.g., chashma, keys, tablet)..."
                  className="w-full rounded-xl border border-[#D6D3CD] bg-white px-4 py-2.5 text-sm outline-none focus:border-[#0F5C5C]"
                />
                {filteredMemories.length === 0 ? (
                  <EmptyState text="No matching memories found." />
                ) : (
                  <div className="grid md:grid-cols-2 gap-4">
                    {filteredMemories.map((m) => (
                      <article
                        key={m.id}
                        className="rounded-xl border border-[#E7E5E0] bg-white p-5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h3 className="font-semibold text-[#1C1917]">
                              {m.subject}
                            </h3>
                            <p className="text-xs text-[#78716C]">
                              {m.userId} · {formatDateTime(m.updatedAt)}
                            </p>
                          </div>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full border ${CATEGORY_STYLES[m.category]}`}
                          >
                            {m.category.replace('_', ' ')}
                          </span>
                        </div>
                        <p className="text-sm text-[#44403C]">{m.summary}</p>
                        {m.photoUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={m.photoUrl}
                            alt={m.subject}
                            className="w-full h-44 object-cover rounded-lg border border-[#E7E5E0]"
                          />
                        )}
                        <p className="text-xs text-[#78716C] italic">
                          &ldquo;{m.rawText}&rdquo;
                        </p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {m.keywords.map((kw) => (
                            <span
                              key={kw}
                              className="text-[11px] bg-[#F3F1EC] text-[#57534E] px-2 py-0.5 rounded-md"
                            >
                              {kw}
                            </span>
                          ))}
                        </div>
                        <div className="pt-2 flex justify-end">
                          <button
                            onClick={() => void handleDeleteMemory(m.id)}
                            className="text-xs text-rose-700 hover:underline cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'reminders' && (
              <div className="space-y-3">
                {data.reminders.length === 0 ? (
                  <EmptyState text="No reminders scheduled yet." />
                ) : (
                  <div className="rounded-xl border border-[#E7E5E0] bg-white overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-[#F8F7F4] border-b border-[#E7E5E0] text-xs uppercase text-[#78716C]">
                        <tr>
                          <th className="px-4 py-3">Reminder</th>
                          <th className="px-4 py-3">When</th>
                          <th className="px-4 py-3">Repeat</th>
                          <th className="px-4 py-3">User</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0EEE9]">
                        {data.reminders.map((r) => (
                          <tr key={r.id}>
                            <td className="px-4 py-3">
                              <p className="font-medium text-[#1C1917]">
                                {r.title}
                              </p>
                              <p className="text-xs text-[#78716C]">
                                {r.speakText}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-[#44403C] whitespace-nowrap">
                              {formatDateTime(r.triggerAtIso)}
                            </td>
                            <td className="px-4 py-3 text-[#57534E] capitalize">
                              {r.repeat}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-[#57534E]">
                              {r.userId}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`text-[11px] px-2 py-0.5 rounded-full border ${STATUS_STYLES[r.status]}`}
                              >
                                {r.status}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                              {r.status !== 'taken' && (
                                <button
                                  onClick={() =>
                                    void handleReminderStatus(r.id, 'taken')
                                  }
                                  className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                                >
                                  Mark Taken
                                </button>
                              )}
                              <button
                                onClick={() => void handleDeleteReminder(r.id)}
                                className="text-xs text-rose-700 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tab === 'conversations' && (
              <div className="space-y-3">
                {data.conversations.length === 0 ? (
                  <EmptyState text="No conversations recorded yet." />
                ) : (
                  <div className="rounded-xl border border-[#E7E5E0] bg-white divide-y divide-[#F0EEE9]">
                    {data.conversations.map((msg) => (
                      <div key={msg.id} className="px-5 py-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs text-[#78716C]">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-semibold uppercase ${
                                msg.role === 'user'
                                  ? 'text-[#0F5C5C]'
                                  : 'text-[#9A3412]'
                              }`}
                            >
                              {msg.role}
                            </span>
                            <span className="font-mono">{msg.userId}</span>
                            {msg.intent && (
                              <span className="bg-[#F3F1EC] px-2 py-0.5 rounded text-[11px] text-[#57534E]">
                                {msg.intent}
                              </span>
                            )}
                            <span className="text-[11px] opacity-75">
                              {msg.mode}
                            </span>
                          </div>
                          <span>{formatDateTime(msg.createdAt)}</span>
                        </div>
                        <p className="text-sm text-[#1C1917]">{msg.text}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'users' && (
              <div className="space-y-3">
                {data.users.length === 0 ? (
                  <EmptyState text="No users registered yet. Opening the mobile app or running Live Test creates one automatically." />
                ) : (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {data.users.map((u) => (
                      <div
                        key={u.id}
                        className="rounded-xl border border-[#E7E5E0] bg-white p-5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-semibold text-[#1C1917]">
                            {u.name}
                          </h3>
                          <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded-full bg-[#F3F1EC] text-[#57534E]">
                            {u.role}
                          </span>
                        </div>
                        {u.phone && (
                          <p className="text-sm font-medium text-[#0F5C5C]">
                            {u.phone}
                          </p>
                        )}
                        <p className="font-mono text-xs text-[#78716C]">
                          {u.id}
                        </p>
                        <p className="text-sm text-[#44403C]">
                          Language:{' '}
                          <span className="font-medium">
                            {LANGUAGE_LABELS[u.preferredLanguage] ??
                              u.preferredLanguage}
                          </span>
                        </p>
                        <p className="text-xs text-[#78716C]">
                          Last active: {formatDateTime(u.lastActiveAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'simulator' && (
              <div className="rounded-xl border border-[#E7E5E0] bg-white p-6 space-y-5">
                <div className="grid sm:grid-cols-2 gap-4">
                  <label className="block text-sm space-y-1">
                    <span className="font-medium text-[#44403C]">User ID</span>
                    <input
                      value={simUserId}
                      onChange={(e) => setSimUserId(e.target.value)}
                      className="w-full rounded-lg border border-[#D6D3CD] px-3 py-2 text-sm outline-none focus:border-[#0F5C5C]"
                    />
                  </label>
                  <label className="block text-sm space-y-1">
                    <span className="font-medium text-[#44403C]">
                      Preferred Language
                    </span>
                    <select
                      value={simLanguage}
                      onChange={(e) =>
                        setSimLanguage(e.target.value as SupportedLanguage)
                      }
                      className="w-full rounded-lg border border-[#D6D3CD] px-3 py-2 text-sm bg-white outline-none focus:border-[#0F5C5C]"
                    >
                      {Object.entries(LANGUAGE_LABELS).map(([code, label]) => (
                        <option key={code} value={code}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[
                    'Maine apni gaadi ki chabi study table ke 3rd drawer mein rakhi hai',
                    'Meri gaadi ki chabi kaha hai?',
                    'Mujhe 5 bje dava ka yaad dilana',
                  ].map((sample) => (
                    <button
                      key={sample}
                      onClick={() => void handleSimulate(sample)}
                      disabled={simBusy}
                      className="text-xs px-3 py-1.5 rounded-full bg-[#F3F1EC] hover:bg-[#E7E3D9] text-[#44403C] cursor-pointer"
                    >
                      {sample}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#D6D3CD] bg-[#FAF8F3] hover:bg-[#F3F1EC] cursor-pointer font-medium text-[#44403C]">
                    <span>Attach Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) =>
                        handlePickSimPhoto(e.target.files?.[0] ?? null)
                      }
                    />
                  </label>
                  {simPhotoName && (
                    <span className="text-xs text-[#0F5C5C] font-medium">
                      {simPhotoName}{' '}
                      <button
                        type="button"
                        onClick={() => handlePickSimPhoto(null)}
                        className="text-rose-700 underline ml-1 cursor-pointer"
                      >
                        remove
                      </button>
                    </span>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSimulate();
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={simInput}
                    onChange={(e) => setSimInput(e.target.value)}
                    placeholder="Type like an elderly user speaking to Tovi..."
                    className="flex-1 rounded-xl border border-[#D6D3CD] px-4 py-2.5 text-sm outline-none focus:border-[#0F5C5C]"
                  />
                  <button
                    type="submit"
                    disabled={simBusy || (!simInput.trim() && !simPhotoBase64)}
                    className="px-5 py-2.5 rounded-xl bg-[#0F5C5C] text-white text-sm font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {simBusy ? 'Thinking...' : 'Send'}
                  </button>
                </form>

                {simResult && (
                  <div className="rounded-xl border border-[#E7E5E0] bg-[#FAF8F3] p-4 space-y-2 text-sm">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-[#0F5C5C]">
                        Intent: {simResult.intent}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-white border border-[#E7E5E0] text-[#57534E]">
                        {simResult.mode}
                      </span>
                      {simResult.suggestPhoto && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-medium">
                          Asking user for photo
                        </span>
                      )}
                    </div>
                    <p className="text-base font-medium text-[#1C1917]">
                      {simResult.reply}
                    </p>
                    {(simResult.savedMemory?.photoUrl ||
                      simResult.matchedMemories?.find((m) => m.photoUrl)
                        ?.photoUrl) && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={
                          simResult.savedMemory?.photoUrl ||
                          simResult.matchedMemories?.find((m) => m.photoUrl)
                            ?.photoUrl
                        }
                        alt="Saved memory photo"
                        className="w-full max-w-sm rounded-lg border border-[#E7E5E0]"
                      />
                    )}
                    <pre className="text-xs font-mono bg-white border border-[#E7E5E0] rounded-lg p-3 overflow-x-auto text-[#44403C]">
                      {JSON.stringify(simResult, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-[#E7E5E0] bg-white p-5">
      <p className="text-xs font-medium text-[#78716C] uppercase tracking-wide">
        {label}
      </p>
      <p className="mt-2 text-3xl font-semibold text-[#1C1917] tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-[#78716C]">{hint}</p>}
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-dashed border-[#D6D3CD] bg-white/70 p-6 text-center text-sm text-[#78716C]">
      {text}
    </div>
  );
}
