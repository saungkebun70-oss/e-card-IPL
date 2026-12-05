import { getSupabaseProbeClient, isSupabaseConfigured } from './supabase';

export const LICENSE_STORAGE_KEY = 'saungkebun_active_license_v1';
export const REMOTE_CONTROL_STORAGE_KEY = 'saungkebun_remote_app_control_v1';
export const SYSTEM_CONFIG_STORAGE_KEY = 'saungkebun_app_system_config_v1';

export type AppMode = 'pro' | 'trial' | 'dev';

export interface AppSystemConfig {
  app_mode: AppMode;
  is_locked: boolean;
  lock_message: string | null;
  trial_expires_at: string | null;
  active_license_key: string | null;
  updated_at: string | null;
}

export interface ActiveLicenseRecord {
  status: 'active';
  licenseKeyMasked: string;
  keyHash: string;
  holderName: string;
  activatedAt: string;
  expiresAt: string | null;
  source: 'localStorage' | 'database';
}

export interface RemoteAppStatus {
  appEnabled: boolean;
  disabledMessage: string | null;
  updatedAt: string | null;
}

export interface LicenseCheckResult {
  unlocked: boolean;
  license: ActiveLicenseRecord | null;
  source: 'localStorage' | 'database' | null;
  reason?: 'missing' | 'revoked' | 'expired' | 'invalid';
  bootstrapAvailable: boolean;
  developerKeyConfigured: boolean;
  systemConfig: AppSystemConfig;
  remoteAppEnabled: boolean;
  remoteDisabledMessage: string | null;
  remoteControlUpdatedAt: string | null;
}

export interface LicenseActivationResult {
  ok: boolean;
  license?: ActiveLicenseRecord;
  systemConfig?: AppSystemConfig;
  activationTier?: 'pro_lifetime' | 'timed';
  error?: string;
}

