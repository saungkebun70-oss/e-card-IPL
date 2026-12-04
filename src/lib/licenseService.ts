import { getSupabaseProbeClient, isSupabaseConfigured } from './supabase';

export const LICENSE_STORAGE_KEY = 'saungkebun_active_license_v1';

export interface ActiveLicenseRecord {
  status: 'active';
  licenseKeyMasked: string;
  keyHash: string;
  holderName: string;
  activatedAt: string;
  expiresAt: string | null;
  source: 'localStorage' | 'database';
}

export interface LicenseCheckResult {
  unlocked: boolean;
  license: ActiveLicenseRecord | null;
  source: 'localStorage' | 'database' | null;
  reason?: 'missing' | 'revoked' | 'expired' | 'invalid';
  bootstrapAvailable: boolean;
}

export interface LicenseActivationResult {
  ok: boolean;
  license?: ActiveLicenseRecord;
  error?: string;
}

function safeReadStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(key);
    if (val !== null) return val;
  } catch {
    // Abaikan bila localStorage dibatasi
  }
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Abaikan bila localStorage dibatasi
  }
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Abaikan
  }
}

function safeRemoveStorage(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Abaikan
  }
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Abaikan
  }
}

export function normalizeLicenseKeyInput(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

function isTimestampExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  return Number.isFinite(parsed) && parsed <= Date.now();
}

export async function sha256HexClient(value: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toLowerCase();
  }
  throw new Error('Browser tidak mendukung kriptografi WebCrypto SHA-256.');
}

function getDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'Android Device';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iOS Device';
  return 'Desktop / Web Browser';
}

