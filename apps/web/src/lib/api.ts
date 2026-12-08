const CONFIGURED_API_URL = process.env.NEXT_PUBLIC_API_URL || '';

export function getApiUrl(): string {
  if (typeof window !== 'undefined') {
    if (CONFIGURED_API_URL && CONFIGURED_API_URL !== 'auto') {
      // If configured as localhost but user opened via LAN IP on mobile, swap hostname automatically
      try {
        const parsed = new URL(CONFIGURED_API_URL);
        if (
          (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
          window.location.hostname !== 'localhost' &&
          window.location.hostname !== '127.0.0.1'
        ) {
          return `${window.location.protocol}//${window.location.hostname}:4000`;
        }
      } catch {
        // fallback below
      }
      return CONFIGURED_API_URL.replace(/\/$/, '');
    }
    if (window.location.port === '3000') {
      return `${window.location.protocol}//${window.location.hostname}:4000`;
    }
    return window.location.origin;
  }
  return (CONFIGURED_API_URL && CONFIGURED_API_URL !== 'auto'
    ? CONFIGURED_API_URL
    : 'http://localhost:4000'
  ).replace(/\/$/, '');
}

export function getStoredTokens() {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null };
  return {
    accessToken: localStorage.getItem('cp_access_token'),
    refreshToken: localStorage.getItem('cp_refresh_token'),
  };
}

export function setStoredTokens(accessToken: string, refreshToken: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem('cp_access_token', accessToken);
  localStorage.setItem('cp_refresh_token', refreshToken);
}

export function clearStoredTokens() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('cp_access_token');
  localStorage.removeItem('cp_refresh_token');
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const { refreshToken } = getStoredTokens();
  if (!refreshToken) return null;

  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(`${getApiUrl()}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) {
          clearStoredTokens();
          return null;
        }
        const data = await res.json();
        setStoredTokens(data.accessToken, data.refreshToken);
        return data.accessToken as string;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const { skipAuth, ...fetchOpts } = options;
  const headers = new Headers(fetchOpts.headers);
  if (!headers.has('content-type') && fetchOpts.body) {
    headers.set('content-type', 'application/json');
  }

  if (!skipAuth) {
    const { accessToken } = getStoredTokens();
    if (accessToken) {
      headers.set('authorization', `Bearer ${accessToken}`);
    }
  }

  let res = await fetch(`${getApiUrl()}${path}`, { ...fetchOpts, headers });

  if (res.status === 401 && !skipAuth) {
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      headers.set('authorization', `Bearer ${newAccess}`);
      res = await fetch(`${getApiUrl()}${path}`, { ...fetchOpts, headers });
    }
  }

  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const err = new Error(json.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = json.code;
    throw err;
  }

  return json as T;
}