export interface DeveloperLicenseRecord {
  licenseKeyHash: string;
  licenseKeyMasked: string;
  holderName: string;
  status: 'active' | 'revoked' | 'expired';
  deviceLabel?: string | null;
  activatedAt: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeveloperControlSnapshot {
  developerKeyConfigured: boolean;
  supabaseServiceRoleConfigured?: boolean;
  supabaseKeyDiagnostic?: string;
  systemConfig: AppSystemConfig;
  remoteAppEnabled: boolean;
  remoteDisabledMessage: string | null;
  remoteControlUpdatedAt: string | null;
  edition: 'pro' | 'trial';
  activeLicense: Omit<ActiveLicenseRecord, 'source'> | null;
  totalLicenses?: number;
  licenses: DeveloperLicenseRecord[];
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

export const DEFAULT_SYSTEM_CONFIG: AppSystemConfig = {
  app_mode: 'trial',
  is_locked: false,
  lock_message:
    'Akses aplikasi sedang dikunci. Masukkan key aktivasi dari developer untuk membuka akses.',
  trial_expires_at: null,
  active_license_key: null,
  updated_at: null,
};

export function sanitizeSystemConfigClient(
  raw: unknown,
  fallback: AppSystemConfig = DEFAULT_SYSTEM_CONFIG
): AppSystemConfig {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Partial<AppSystemConfig>;
  const mode =
    obj.app_mode === 'pro' || obj.app_mode === 'trial' || obj.app_mode === 'dev'
      ? obj.app_mode
      : fallback.app_mode;
  return {
    app_mode: mode,
    is_locked: typeof obj.is_locked === 'boolean' ? obj.is_locked : mode === 'dev',
    lock_message:
      typeof obj.lock_message === 'string' && obj.lock_message.trim()
        ? obj.lock_message.trim()
        : obj.lock_message === null
          ? null
          : fallback.lock_message,
    trial_expires_at:
      obj.trial_expires_at === null
        ? null
        : typeof obj.trial_expires_at === 'string' && obj.trial_expires_at.trim()
          ? obj.trial_expires_at.trim()
          : fallback.trial_expires_at,
    active_license_key:
      obj.active_license_key === null
        ? null
        : typeof obj.active_license_key === 'string' && obj.active_license_key.trim()
          ? obj.active_license_key.trim()
          : fallback.active_license_key,
    updated_at:
      typeof obj.updated_at === 'string' && obj.updated_at.trim()
        ? obj.updated_at.trim()
        : fallback.updated_at,
  };
}

export function isTrialConfigExpired(config: AppSystemConfig): boolean {
  if (config.app_mode !== 'trial' || !config.trial_expires_at) return false;
  return isTimestampExpired(config.trial_expires_at);
}

export function readStoredSystemConfig(): AppSystemConfig {
  try {
    const raw = safeReadStorage(SYSTEM_CONFIG_STORAGE_KEY);
    if (!raw) {
      const legacyRemote = readStoredRemoteControl();
      if (!legacyRemote.appEnabled) {
        return {
          ...DEFAULT_SYSTEM_CONFIG,
          app_mode: 'dev',
          is_locked: true,
          lock_message: legacyRemote.disabledMessage || DEFAULT_SYSTEM_CONFIG.lock_message,
          updated_at: legacyRemote.updatedAt,
        };
      }
      return DEFAULT_SYSTEM_CONFIG;
    }
    return sanitizeSystemConfigClient(JSON.parse(raw), DEFAULT_SYSTEM_CONFIG);
  } catch {
    return DEFAULT_SYSTEM_CONFIG;
  }
}

export function saveStoredSystemConfig(config: AppSystemConfig): void {
  const sanitized = sanitizeSystemConfigClient(config, DEFAULT_SYSTEM_CONFIG);
  safeWriteStorage(SYSTEM_CONFIG_STORAGE_KEY, JSON.stringify(sanitized));
  const blocked =
    sanitized.app_mode === 'dev' || sanitized.is_locked || isTrialConfigExpired(sanitized);
  saveStoredRemoteControl({
    appEnabled: !blocked,
    disabledMessage: sanitized.lock_message,
    updatedAt: sanitized.updated_at,
  });
}

export function readStoredRemoteControl(): RemoteAppStatus {
  try {
    const raw = safeReadStorage(REMOTE_CONTROL_STORAGE_KEY);
    if (!raw) {
      return { appEnabled: true, disabledMessage: null, updatedAt: null };
    }
    const parsed = JSON.parse(raw) as Partial<RemoteAppStatus>;
    return {
      appEnabled: typeof parsed.appEnabled === 'boolean' ? parsed.appEnabled : true,
      disabledMessage:
        typeof parsed.disabledMessage === 'string' && parsed.disabledMessage.trim()
          ? parsed.disabledMessage.trim()
          : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return { appEnabled: true, disabledMessage: null, updatedAt: null };
  }
}

export function saveStoredRemoteControl(status: RemoteAppStatus): void {
  safeWriteStorage(REMOTE_CONTROL_STORAGE_KEY, JSON.stringify(status));
}

interface RemoteLicenseStatusResponse {
  reachable: boolean;
  hasActiveDatabaseLicense: boolean;
  matchedStatus: 'active' | 'revoked' | 'expired' | 'not_found' | 'none';
  bootstrapAvailable: boolean;
  developerKeyConfigured: boolean;
  systemConfig: AppSystemConfig;
  remoteAppEnabled: boolean;
  remoteDisabledMessage: string | null;
  remoteControlUpdatedAt: string | null;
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
        developerKeyConfigured?: boolean;
        systemConfig?: AppSystemConfig;
        remoteAppEnabled?: boolean;
        remoteDisabledMessage?: string | null;
        remoteControlUpdatedAt?: string | null;
        activeLicense?: Omit<ActiveLicenseRecord, 'source'> | null;
      };
      const remoteAppEnabled =
        typeof data.remoteAppEnabled === 'boolean' ? data.remoteAppEnabled : true;
      const remoteDisabledMessage =
        typeof data.remoteDisabledMessage === 'string' && data.remoteDisabledMessage.trim()
          ? data.remoteDisabledMessage.trim()
          : null;
      const remoteControlUpdatedAt =
        typeof data.remoteControlUpdatedAt === 'string' ? data.remoteControlUpdatedAt : null;

      const systemConfig = data.systemConfig
        ? sanitizeSystemConfigClient(data.systemConfig, DEFAULT_SYSTEM_CONFIG)
        : sanitizeSystemConfigClient(
            {
              app_mode: !remoteAppEnabled
                ? 'dev'
                : data.hasActiveDatabaseLicense
                  ? 'pro'
                  : 'trial',
              is_locked: !remoteAppEnabled,
              lock_message: remoteDisabledMessage,
              updated_at: remoteControlUpdatedAt,
            },
            DEFAULT_SYSTEM_CONFIG
          );

      saveStoredSystemConfig(systemConfig);

      return {
        reachable: true,
        hasActiveDatabaseLicense: Boolean(data.hasActiveDatabaseLicense),
        matchedStatus: data.matchedStatus || 'none',
        bootstrapAvailable: Boolean(data.bootstrapAvailable),
        developerKeyConfigured: Boolean(data.developerKeyConfigured),
        systemConfig,
        remoteAppEnabled,
        remoteDisabledMessage,
        remoteControlUpdatedAt,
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
        const [{ data, error }, remoteRpc, sysConfigRpc] = await Promise.all([
          supabase.rpc('check_active_license_status', {
            p_key_hash: keyHash || null,
          }),
          supabase.rpc('get_remote_app_status'),
          supabase.rpc('get_app_system_config'),
        ]);

        const cached = readStoredSystemConfig();
        let systemConfig = cached;
        let explicitRemoteEnabled: boolean | null = null;
        let explicitRemoteMessage: string | null = null;

        if (!remoteRpc.error && remoteRpc.data && typeof remoteRpc.data === 'object') {
          const remotePayload = remoteRpc.data as Partial<AppSystemConfig> & {
            appEnabled?: boolean;
            disabledMessage?: string | null;
            lockMessage?: string | null;
            updatedAt?: string | null;
          };
          if (typeof remotePayload.appEnabled === 'boolean') {
            explicitRemoteEnabled = remotePayload.appEnabled;
          }
          const rawRemoteMsg =
            typeof remotePayload.disabledMessage === 'string' && remotePayload.disabledMessage.trim()
              ? remotePayload.disabledMessage.trim()
              : typeof remotePayload.lockMessage === 'string' && remotePayload.lockMessage.trim()
                ? remotePayload.lockMessage.trim()
                : typeof remotePayload.lock_message === 'string' && remotePayload.lock_message.trim()
                  ? remotePayload.lock_message.trim()
                  : null;
          explicitRemoteMessage = rawRemoteMsg;

          if (
            typeof remotePayload.app_mode === 'string' ||
            typeof remotePayload.is_locked === 'boolean'
          ) {
            systemConfig = sanitizeSystemConfigClient(
              {
                ...remotePayload,
                lock_message:
                  remotePayload.lock_message !== undefined
                    ? remotePayload.lock_message
                    : rawRemoteMsg,
                updated_at: remotePayload.updated_at ?? remotePayload.updatedAt ?? cached.updated_at,
              },
              cached
            );
          } else {
            const appEnabled = explicitRemoteEnabled ?? true;
            systemConfig = sanitizeSystemConfigClient(
              {
                app_mode: appEnabled ? cached.app_mode : 'dev',
                is_locked: !appEnabled,
                lock_message: rawRemoteMsg ?? cached.lock_message,
                updated_at: remotePayload.updatedAt ?? cached.updated_at,
              },
              cached
            );
          }
        } else if (!sysConfigRpc.error && sysConfigRpc.data && typeof sysConfigRpc.data === 'object') {
          systemConfig = sanitizeSystemConfigClient(sysConfigRpc.data, cached);
        }

        // Jika get_remote_app_status() masih versi lama tanpa app_mode, perkaya dengan get_app_system_config()
        if (
          !sysConfigRpc.error &&
          sysConfigRpc.data &&
          typeof sysConfigRpc.data === 'object' &&
          (!remoteRpc.data ||
            typeof (remoteRpc.data as Partial<AppSystemConfig>).app_mode !== 'string')
        ) {
          systemConfig = sanitizeSystemConfigClient(sysConfigRpc.data, systemConfig);
        }

        saveStoredSystemConfig(systemConfig);
        const computedBlocked =
          systemConfig.app_mode === 'dev' ||
          systemConfig.is_locked ||
          isTrialConfigExpired(systemConfig);
        const remoteAppEnabled =
          explicitRemoteEnabled !== null ? explicitRemoteEnabled && !computedBlocked : !computedBlocked;
        const remoteDisabledMessage = explicitRemoteMessage ?? systemConfig.lock_message;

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
            developerKeyConfigured: false,
            systemConfig,
            remoteAppEnabled,
            remoteDisabledMessage,
            remoteControlUpdatedAt: systemConfig.updated_at,
            activeLicense: payload.license || null,
          };
        }

        if (!remoteRpc.error || !sysConfigRpc.error) {
          return {
            reachable: true,
            hasActiveDatabaseLicense: systemConfig.app_mode === 'pro',
            matchedStatus: 'none',
            bootstrapAvailable: false,
            developerKeyConfigured: false,
            systemConfig,
            remoteAppEnabled,
            remoteDisabledMessage,
            remoteControlUpdatedAt: systemConfig.updated_at,
            activeLicense: null,
          };
        }
      } catch {
        // Abaikan jika Supabase sedang offline atau tabel belum dimigrasi
      }
    }
  }

  const cachedConfig = readStoredSystemConfig();
  const cachedBlocked =
    cachedConfig.app_mode === 'dev' ||
    cachedConfig.is_locked ||
    isTrialConfigExpired(cachedConfig);
  return {
    reachable: false,
    hasActiveDatabaseLicense: cachedConfig.app_mode === 'pro',
    matchedStatus: 'none',
    bootstrapAvailable: false,
    developerKeyConfigured: false,
    systemConfig: cachedConfig,
    remoteAppEnabled: !cachedBlocked,
    remoteDisabledMessage: cachedConfig.lock_message,
    remoteControlUpdatedAt: cachedConfig.updated_at,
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
        developerKeyConfigured: remote.developerKeyConfigured,
        systemConfig: remote.systemConfig,
        remoteAppEnabled: remote.remoteAppEnabled,
        remoteDisabledMessage: remote.remoteDisabledMessage,
        remoteControlUpdatedAt: remote.remoteControlUpdatedAt,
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
        developerKeyConfigured: remote.developerKeyConfigured,
        systemConfig: remote.systemConfig,
        remoteAppEnabled: remote.remoteAppEnabled,
        remoteDisabledMessage: remote.remoteDisabledMessage,
        remoteControlUpdatedAt: remote.remoteControlUpdatedAt,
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
        developerKeyConfigured: remote.developerKeyConfigured,
        systemConfig: remote.systemConfig,
        remoteAppEnabled: remote.remoteAppEnabled,
        remoteDisabledMessage: remote.remoteDisabledMessage,
        remoteControlUpdatedAt: remote.remoteControlUpdatedAt,
      };
    }

    if (stored && (remote.matchedStatus === 'not_found' || remote.matchedStatus === 'none')) {
      clearStoredLicense();
    }

    return {
      unlocked: remote.systemConfig.app_mode === 'pro' && !remote.systemConfig.is_locked,
      license: null,
      source: null,
      reason: 'missing',
      bootstrapAvailable: remote.bootstrapAvailable,
      developerKeyConfigured: remote.developerKeyConfigured,
      systemConfig: remote.systemConfig,
      remoteAppEnabled: remote.remoteAppEnabled,
      remoteDisabledMessage: remote.remoteDisabledMessage,
      remoteControlUpdatedAt: remote.remoteControlUpdatedAt,
    };
  }

  if (stored) {
    return {
      unlocked: true,
      license: stored,
      source: 'localStorage',
      bootstrapAvailable: false,
      developerKeyConfigured: false,
      systemConfig: remote.systemConfig,
      remoteAppEnabled: remote.remoteAppEnabled,
      remoteDisabledMessage: remote.remoteDisabledMessage,
      remoteControlUpdatedAt: remote.remoteControlUpdatedAt,
    };
  }

  return {
    unlocked: remote.systemConfig.app_mode === 'pro' && !remote.systemConfig.is_locked,
    license: null,
    source: null,
    reason: 'missing',
    bootstrapAvailable: false,
    developerKeyConfigured: false,
    systemConfig: remote.systemConfig,
    remoteAppEnabled: remote.remoteAppEnabled,
    remoteDisabledMessage: remote.remoteDisabledMessage,
    remoteControlUpdatedAt: remote.remoteControlUpdatedAt,
  };
}