export function readStoredLicense(): ActiveLicenseRecord | null {
  try {
    const raw = safeReadStorage(LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveLicenseRecord>;
    if (
      !parsed ||
      parsed.status !== 'active' ||
      typeof parsed.keyHash !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(parsed.keyHash.trim()) ||
      typeof parsed.licenseKeyMasked !== 'string' ||
      !parsed.licenseKeyMasked.trim()
    ) {
      return null;
    }
    if (isTimestampExpired(parsed.expiresAt)) {
      safeRemoveStorage(LICENSE_STORAGE_KEY);
      return null;
    }
    return {
      status: 'active',
      licenseKeyMasked: parsed.licenseKeyMasked.trim(),
      keyHash: parsed.keyHash.trim().toLowerCase(),
      holderName:
        typeof parsed.holderName === 'string' && parsed.holderName.trim()
          ? parsed.holderName.trim()
          : 'Perumahan Saung Kebun',
      activatedAt:
        typeof parsed.activatedAt === 'string' && parsed.activatedAt
          ? parsed.activatedAt
          : new Date().toISOString(),
      expiresAt: typeof parsed.expiresAt === 'string' ? parsed.expiresAt : null,
      source: parsed.source === 'database' ? 'database' : 'localStorage',
    };
  } catch {
    return null;
  }
}

export function saveStoredLicense(record: ActiveLicenseRecord): void {
  safeWriteStorage(LICENSE_STORAGE_KEY, JSON.stringify(record));
}

export function clearStoredLicense(): void {
  safeRemoveStorage(LICENSE_STORAGE_KEY);
}

interface RemoteLicenseStatusResponse {
  reachable: boolean;
  hasActiveDatabaseLicense: boolean;
  matchedStatus: 'active' | 'revoked' | 'expired' | 'not_found' | 'none';
  bootstrapAvailable: boolean;
  activeLicense: Omit<ActiveLicenseRecord, 'source'> | null;
}

async function fetchDatabaseLicenseStatus(keyHash?: string): Promise<RemoteLicenseStatusResponse> {
  // 1. Cek via endpoint API server (/api/license)
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const qs = keyHash ? `?keyHash=${encodeURIComponent(keyHash)}` : '';
    const res = await fetch(`/api/license${qs}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as {
        hasActiveDatabaseLicense?: boolean;
        matchedStatus?: RemoteLicenseStatusResponse['matchedStatus'];
        bootstrapAvailable?: boolean;
        activeLicense?: Omit<ActiveLicenseRecord, 'source'> | null;
      };
      return {
        reachable: true,
        hasActiveDatabaseLicense: Boolean(data.hasActiveDatabaseLicense),
        matchedStatus: data.matchedStatus || 'none',
        bootstrapAvailable: Boolean(data.bootstrapAvailable),
        activeLicense: data.activeLicense || null,
      };
    }
  } catch {
    // Lanjut fallback RPC Supabase langsung (mis. pada build Capacitor native)
  }

  // 2. Fallback langsung ke Supabase RPC jika /api/license tidak terjangkau
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseProbeClient({ role: 'anon' });
    if (supabase) {
      try {
        const { data, error } = await supabase.rpc('check_active_license_status', {
          p_key_hash: keyHash || null,
        });
        if (!error && data && typeof data === 'object') {
          const payload = data as {
            hasActiveDatabaseLicense?: boolean;
            matchedStatus?: RemoteLicenseStatusResponse['matchedStatus'];
            totalLicenses?: number;
            license?: Omit<ActiveLicenseRecord, 'source'> | null;
          };
          const totalLicenses = Number(payload.totalLicenses ?? 0);
          return {
            reachable: true,
            hasActiveDatabaseLicense: Boolean(payload.hasActiveDatabaseLicense),
            matchedStatus: payload.matchedStatus || 'none',
            bootstrapAvailable: totalLicenses === 0,
            activeLicense: payload.license || null,
          };
        }
      } catch {
        // Abaikan jika Supabase sedang offline atau tabel belum dimigrasi
      }
    }
  }

  return {
    reachable: false,
    hasActiveDatabaseLicense: false,
    matchedStatus: 'none',
    bootstrapAvailable: false,
    activeLicense: null,
  };
}

export async function checkLicenseAccess(): Promise<LicenseCheckResult> {
  const stored = readStoredLicense();
  const remote = await fetchDatabaseLicenseStatus(stored?.keyHash);

  if (remote.reachable) {
    if (remote.matchedStatus === 'revoked') {
      clearStoredLicense();
      return {
        unlocked: false,
        license: null,
        source: null,
        reason: 'revoked',
        bootstrapAvailable: remote.bootstrapAvailable,
      };
    }

    if (remote.matchedStatus === 'expired') {
      clearStoredLicense();
      return {
        unlocked: false,
        license: null,
        source: null,
        reason: 'expired',
        bootstrapAvailable: remote.bootstrapAvailable,
      };
    }

    if (remote.hasActiveDatabaseLicense && remote.activeLicense) {
      const synced: ActiveLicenseRecord = {
        ...remote.activeLicense,
        status: 'active',
        source: 'database',
      };
      saveStoredLicense(synced);
      return {
        unlocked: true,
        license: synced,
        source: 'database',
        bootstrapAvailable: false,
      };
    }

    if (stored && remote.matchedStatus === 'none' && !remote.bootstrapAvailable) {
      return {
        unlocked: true,
        license: stored,
        source: 'localStorage',
        bootstrapAvailable: false,
      };
    }

    if (stored && remote.matchedStatus === 'not_found') {
      clearStoredLicense();
    }

    return {
      unlocked: false,
      license: null,
      source: null,
      reason: 'missing',
      bootstrapAvailable: remote.bootstrapAvailable,
    };
  }

  if (stored) {
    return {
      unlocked: true,
      license: stored,
      source: 'localStorage',
      bootstrapAvailable: false,
    };
  }

  return {
    unlocked: false,
    license: null,
    source: null,
    reason: 'missing',
    bootstrapAvailable: false,
  };
}

export async function verifyAndActivateLicense(
  rawLicenseKey: string,
  holderName?: string
): Promise<LicenseActivationResult> {
  const normalized = normalizeLicenseKeyInput(rawLicenseKey);
  if (normalized.length < 8 || normalized.length > 128) {
    return {
      ok: false,
      error: 'Format license key minimal 8 karakter dan maksimal 128 karakter.',
    };
  }

  const deviceLabel = getDeviceLabel();

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'verify',
        licenseKey: normalized,
        holderName: holderName?.trim() || undefined,
        deviceLabel,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      license?: Omit<ActiveLicenseRecord, 'source'>;
    };

    if (res.ok && payload.ok && payload.license) {
      const saved: ActiveLicenseRecord = {
        ...payload.license,
        status: 'active',
        source: 'database',
      };
      saveStoredLicense(saved);
      return { ok: true, license: saved };
    }

    if (res.status >= 400 && res.status < 500) {
      return {
        ok: false,
        error: payload.error || 'License key tidak valid atau tidak terdaftar.',
      };
    }
  } catch {
    // Lanjut fallback Supabase RPC langsung bila /api/license tidak terjangkau
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseProbeClient({ role: 'anon' });
    if (supabase) {
      try {
        const keyHash = await sha256HexClient(normalized);
        const { data, error } = await supabase.rpc('verify_and_activate_license', {
          p_key_hash: keyHash,
          p_device_label: deviceLabel,
        });
        if (!error && data && typeof data === 'object') {
          const payload = data as {
            ok?: boolean;
            error?: string;
            license?: Omit<ActiveLicenseRecord, 'source'>;
          };
          if (payload.ok && payload.license) {
            const saved: ActiveLicenseRecord = {
              ...payload.license,
              status: 'active',
              source: 'database',
            };
            saveStoredLicense(saved);
            return { ok: true, license: saved };
          }
          return {
            ok: false,
            error: payload.error || 'License key tidak valid atau tidak terdaftar.',
          };
        }
      } catch {
        // Fallback error di bawah
      }
    }
  }

  return {
    ok: false,
    error: 'Tidak dapat memverifikasi license key ke server. Periksa koneksi internet Anda.',
  };
}

export async function registerInitialLicenseKey(
  rawLicenseKey: string,
  holderName?: string
): Promise<LicenseActivationResult> {
  const normalized = normalizeLicenseKeyInput(rawLicenseKey);
  if (normalized.length < 8 || normalized.length > 128) {
    return {
      ok: false,
      error: 'Format license key minimal 8 karakter dan maksimal 128 karakter.',
    };
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'bootstrap',
        licenseKey: normalized,
        holderName: holderName?.trim() || 'Perumahan Saung Kebun',
        deviceLabel: getDeviceLabel(),
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      license?: Omit<ActiveLicenseRecord, 'source'>;
    };

    if (res.ok && payload.ok && payload.license) {
      const saved: ActiveLicenseRecord = {
        ...payload.license,
        status: 'active',
        source: 'database',
      };
      saveStoredLicense(saved);
      return { ok: true, license: saved };
    }

    return {
      ok: false,
      error: payload.error || 'Gagal mendaftarkan license key awal.',
    };
  } catch {
    return {
      ok: false,
      error: 'Gagal menghubungi server untuk mendaftarkan license key awal.',
    };
  }
}

export async function deactivateLicense(
  callerRole: 'admin' | 'warga' | 'petugas' = 'admin'
): Promise<{ ok: boolean; error?: string }> {
  const stored = readStoredLicense();
  clearStoredLicense();

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-role': callerRole,
      },
      body: JSON.stringify({
        action: 'deactivate',
        keyHash: stored?.keyHash || undefined,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: payload.error || 'Gagal menonaktifkan lisensi di server.' };
    }
  } catch {
    // Tetap kembalikan sukses untuk penyimpanan lokal bila offline
  }

  return { ok: true };
}
