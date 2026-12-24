const rawApiUrl = (import.meta.env.VITE_CF_API_URL || '').trim().replace(/\/+$/, '');
const explicitMode = (import.meta.env.VITE_BACKEND_MODE || '').trim().toLowerCase();

/**
 * Dual-backend safety switch:
 * - Default (no VITE_CF_API_URL): stays on Firebase so the existing version keeps working cleanly.
 * - Cloudflare mode: enabled when VITE_CF_API_URL is set (unless VITE_BACKEND_MODE=firebase).
 * - Instant rollback: set VITE_BACKEND_MODE=firebase or remove VITE_CF_API_URL and rebuild.
 */
export const CF_API_URL = rawApiUrl;
export const IS_CLOUDFLARE_MODE = explicitMode !== 'firebase' && rawApiUrl.length > 0;

const USER_TOKEN_KEY = 'satocryp_cf_user_token';
const ADMIN_TOKEN_KEY = 'satocryp_cf_admin_token';
const GUEST_ID_KEY = 'satocryp_cf_guest_id';

export function getCfUserToken(): string | null {
  try {
    return localStorage.getItem(USER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setCfUserToken(token: string | null) {
  try {
    if (token) localStorage.setItem(USER_TOKEN_KEY, token);
    else localStorage.removeItem(USER_TOKEN_KEY);
  } catch {}
}

export function getCfAdminToken(): string | null {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY) || localStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setCfAdminToken(token: string | null) {
  try {
    if (token) {
      sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
      localStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      localStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  } catch {}
}

export function getOrCreateGuestId(): string {
  try {
    let id = localStorage.getItem(GUEST_ID_KEY);
    if (!id) {
      id = 'g_' + Math.random().toString(36).slice(2, 12);
      localStorage.setItem(GUEST_ID_KEY, id);
    }
    return id;
  } catch {
    return 'g_' + Math.random().toString(36).slice(2, 12);
  }
}

export class CfApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function cfFetch<T = any>(
  path: string,
  options: {
    method?: string;
    body?: any;
    token?: string | null;
    admin?: boolean;
  } = {}
): Promise<T> {
  if (!CF_API_URL) {
    throw new CfApiError('Cloudflare API URL (VITE_CF_API_URL) is not configured.', 500);
  }

  const token = options.token !== undefined ? options.token : (options.admin ? getCfAdminToken() : getCfUserToken());
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${CF_API_URL}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new CfApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

export const getTzOffsetMinutes = () => {
  try {
    return new Date().getTimezoneOffset();
  } catch {
    return 0;
  }
};