export async function verifyAndActivateLicense(
  rawLicenseKey: string,
  holderName?: string
): Promise<LicenseActivationResult> {
  const normalized = normalizeLicenseKeyInput(rawLicenseKey);
  if (normalized.length < 6 || normalized.length > 128) {
    return {
      ok: false,
      error: 'Format license key minimal 6 karakter dan maksimal 128 karakter.',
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
      systemConfig?: AppSystemConfig;
      activationTier?: 'pro_lifetime' | 'timed';
    };

    if (res.ok && payload.ok && payload.license) {
      const saved: ActiveLicenseRecord = {
        ...payload.license,
        status: 'active',
        source: 'database',
      };
      saveStoredLicense(saved);
      const nextSystemConfig = payload.systemConfig
        ? sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
        : sanitizeSystemConfigClient(
            {
              app_mode: saved.expiresAt ? 'trial' : 'pro',
              is_locked: false,
              trial_expires_at: saved.expiresAt || null,
              active_license_key: saved.licenseKeyMasked,
              updated_at: new Date().toISOString(),
            },
            readStoredSystemConfig()
          );
      saveStoredSystemConfig(nextSystemConfig);
      notifyRemoteControlBroadcast();
      return {
        ok: true,
        license: saved,
        systemConfig: nextSystemConfig,
        activationTier:
          payload.activationTier || (saved.expiresAt ? 'timed' : 'pro_lifetime'),
      };
    }

    if (res.status >= 400 && res.status < 500) {
      return {
        ok: false,
        error: payload.error || 'Key aktivasi tidak valid atau tidak terdaftar.',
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
  if (normalized.length < 6 || normalized.length > 128) {
    return {
      ok: false,
      error: 'Format license key minimal 6 karakter dan maksimal 128 karakter.',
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

export async function authenticateDeveloperMasterKey(masterKey: string): Promise<{
  ok: boolean;
  token?: string;
  expiresAt?: string;
  snapshot?: DeveloperControlSnapshot;
  error?: string;
}> {
  const trimmed = masterKey.trim();
  if (!trimmed) {
    return { ok: false, error: 'Masukkan kode DEVELOPER_MASTER_KEY terlebih dahulu.' };
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'dev_auth',
        masterKey: trimmed,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      token?: string;
      expiresAt?: string;
      developerKeyConfigured?: boolean;
      supabaseServiceRoleConfigured?: boolean;
      supabaseKeyDiagnostic?: string;
      systemConfig?: AppSystemConfig;
      remoteAppEnabled?: boolean;
      remoteDisabledMessage?: string | null;
      remoteControlUpdatedAt?: string | null;
      edition?: 'pro' | 'trial';
      activeLicense?: Omit<ActiveLicenseRecord, 'source'> | null;
      totalLicenses?: number;
      licenses?: DeveloperLicenseRecord[];
      error?: string;
    };

    if (!res.ok || !payload.ok || !payload.token) {
      return {
        ok: false,
        error: payload.error || 'Kode DEVELOPER_MASTER_KEY tidak valid.',
      };
    }

    const systemConfig = payload.systemConfig
      ? sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
      : readStoredSystemConfig();
    saveStoredSystemConfig(systemConfig);

    return {
      ok: true,
      token: payload.token,
      expiresAt: payload.expiresAt,
      snapshot: {
        developerKeyConfigured: Boolean(payload.developerKeyConfigured),
        supabaseServiceRoleConfigured: payload.supabaseServiceRoleConfigured,
        supabaseKeyDiagnostic: payload.supabaseKeyDiagnostic,
        systemConfig,
        remoteAppEnabled:
          typeof payload.remoteAppEnabled === 'boolean' ? payload.remoteAppEnabled : true,
        remoteDisabledMessage: payload.remoteDisabledMessage ?? null,
        remoteControlUpdatedAt: payload.remoteControlUpdatedAt ?? null,
        edition: systemConfig.app_mode === 'pro' ? 'pro' : 'trial',
        activeLicense: payload.activeLicense ?? null,
        totalLicenses: payload.totalLicenses,
        licenses: Array.isArray(payload.licenses) ? payload.licenses : [],
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Tidak dapat terhubung ke server untuk memverifikasi DEVELOPER_MASTER_KEY.',
    };
  }
}

export async function fetchDeveloperControlStatus(
  devToken: string,
  timeoutMs = 7000
): Promise<{
  ok: boolean;
  snapshot?: DeveloperControlSnapshot;
  unauthorized?: boolean;
  timedOut?: boolean;
  error?: string;
}> {
  const controller = new AbortController();
  let didTimeout = false;
  const timer = window.setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({ action: 'dev_status' }),
      signal: controller.signal,
    });

    const payload = (await res.json().catch(() => ({}))) as Partial<DeveloperControlSnapshot> & {
      ok?: boolean;
      error?: string;
    };

    if (!res.ok || !payload.ok) {
      const unauthorized = res.status === 401 || res.status === 403;
      return {
        ok: false,
        unauthorized,
        error:
          payload.error ||
          (unauthorized
            ? 'Sesi Super Admin tidak valid atau telah berakhir.'
            : 'Gagal memverifikasi status konsol Super Admin di server.'),
      };
    }

    const systemConfig = payload.systemConfig
      ? sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
      : readStoredSystemConfig();
    saveStoredSystemConfig(systemConfig);

    return {
      ok: true,
      snapshot: {
        developerKeyConfigured: Boolean(payload.developerKeyConfigured),
        supabaseServiceRoleConfigured: payload.supabaseServiceRoleConfigured,
        supabaseKeyDiagnostic: payload.supabaseKeyDiagnostic,
        systemConfig,
        remoteAppEnabled:
          typeof payload.remoteAppEnabled === 'boolean' ? payload.remoteAppEnabled : true,
        remoteDisabledMessage: payload.remoteDisabledMessage ?? null,
        remoteControlUpdatedAt: payload.remoteControlUpdatedAt ?? null,
        edition: systemConfig.app_mode === 'pro' ? 'pro' : 'trial',
        activeLicense: payload.activeLicense ?? null,
        totalLicenses: payload.totalLicenses,
        licenses: Array.isArray(payload.licenses) ? payload.licenses : [],
      },
    };
  } catch (err) {
    const isAbort = didTimeout || (err instanceof DOMException && err.name === 'AbortError');
    return {
      ok: false,
      timedOut: isAbort,
      error: isAbort
        ? 'Waktu verifikasi sesi habis (timeout). Periksa koneksi atau coba lagi.'
        : 'Koneksi ke server gagal saat memverifikasi sesi Super Admin.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function updateAppSystemConfig(
  devToken: string,
  patch: Partial<{
    app_mode: AppMode;
    is_locked: boolean;
    lock_message: string | null;
    trial_expires_at: string | null;
    active_license_key: string | null;
  }>
): Promise<{
  ok: boolean;
  systemConfig?: AppSystemConfig;
  supabaseSynced?: boolean;
  syncWarning?: string;
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        action: 'dev_set_system_config',
        ...patch,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      systemConfig?: AppSystemConfig;
      supabaseSynced?: boolean;
      syncWarning?: string;
      error?: string;
    };

    if (!res.ok || !payload.ok || !payload.systemConfig) {
      return {
        ok: false,
        error: payload.error || 'Gagal menyimpan konfigurasi mode aplikasi.',
      };
    }

    const saved = sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG);
    saveStoredSystemConfig(saved);
    notifyRemoteControlBroadcast();

    return {
      ok: true,
      systemConfig: saved,
      supabaseSynced: payload.supabaseSynced,
      syncWarning: payload.syncWarning,
    };
  } catch {
    return {
      ok: false,
      error: 'Gagal menghubungi server untuk memperbarui konfigurasi sistem.',
    };
  }
}

export async function setRemoteAppEnabled(
  devToken: string,
  enabled?: boolean,
  lockMessage?: string
): Promise<{
  ok: boolean;
  systemConfig?: AppSystemConfig;
  remoteAppEnabled?: boolean;
  remoteDisabledMessage?: string | null;
  remoteControlUpdatedAt?: string | null;
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        action: 'dev_set_app_enabled',
        ...(typeof enabled === 'boolean' ? { enabled } : {}),
        lock_message: lockMessage?.trim() || undefined,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      systemConfig?: AppSystemConfig;
      remoteAppEnabled?: boolean;
      remoteDisabledMessage?: string | null;
      remoteControlUpdatedAt?: string | null;
      error?: string;
    };

    if (!res.ok || !payload.ok) {
      return { ok: false, error: payload.error || 'Gagal memperbarui status aplikasi jarak jauh.' };
    }

    if (payload.systemConfig) {
      const saved = sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG);
      saveStoredSystemConfig(saved);
      notifyRemoteControlBroadcast();
      return {
        ok: true,
        systemConfig: saved,
        remoteAppEnabled: payload.remoteAppEnabled,
        remoteDisabledMessage: payload.remoteDisabledMessage ?? null,
        remoteControlUpdatedAt: payload.remoteControlUpdatedAt ?? null,
      };
    }

    const nextEnabled =
      typeof payload.remoteAppEnabled === 'boolean'
        ? payload.remoteAppEnabled
        : typeof enabled === 'boolean'
          ? enabled
          : true;
    const nextMsg = payload.remoteDisabledMessage ?? null;
    const nextUpdated = payload.remoteControlUpdatedAt ?? new Date().toISOString();

    saveStoredRemoteControl({
      appEnabled: nextEnabled,
      disabledMessage: nextMsg,
      updatedAt: nextUpdated,
    });
    notifyRemoteControlBroadcast();

    return {
      ok: true,
      remoteAppEnabled: nextEnabled,
      remoteDisabledMessage: nextMsg,
      remoteControlUpdatedAt: nextUpdated,
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server untuk mengubah status aplikasi.' };
  }
}

