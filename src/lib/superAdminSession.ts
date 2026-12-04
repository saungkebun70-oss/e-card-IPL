export const SUPERADMIN_PRIMARY_PATH = '/superadmin';
export const SUPERADMIN_CONSOLE_PATH = '/superadmin-console';
export const SUPERADMIN_ROUTE_EVENT = 'saungkebun-superadmin-route-change';
export const SUPERADMIN_SESSION_EVENT = 'saungkebun-superadmin-session-change';

const SESSION_STORAGE_KEY = 'saungkebun_superadmin_session_v1';
const SESSION_KEY_MATERIAL_KEY = 'saungkebun_superadmin_key_v1';

interface EncryptedSessionEnvelope {
  v: 1;
  iv: string;
  ct: string;
  expiresAt: string;
}

export interface DecryptedSuperAdminSession {
  token: string;
  expiresAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

async function getOrCreateSessionCryptoKey(createIfMissing: boolean): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    let rawB64 = window.sessionStorage.getItem(SESSION_KEY_MATERIAL_KEY);
    if (!rawB64) {
      if (!createIfMissing) return null;
      const randomKey = window.crypto.getRandomValues(new Uint8Array(32));
      rawB64 = bytesToBase64(randomKey);
      window.sessionStorage.setItem(SESSION_KEY_MATERIAL_KEY, rawB64);
    }
    const rawBytes = base64ToBytes(rawB64);
    const keyHash = await window.crypto.subtle.digest('SHA-256', toArrayBuffer(rawBytes));
    return await window.crypto.subtle.importKey(
      'raw',
      keyHash,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } catch {
    return null;
  }
}

export function notifySuperAdminSessionChange(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SUPERADMIN_SESSION_EVENT));
}

export async function saveEncryptedSuperAdminSession(
  token: string,
  expiresAt?: string
): Promise<boolean> {
  if (typeof window === 'undefined' || !token.trim()) return false;
  const resolvedExpiresAt =
    expiresAt && Number.isFinite(Date.parse(expiresAt))
      ? expiresAt
      : new Date(Date.now() + 60 * 60 * 1000).toISOString();

  try {
    const cryptoKey = await getOrCreateSessionCryptoKey(true);
    if (!cryptoKey || !window.crypto?.subtle) return false;

    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(
      JSON.stringify({
        token: token.trim(),
        expiresAt: resolvedExpiresAt,
      })
    );
    const encrypted = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      cryptoKey,
      toArrayBuffer(plaintext)
    );

    const envelope: EncryptedSessionEnvelope = {
      v: 1,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(encrypted)),
      expiresAt: resolvedExpiresAt,
    };
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(envelope));
    notifySuperAdminSessionChange();
    return true;
  } catch {
    return false;
  }
}

export async function loadEncryptedSuperAdminSession(): Promise<DecryptedSuperAdminSession | null> {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const envelope = JSON.parse(raw) as Partial<EncryptedSessionEnvelope>;
    if (!envelope || envelope.v !== 1 || !envelope.iv || !envelope.ct) {
      clearSuperAdminSession();
      return null;
    }
    if (envelope.expiresAt) {
      const expMs = Date.parse(envelope.expiresAt);
      if (Number.isFinite(expMs) && expMs <= Date.now()) {
        clearSuperAdminSession();
        return null;
      }
    }

    const cryptoKey = await getOrCreateSessionCryptoKey(false);
    if (!cryptoKey || !window.crypto?.subtle) {
      clearSuperAdminSession();
      return null;
    }

    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      cryptoKey,
      toArrayBuffer(ct)
    );
    const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as Partial<DecryptedSuperAdminSession>;
    if (!parsed.token || typeof parsed.token !== 'string') {
      clearSuperAdminSession();
      return null;
    }
    const expMs = parsed.expiresAt ? Date.parse(parsed.expiresAt) : NaN;
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      clearSuperAdminSession();
      return null;
    }

    return {
      token: parsed.token,
      expiresAt: parsed.expiresAt || envelope.expiresAt || new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
  } catch {
    clearSuperAdminSession();
    return null;
  }
}

export function hasStoredSuperAdminSession(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.sessionStorage.getItem(SESSION_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function clearSuperAdminSession(options?: { silent?: boolean }): void {
  if (typeof window === 'undefined') return;
  let hadSession = false;
  try {
    hadSession = Boolean(
      window.sessionStorage.getItem(SESSION_STORAGE_KEY) ||
        window.sessionStorage.getItem(SESSION_KEY_MATERIAL_KEY)
    );
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    window.sessionStorage.removeItem(SESSION_KEY_MATERIAL_KEY);
  } catch {
    // Abaikan jika sessionStorage dibatasi
  }
  if (hadSession && !options?.silent) {
    notifySuperAdminSessionChange();
  }
}

const SUPERADMIN_PATHS = [SUPERADMIN_PRIMARY_PATH, SUPERADMIN_CONSOLE_PATH] as const;

export function isSuperAdminConsoleRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const normalizedPath = (window.location.pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  if (
    SUPERADMIN_PATHS.some(
      (base) => normalizedPath === base || normalizedPath.startsWith(`${base}/`)
    )
  ) {
    return true;
  }

  const normalizedHash = (window.location.hash || '')
    .replace(/^#/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (
    SUPERADMIN_PATHS.some(
      (base) => normalizedHash === base || normalizedHash.startsWith(`${base}/`)
    )
  ) {
    return true;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if ((params.get('mode') || '').trim().toLowerCase() === 'superadmin') {
      return true;
    }
  } catch {
    // Abaikan jika URLSearchParams tidak tersedia
  }
  return false;
}

export function navigateToSuperAdminConsole(options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  try {
    const normalizedPath = (window.location.pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
    const targetUrl =
      normalizedPath === SUPERADMIN_CONSOLE_PATH
        ? SUPERADMIN_CONSOLE_PATH
        : SUPERADMIN_PRIMARY_PATH;
    if (window.location.pathname !== targetUrl || window.location.search.includes('mode=')) {
      if (options?.replace) {
        window.history.replaceState({}, '', targetUrl);
      } else {
        window.history.pushState({}, '', targetUrl);
      }
    }
  } catch {
    // Abaikan jika history API dibatasi
  }
  window.dispatchEvent(new CustomEvent(SUPERADMIN_ROUTE_EVENT));
}

export function navigateOutOfSuperAdminConsole(
  targetPath = '/',
  options?: { replace?: boolean }
): void {
  if (typeof window === 'undefined') return;
  try {
    const cleanTarget = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
    if (options?.replace) {
      window.history.replaceState({}, '', cleanTarget);
    } else {
      window.history.pushState({}, '', cleanTarget);
    }
  } catch {
    // Abaikan jika history API dibatasi
  }
  window.dispatchEvent(new CustomEvent(SUPERADMIN_ROUTE_EVENT));
}
