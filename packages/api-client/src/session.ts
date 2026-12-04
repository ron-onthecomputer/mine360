/**
 * In-memory access token (never persisted). The refresh token lives in an httpOnly cookie that
 * the browser sends to POST /auth/refresh. @mine360/auth builds the session store on top of this.
 */
let accessToken: string | null = null;

type SessionExpiredListener = () => void;
const listeners = new Set<SessionExpiredListener>();

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Called when the session cannot be refreshed; the app must sign the user out. */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function expireSession(): void {
  accessToken = null;
  for (const listener of [...listeners]) listener();
}