export async function createDeveloperLicenseKey(
  devToken: string,
  holderName?: string,
  customKey?: string,
  activateImmediately = false,
  options?: {
    keyType?: 'pro_lifetime' | 'timed';
    durationDays?: number;
    expiresAt?: string | null;
  }
): Promise<{
  ok: boolean;
  generatedKey?: string;
  license?: Omit<ActiveLicenseRecord, 'source'>;
  systemConfig?: AppSystemConfig;
  supabaseSynced?: boolean;
  syncWarning?: string;
  licenses?: DeveloperLicenseRecord[];
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        action: 'dev_create_key',
        holderName: holderName?.trim() || undefined,
        licenseKey: customKey?.trim() || undefined,
        activateImmediately,
        keyType: options?.keyType || 'pro_lifetime',
        durationDays: options?.durationDays,
        expiresAt: options?.expiresAt ?? undefined,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      generatedKey?: string;
      license?: Omit<ActiveLicenseRecord, 'source'>;
      systemConfig?: AppSystemConfig;
      supabaseSynced?: boolean;
      syncWarning?: string;
      licenses?: DeveloperLicenseRecord[];
      error?: string;
    };

    if (!res.ok || !payload.ok || !payload.generatedKey) {
      return { ok: false, error: payload.error || 'Gagal membuat license key baru.' };
    }

    if (payload.systemConfig) {
      saveStoredSystemConfig(
        sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
      );
    }
    notifyRemoteControlBroadcast();
    return {
      ok: true,
      generatedKey: payload.generatedKey,
      license: payload.license,
      systemConfig: payload.systemConfig,
      supabaseSynced: payload.supabaseSynced,
      syncWarning: payload.syncWarning,
      licenses: Array.isArray(payload.licenses) ? payload.licenses : [],
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server untuk membuat license key.' };
  }
}

