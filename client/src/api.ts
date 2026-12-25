import type { Ball, Bucket, ChatMessage, LeaderboardEntry, Match, User } from './types';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const SCORE_CACHE_KEY = 'krikbuzz_offline_snapshot';

export function getStoredAuth(): { token: string | null; user: User | null } {
  const token = localStorage.getItem(TOKEN_KEY);
  const rawUser = localStorage.getItem(USER_KEY);
  let user: User | null = null;
  if (rawUser) {
    try {
      user = JSON.parse(rawUser) as User;
    } catch {
      user = null;
    }
  }
  return { token, user };
}

export function setStoredAuth(token: string, user: User) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearStoredAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function saveOfflineSnapshot(data: { match: Match; balls: Ball[] }) {
  try {
    localStorage.setItem(SCORE_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export function loadOfflineSnapshot(): { match: Match; balls: Ball[] } | null {
  try {
    const raw = localStorage.getItem(SCORE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as { match: Match; balls: Ball[] }) : null;
  } catch {
    return null;
  }
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { token } = getStoredAuth();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error || `Request failed (${res.status})`) as Error & {
      status?: number;
      retryAfter?: string | null;
    };
    err.status = res.status;
    err.retryAfter = res.headers.get('Retry-After');
    throw err;
  }
  return data as T;
}

export const api = {
  signup(email: string, password: string, name: string) {
    return apiFetch<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return apiFetch<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  getMatches() {
    return apiFetch<{ matches: Match[] }>('/api/matches');
  },
  getMatchDetail(id: string) {
    return apiFetch<{ match: Match; summaries: Array<{ innings: number; summary: string; highlights: string[] }>; simulator: { running: boolean; intervalMs: number } }>(`/api/matches/${id}`);
  },
  getBalls(id: string, since = 0) {
    return apiFetch<{ balls: Ball[] }>(`/api/matches/${id}/balls?since=${since}`);
  },
  predict(id: string, innings: number, over: number, bucket: Bucket) {
    return apiFetch(`/api/matches/${id}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings, over, bucket }),
    });
  },
  getLeaderboard(id: string) {
    return apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${id}/leaderboard`);
  },
  getChat(id: string) {
    return apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${id}/chat`);
  },
  postChat(id: string, text: string) {
    return apiFetch<{ message: ChatMessage }>(`/api/matches/${id}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },
  askMatch(id: string, question: string) {
    return apiFetch<{ answer: string }>(`/api/matches/${id}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },
  simulate(id: string, body: { action: 'start' | 'stop' | 'speed' | 'ball'; intervalMs?: number }) {
    return apiFetch(`/api/matches/${id}/simulate`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  getVapidKey() {
    return apiFetch<{ publicKey: string | null }>('/api/push/vapid-public-key');
  },
  subscribePush(sub: PushSubscriptionJSON) {
    return apiFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub),
    });
  },
};
