import type { UserProfile } from '../types';

export interface AuthSessionUser {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
}

// Held strictly in JS memory (never persisted in localStorage/sessionStorage)
let memoryToken: string | null = null;
let memoryUser: UserProfile | null = null;

export function getSessionToken(): string | null {
  return memoryToken;
}

export function getCurrentAuthUser(): AuthSessionUser | null {
  if (!memoryUser) return null;
  return {
    uid: memoryUser.uid,
    email: memoryUser.email,
    displayName: memoryUser.displayName,
    username: memoryUser.username,
  };
}

export function setMemorySession(token: string | null, user: UserProfile | null) {
  memoryToken = token;
  memoryUser = user;
}

export function updateMemoryUser(user: UserProfile | null) {
  memoryUser = user;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }

  if (!res.ok) {
    const message =
      typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : `Request failed (${res.status})`;
    throw new Error(message);
  }

  return parsed as T;
}