export async function activateDeveloperLicenseKey(
  devToken: string,
  keyHash: string
): Promise<{
  ok: boolean;
  systemConfig?: AppSystemConfig;
  licenses?: DeveloperLicenseRecord[];
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        action: 'dev_activate_key',
        keyHash,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      systemConfig?: AppSystemConfig;
      licenses?: DeveloperLicenseRecord[];
      error?: string;
    };

    if (!res.ok || !payload.ok) {
      return { ok: false, error: payload.error || 'Gagal mengaktifkan license key.' };
    }

    if (payload.systemConfig) {
      saveStoredSystemConfig(
        sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
      );
    }
    notifyRemoteControlBroadcast();

    return {
      ok: true,
      systemConfig: payload.systemConfig,
      licenses: Array.isArray(payload.licenses) ? payload.licenses : [],
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server untuk mengaktifkan license key.' };
  }
}

export async function revokeDeveloperLicenseKey(
  devToken: string,
  keyHash: string
): Promise<{
  ok: boolean;
  systemConfig?: AppSystemConfig;
  licenses?: DeveloperLicenseRecord[];
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        action: 'dev_revoke_key',
        keyHash,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      systemConfig?: AppSystemConfig;
      licenses?: DeveloperLicenseRecord[];
      error?: string;
    };

    if (!res.ok || !payload.ok) {
      return { ok: false, error: payload.error || 'Gagal mencabut license key.' };
    }

    const stored = readStoredLicense();
    if (stored && stored.keyHash.toLowerCase() === keyHash.toLowerCase()) {
      clearStoredLicense();
    }
    if (payload.systemConfig) {
      saveStoredSystemConfig(
        sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
      );
    }
    notifyRemoteControlBroadcast();

    return {
      ok: true,
      systemConfig: payload.systemConfig,
      licenses: Array.isArray(payload.licenses) ? payload.licenses : [],
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server untuk mencabut license key.' };
  }
}

