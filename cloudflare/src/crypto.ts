const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < view.length; i++) {
    out += view[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export async function timingSafePasswordMatch(input: string, expected: string): Promise<boolean> {
  if (!input || !expected) return false;
  const h1 = bytesToHex(await crypto.subtle.digest('SHA-256', encoder.encode(input)));
  const h2 = bytesToHex(await crypto.subtle.digest('SHA-256', encoder.encode(expected)));
  return timingSafeEqualStr(h1, h2);
}

async function hmacSha256(keyBytes: Uint8Array | ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const rawKey = keyBytes instanceof Uint8Array ? keyBytes : new Uint8Array(keyBytes);
  const key = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', key, encoder.encode(data));
}

export interface JwtPayload {
  sub: string;
  role: 'user' | 'admin';
  tgId?: number;
  email?: string;
  iat: number;
  exp: number;
}

export async function signJwt(
  payload: Omit<JwtPayload, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds: number
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: JwtPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = await hmacSha256(encoder.encode(secret), signingInput);
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyJwt(token: string, secret: string): Promise<JwtPayload | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const signingInput = `${headerB64}.${payloadB64}`;
    const expectedSig = base64UrlEncode(new Uint8Array(await hmacSha256(encoder.encode(secret), signingInput)));
    if (!timingSafeEqualStr(sigB64, expectedSig)) return null;
    const payload = JSON.parse(decoder.decode(base64UrlDecode(payloadB64))) as JwtPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.role || !payload.exp || payload.exp < nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}

export interface VerifiedTelegramInitData {
  user: {
    id: number;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  startParam: string | null;
  authDate: number;
}

/**
 * Verifies Telegram Mini App initData using the official HMAC-SHA256 algorithm:
 * secret_key = HMAC_SHA256("WebAppData", bot_token)
 * expected_hash = hex(HMAC_SHA256(secret_key, data_check_string))
 */
export async function verifyTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSec: number = 86400
): Promise<{ ok: true; data: VerifiedTelegramInitData } | { ok: false; error: string }> {
  if (!initData || typeof initData !== 'string') {
    return { ok: false, error: 'Missing Telegram initData' };
  }
  if (!botToken) {
    return { ok: false, error: 'Server TG_BOT_TOKEN is not configured' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    return { ok: false, error: 'Missing initData hash signature' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate <= 0) {
    return { ok: false, error: 'Invalid auth_date in initData' };
  }
  if (maxAgeSec > 0 && nowSec - authDate > maxAgeSec) {
    return { ok: false, error: 'Telegram session expired. Please reopen the Mini App.' };
  }
  if (authDate - nowSec > 300) {
    return { ok: false, error: 'Invalid future auth_date' };
  }

  params.delete('hash');
  const sortedEntries: string[] = [];
  const keys = Array.from(params.keys()).sort();
  for (const key of keys) {
    sortedEntries.push(`${key}=${params.get(key) ?? ''}`);
  }
  const dataCheckString = sortedEntries.join('\n');

  const secretKey = await hmacSha256(encoder.encode('WebAppData'), botToken);
  const computedHash = bytesToHex(await hmacSha256(secretKey, dataCheckString));

  if (!timingSafeEqualStr(computedHash.toLowerCase(), hash.toLowerCase())) {
    return { ok: false, error: 'Invalid Telegram signature' };
  }

  const rawUser = params.get('user');
  if (!rawUser) {
    return { ok: false, error: 'Missing user object in initData' };
  }

  try {
    const parsedUser = JSON.parse(rawUser);
    const tgId = Number(parsedUser?.id);
    if (!Number.isInteger(tgId) || tgId <= 0) {
      return { ok: false, error: 'Invalid Telegram user ID' };
    }
    return {
      ok: true,
      data: {
        user: {
          id: tgId,
          first_name: String(parsedUser.first_name || 'Player').slice(0, 128),
          last_name: parsedUser.last_name ? String(parsedUser.last_name).slice(0, 128) : undefined,
          username: parsedUser.username ? String(parsedUser.username).slice(0, 128) : undefined
        },
        startParam: params.get('start_param') || null,
        authDate
      }
    };
  } catch {
    return { ok: false, error: 'Malformed user JSON in initData' };
  }
}