export async function deleteDeveloperLicenseKey(
  devToken: string,
  keyHash: string
): Promise<{
  ok: boolean;
  systemConfig?: AppSystemConfig;
  edition?: 'pro' | 'trial';
  activeLicense?: Omit<ActiveLicenseRecord, 'source'> | null;
  licenses?: DeveloperLicenseRecord[];
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        action: 'dev_delete_key',
        keyHash,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      systemConfig?: AppSystemConfig;
      edition?: 'pro' | 'trial';
      activeLicense?: Omit<ActiveLicenseRecord, 'source'> | null;
      licenses?: DeveloperLicenseRecord[];
      error?: string;
    };

    if (!res.ok || !payload.ok) {
      return { ok: false, error: payload.error || 'Gagal menghapus license key.' };
    }

    const stored = readStoredLicense();
    if (stored && stored.keyHash.toLowerCase() === keyHash.toLowerCase()) {
      clearStoredLicense();
    }
    if (payload.systemConfig) {
      saveStoredSystemConfig(
        sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
      );
    }
    notifyRemoteControlBroadcast();

    return {
      ok: true,
      systemConfig: payload.systemConfig,
      edition: payload.edition === 'pro' ? 'pro' : 'trial',
      activeLicense: payload.activeLicense ?? null,
      licenses: Array.isArray(payload.licenses) ? payload.licenses : [],
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server untuk menghapus license key.' };
  }
}

export async function setDeveloperEdition(
  devToken: string,
  edition: 'pro' | 'trial'
): Promise<{
  ok: boolean;
  edition?: 'pro' | 'trial';
  systemConfig?: AppSystemConfig;
  licenses?: DeveloperLicenseRecord[];
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch('/api/license', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${devToken}`,
      },
      body: JSON.stringify({
        action: 'dev_set_edition',
        edition,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      edition?: 'pro' | 'trial';
      systemConfig?: AppSystemConfig;
      licenses?: DeveloperLicenseRecord[];
      error?: string;
    };

    if (!res.ok || !payload.ok) {
      return { ok: false, error: payload.error || 'Gagal mengubah edisi aplikasi.' };
    }

    if (payload.systemConfig) {
      saveStoredSystemConfig(
        sanitizeSystemConfigClient(payload.systemConfig, DEFAULT_SYSTEM_CONFIG)
      );
    }
    notifyRemoteControlBroadcast();

    return {
      ok: true,
      edition: payload.edition === 'pro' ? 'pro' : 'trial',
      systemConfig: payload.systemConfig,
      licenses: Array.isArray(payload.licenses) ? payload.licenses : [],
    };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server untuk mengubah edisi aplikasi.' };
  }
}

function notifyRemoteControlBroadcast(): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel('saungkebun-remote-control');
    ch.postMessage({ type: 'refresh', at: Date.now() });
    ch.close();
  } catch {
    // Abaikan jika BroadcastChannel tidak didukung
  }
}

export function subscribeRemoteAppControlRealtime(onChange: () => void): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel('saungkebun-remote-control');
      ch.onmessage = () => onChange();
      cleanups.push(() => ch.close());
    } catch {
      // Abaikan
    }
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseProbeClient({ role: 'anon' });
    if (supabase) {
      try {
        const channel = supabase
          .channel(`system-config-realtime-${Math.random().toString(36).slice(2, 8)}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'app_system_config' },
            () => onChange()
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'app_remote_control' },
            () => onChange()
          )
          .subscribe();
        cleanups.push(() => {
          void supabase.removeChannel(channel);
        });
      } catch {
        // Abaikan bila realtime belum aktif
      }
    }
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}
