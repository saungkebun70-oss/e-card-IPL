import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

interface VercelReq {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
  body?: unknown;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
}

export interface StoredServerLicense {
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

export type AppMode = 'pro' | 'trial' | 'dev';

export interface AppSystemConfig {
  app_mode: AppMode;
  is_locked: boolean;
  lock_message: string | null;
  trial_expires_at: string | null;
  active_license_key: string | null;
  updated_at: string | null;
}

export interface RemoteAppControlState {
  appEnabled: boolean;
  disabledMessage: string | null;
  updatedAt: string | null;
}

interface ServerLicenseStorePayload {
  licenses: StoredServerLicense[];
  remoteControl?: RemoteAppControlState;
  systemConfig?: AppSystemConfig;
}

const DEFAULT_LOCK_MESSAGE =
  'Akses aplikasi sedang dikunci. Masukkan key aktivasi dari developer untuk membuka akses.';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LICENSE_STORE_FILE = path.resolve(DATA_DIR, 'license-store.json');
let memoryLicenses: StoredServerLicense[] = [];
let memorySystemConfig: AppSystemConfig = {
  app_mode: 'trial',
  is_locked: false,
  lock_message: DEFAULT_LOCK_MESSAGE,
  trial_expires_at: null,
  active_license_key: null,
  updated_at: null,
};
let memoryRemoteControl: RemoteAppControlState = {
  appEnabled: true,
  disabledMessage: null,
  updatedAt: null,
};

const EPHEMERAL_DEV_SIGNING_SECRET = crypto.randomBytes(32);
const DEV_TOKEN_TTL_MS = 60 * 60 * 1000;
const DEV_AUTH_MAX_ATTEMPTS = 8;
const DEV_AUTH_WINDOW_MS = 5 * 60 * 1000;
const devAuthFailures = new Map<string, number[]>();

function resolveSafeStorePath(): string {
  const basePrefix = DATA_DIR.endsWith(path.sep) ? DATA_DIR : `${DATA_DIR}${path.sep}`;
  if (!LICENSE_STORE_FILE.startsWith(basePrefix)) {
    throw new Error('Lokasi penyimpanan lisensi tidak valid.');
  }
  return LICENSE_STORE_FILE;
}

function normalizeIsoTimestampOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = Date.parse(raw.trim());
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function sanitizeSystemConfig(raw: unknown, fallback: AppSystemConfig = memorySystemConfig): AppSystemConfig {
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }
  const obj = raw as Partial<AppSystemConfig> & {
    appMode?: string;
    isLocked?: boolean;
    lockMessage?: string | null;
    trialExpiresAt?: string | null;
    activeLicenseKey?: string | null;
    updatedAt?: string | null;
  };
  const modeCandidate = (obj.app_mode ?? obj.appMode ?? fallback.app_mode)
    .toString()
    .trim()
    .toLowerCase();
  const app_mode: AppMode =
    modeCandidate === 'pro' || modeCandidate === 'dev' || modeCandidate === 'trial'
      ? modeCandidate
      : fallback.app_mode;

  const is_locked =
    typeof obj.is_locked === 'boolean'
      ? obj.is_locked
      : typeof obj.isLocked === 'boolean'
        ? obj.isLocked
        : app_mode === 'dev';

  const rawMessage = obj.lock_message !== undefined ? obj.lock_message : obj.lockMessage;
  const lock_message =
    typeof rawMessage === 'string' && rawMessage.trim()
      ? rawMessage.trim().slice(0, 280)
      : rawMessage === null
        ? null
        : fallback.lock_message;

  const rawExpires =
    obj.trial_expires_at !== undefined ? obj.trial_expires_at : obj.trialExpiresAt;
  const trial_expires_at =
    rawExpires === null ? null : normalizeIsoTimestampOrNull(rawExpires) ?? fallback.trial_expires_at;

  const rawActiveKey =
    obj.active_license_key !== undefined ? obj.active_license_key : obj.activeLicenseKey;
  const active_license_key =
    rawActiveKey === null
      ? null
      : typeof rawActiveKey === 'string' && rawActiveKey.trim()
        ? rawActiveKey.trim().slice(0, 64)
        : fallback.active_license_key;

  const rawUpdated = obj.updated_at !== undefined ? obj.updated_at : obj.updatedAt;
  const updated_at =
    typeof rawUpdated === 'string' && rawUpdated.trim()
      ? rawUpdated.trim()
      : fallback.updated_at;

  return {
    app_mode,
    is_locked,
    lock_message,
    trial_expires_at,
    active_license_key,
    updated_at,
  };
}

function isTrialConfigExpired(cfg: AppSystemConfig): boolean {
  if (cfg.app_mode !== 'trial' || !cfg.trial_expires_at) return false;
  const ts = Date.parse(cfg.trial_expires_at);
  return Number.isFinite(ts) && ts <= Date.now();
}

function computeRemoteControlFromConfig(cfg: AppSystemConfig): RemoteAppControlState {
  const trialExpired = isTrialConfigExpired(cfg);
  const blocked = cfg.app_mode === 'dev' || cfg.is_locked || trialExpired;
  const disabledMessage = trialExpired
    ? 'Masa uji coba (Versi Trial) telah berakhir. Hubungi pembuat aplikasi untuk mengaktifkan Versi Pro.'
    : cfg.lock_message || DEFAULT_LOCK_MESSAGE;
  return {
    appEnabled: !blocked,
    disabledMessage: blocked ? disabledMessage : cfg.lock_message,
    updatedAt: cfg.updated_at,
  };
}

function sanitizeRemoteControlState(raw: unknown): RemoteAppControlState {
  if (!raw || typeof raw !== 'object') {
    return memoryRemoteControl;
  }
  const obj = raw as Partial<RemoteAppControlState>;
  return {
    appEnabled: typeof obj.appEnabled === 'boolean' ? obj.appEnabled : true,
    disabledMessage:
      typeof obj.disabledMessage === 'string' && obj.disabledMessage.trim()
        ? obj.disabledMessage.trim().slice(0, 280)
        : null,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : null,
  };
}

function readServerStoreSnapshot(): {
  licenses: StoredServerLicense[];
  remoteControl: RemoteAppControlState;
  systemConfig: AppSystemConfig;
} {
  try {
    const storePath = resolveSafeStorePath();
    if (!fs.existsSync(storePath)) {
      return {
        licenses: memoryLicenses,
        remoteControl: memoryRemoteControl,
        systemConfig: memorySystemConfig,
      };
    }
    const raw = fs.readFileSync(storePath, 'utf-8').trim();
    if (!raw) {
      return {
        licenses: memoryLicenses,
        remoteControl: memoryRemoteControl,
        systemConfig: memorySystemConfig,
      };
    }
    const parsed = JSON.parse(raw) as Partial<ServerLicenseStorePayload>;
    if (Array.isArray(parsed.licenses)) {
      memoryLicenses = parsed.licenses.filter(
        (item): item is StoredServerLicense =>
          Boolean(item) &&
          typeof item.licenseKeyHash === 'string' &&
          typeof item.licenseKeyMasked === 'string' &&
          typeof item.status === 'string'
      );
    }
    if (parsed.systemConfig && typeof parsed.systemConfig === 'object') {
      memorySystemConfig = sanitizeSystemConfig(parsed.systemConfig, memorySystemConfig);
      memoryRemoteControl = computeRemoteControlFromConfig(memorySystemConfig);
    } else if (parsed.remoteControl && typeof parsed.remoteControl === 'object') {
      memoryRemoteControl = sanitizeRemoteControlState(parsed.remoteControl);
      memorySystemConfig = sanitizeSystemConfig(
        {
          app_mode: memoryRemoteControl.appEnabled ? memorySystemConfig.app_mode : 'dev',
          is_locked: !memoryRemoteControl.appEnabled,
          lock_message: memoryRemoteControl.disabledMessage,
          updated_at: memoryRemoteControl.updatedAt,
        },
        memorySystemConfig
      );
    }
  } catch {
    // Fallback ke memori bila filesystem read-only (mis. serverless Vercel)
  }
  return {
    licenses: memoryLicenses,
    remoteControl: memoryRemoteControl,
    systemConfig: memorySystemConfig,
  };
}

function readServerLicenseStore(): StoredServerLicense[] {
  return readServerStoreSnapshot().licenses;
}

function readServerSystemConfigStore(): AppSystemConfig {
  return readServerStoreSnapshot().systemConfig;
}

function writeServerStoreSnapshot(
  licenses: StoredServerLicense[],
  systemConfig: AppSystemConfig
): void {
  const remoteControl = computeRemoteControlFromConfig(systemConfig);
  memoryLicenses = licenses;
  memorySystemConfig = systemConfig;
  memoryRemoteControl = remoteControl;
  try {
    const storePath = resolveSafeStorePath();
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      storePath,
      JSON.stringify({ licenses, remoteControl, systemConfig }, null, 2),
      'utf-8'
    );
  } catch {
    // Abaikan jika runtime bersifat read-only (Vercel); database Supabase tetap menjadi penyimpan utama
  }
}

function writeServerLicenseStore(licenses: StoredServerLicense[]): void {
  const currentConfig = readServerSystemConfigStore();
  writeServerStoreSnapshot(licenses, currentConfig);
}

function writeServerSystemConfigStore(systemConfig: AppSystemConfig): void {
  const currentLicenses = readServerLicenseStore();
  writeServerStoreSnapshot(currentLicenses, systemConfig);
}

function sanitizeEnvValue(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

function normalizeLicenseKey(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex').toLowerCase();
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const cleanA = aHex.trim().toLowerCase();
  const cleanB = bHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanA) || !/^[0-9a-f]{64}$/.test(cleanB)) {
    return false;
  }
  const bufA = Buffer.from(cleanA, 'hex');
  const bufB = Buffer.from(cleanB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskLicenseKey(rawKey: string): string {
  const clean = normalizeLicenseKey(rawKey);
  if (clean.length <= 8) {
    return `${clean.slice(0, 2)}${'•'.repeat(Math.max(clean.length - 4, 2))}${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 4)}-••••-${clean.slice(-4)}`;
}

function parseConfiguredMasterKeyHash(): string | null {
  const token = sanitizeEnvValue(process.env.DEVELOPER_MASTER_KEY);
  if (!token) return null;
  if (/^sha256:[0-9a-f]{64}$/i.test(token)) {
    return token.slice(7).toLowerCase();
  }
  return sha256Hex(normalizeLicenseKey(token));
}

function getDeveloperSessionSigningKey(): Buffer {
  const explicitSecret = sanitizeEnvValue(process.env.DEVELOPER_SESSION_SECRET);
  if (explicitSecret) {
    return crypto.createHash('sha256').update(explicitSecret, 'utf8').digest();
  }
  const masterToken = sanitizeEnvValue(process.env.DEVELOPER_MASTER_KEY);
  if (masterToken) {
    return crypto
      .createHash('sha256')
      .update(`saungkebun-dev-panel:${masterToken}`, 'utf8')
      .digest();
  }
  return EPHEMERAL_DEV_SIGNING_SECRET;
}

function issueDeveloperSessionToken(): { token: string; expiresAt: string } {
  const now = Date.now();
  const expiresMs = now + DEV_TOKEN_TTL_MS;
  const payload = {
    role: 'developer',
    iat: now,
    exp: expiresMs,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signatureB64 = crypto
    .createHmac('sha256', getDeveloperSessionSigningKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return {
    token: `${payloadB64}.${signatureB64}`,
    expiresAt: new Date(expiresMs).toISOString(),
  };
}

function verifyDeveloperBearerToken(req: VercelReq): boolean {
  const masterHash = parseConfiguredMasterKeyHash();
  if (!masterHash) return false;

  const rawAuth = req.headers.authorization ?? req.headers.Authorization;
  const authHeader = (Array.isArray(rawAuth) ? rawAuth[0] : rawAuth || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return false;
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSigB64 = crypto
    .createHmac('sha256', getDeveloperSessionSigningKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSigB64, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'developer' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function getClientKey(req: VercelReq): string {
  const forwarded = req.headers['x-forwarded-for'] ?? req.headers['X-Forwarded-For'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',')[0].trim();
  }
  return 'default';
}

function isDevAuthRateLimited(clientKey: string): boolean {
  const cutoff = Date.now() - DEV_AUTH_WINDOW_MS;
  const attempts = (devAuthFailures.get(clientKey) || []).filter((ts) => ts > cutoff);
  devAuthFailures.set(clientKey, attempts);
  return attempts.length >= DEV_AUTH_MAX_ATTEMPTS;
}

function recordDevAuthFailure(clientKey: string): void {
  const cutoff = Date.now() - DEV_AUTH_WINDOW_MS;
  const attempts = (devAuthFailures.get(clientKey) || []).filter((ts) => ts > cutoff);
  attempts.push(Date.now());
  devAuthFailures.set(clientKey, attempts);
}

function clearDevAuthFailures(clientKey: string): void {
  devAuthFailures.delete(clientKey);
}

function parseConfiguredEnvLicenseHashes(): string[] {
  const combined = [
    sanitizeEnvValue(process.env.APP_LICENSE_KEYS),
    sanitizeEnvValue(process.env.APP_LICENSE_KEY),
  ]
    .filter(Boolean)
    .join(',');

  if (!combined) return [];

  const tokens = combined
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  const hashes: string[] = [];
  for (const token of tokens) {
    if (/^sha256:[0-9a-f]{64}$/i.test(token)) {
      hashes.push(token.slice(7).toLowerCase());
    } else {
      hashes.push(sha256Hex(normalizeLicenseKey(token)));
    }
  }
  return hashes;
}

type SupabaseKeyKind = 'service_role_jwt' | 'sb_secret' | 'anon_jwt' | 'sb_publishable' | 'unknown';

function classifySupabaseKey(key: string): SupabaseKeyKind {
  const trimmed = key.trim();
  if (!trimmed) return 'unknown';
  if (trimmed.startsWith('sb_secret_')) return 'sb_secret';
  if (trimmed.startsWith('sb_publishable_')) return 'sb_publishable';
  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        role?: string;
      };
      if (payload.role === 'service_role' || payload.role === 'supabase_admin') {
        return 'service_role_jwt';
      }
      if (payload.role === 'anon' || payload.role === 'authenticated') {
        return 'anon_jwt';
      }
    } catch {
      // Bukan JWT standar
    }
  }
  return 'unknown';
}

function getSupabaseServerConfig(): {
  url: string;
  apiKey: string;
  isServiceRole: boolean;
  keyKind: SupabaseKeyKind;
  keySourceName: string | null;
  keyDiagnostic?: string;
} | null {
  const url = sanitizeEnvValue(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL).replace(
    /\/+$/,
    ''
  );
  const anonKey = sanitizeEnvValue(process.env.VITE_SUPABASE_ANON_KEY);

  const serviceCandidates: Array<{ name: string; value: string; kind: SupabaseKeyKind }> = [
    { name: 'SUPABASE_SERVICE_ROLE_KEY', value: sanitizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY), kind: 'unknown' },
    { name: 'SERVICE_ROLE_KEY', value: sanitizeEnvValue(process.env.SERVICE_ROLE_KEY), kind: 'unknown' },
    { name: 'SUPABASE_SERVICE_KEY', value: sanitizeEnvValue(process.env.SUPABASE_SERVICE_KEY), kind: 'unknown' },
    { name: 'SUPABASE_SECRET_KEY', value: sanitizeEnvValue(process.env.SUPABASE_SECRET_KEY), kind: 'unknown' },
  ]
    .filter((item) => Boolean(item.value))
    .map((item) => ({ ...item, kind: classifySupabaseKey(item.value) }));

  // Prioritaskan kunci yang benar-benar ber-role service_role / sb_secret_
  const preferredService =
    serviceCandidates.find((c) => c.kind === 'service_role_jwt' || c.kind === 'sb_secret') ||
    serviceCandidates.find((c) => c.kind === 'unknown') ||
    serviceCandidates[0] ||
    null;

  const hasValidServiceRole = Boolean(
    preferredService &&
      preferredService.kind !== 'anon_jwt' &&
      preferredService.kind !== 'sb_publishable'
  );

  let keyDiagnostic: string | undefined;
  if (!preferredService) {
    keyDiagnostic =
      'SUPABASE_SERVICE_ROLE_KEY belum diatur di server/Vercel. Tambahkan service_role / Secret key dari Supabase → Project Settings → API Keys lalu redeploy.';
  } else if (preferredService.kind === 'anon_jwt') {
    keyDiagnostic = `Variabel ${preferredService.name} berisi kunci ber-role "anon" (bukan "service_role"), sehingga ditolak oleh RLS Supabase. Ganti nilainya dengan service_role secret key di Vercel Environment Variables lalu redeploy.`;
  } else if (preferredService.kind === 'sb_publishable') {
    keyDiagnostic = `Variabel ${preferredService.name} berisi kunci Publishable (sb_publishable_...), bukan Secret Key (sb_secret_... / service_role). Ganti dengan Secret Key di Vercel Environment Variables lalu redeploy.`;
  }

  const chosenKey = preferredService?.value || anonKey;
  if (!url || !chosenKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return {
      url,
      apiKey: chosenKey,
      isServiceRole: hasValidServiceRole,
      keyKind: preferredService ? preferredService.kind : classifySupabaseKey(anonKey),
      keySourceName: preferredService ? preferredService.name : 'VITE_SUPABASE_ANON_KEY',
      keyDiagnostic,
    };
  } catch {
    return null;
  }
}

async function callSupabaseRest(
  cfg: { url: string; apiKey: string },
  endpointPath: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${cfg.url}/rest/v1/${endpointPath}`, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: cfg.apiKey,
        ...(cfg.apiKey.startsWith('sb_') ? {} : { Authorization: `Bearer ${cfg.apiKey}` }),
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
    let data: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 503, data: null };
  } finally {
    clearTimeout(timer);
  }
}

function isExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const ts = Date.parse(expiresAt);
  return Number.isFinite(ts) && ts <= Date.now();
}

function toPublicLicense(record: StoredServerLicense) {
  return {
    licenseKeyMasked: record.licenseKeyMasked,
    keyHash: record.licenseKeyHash,
    holderName: record.holderName,
    status: record.status,
    activatedAt: record.activatedAt,
    expiresAt: record.expiresAt,
  };
}

function getQueryParam(req: VercelReq, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery;
  if (Array.isArray(fromQuery)) return fromQuery[0] || '';
  if (req.url) {
    try {
      const url = new URL(req.url, 'http://localhost');
      return url.searchParams.get(key) || '';
    } catch {
      return '';
    }
  }
  return '';
}

async function parseJsonBody(req: VercelReq): Promise<Record<string, unknown> | null> {
  if (Buffer.isBuffer(req.body)) {
    try {
      return JSON.parse(req.body.toString('utf8')) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.on === 'function') {
    return await new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on!('data', (chunk) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      });
      req.on!('end', () => {
        if (chunks.length === 0) {
          resolve(null);
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
        } catch {
          resolve(null);
        }
      });
      req.on!('error', () => resolve(null));
    });
  }
  return null;
}

async function inspectDatabaseLicenseStatus(keyHashFilter?: string): Promise<{
  hasActiveDatabaseLicense: boolean;
  matchedStatus: 'active' | 'revoked' | 'expired' | 'not_found' | 'none';
  totalDatabaseLicenses: number;
  activeLicense: ReturnType<typeof toPublicLicense> | null;
}> {
  const cleanHash = (keyHashFilter || '').trim().toLowerCase();
  const localRecords = readServerLicenseStore();
  let totalDatabaseLicenses = localRecords.length;

  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg) {
    const rpcRes = await callSupabaseRest(supabaseCfg, 'rpc/check_active_license_status', {
      method: 'POST',
      body: JSON.stringify({ p_key_hash: cleanHash || null }),
    });
    if (rpcRes.ok && rpcRes.data && typeof rpcRes.data === 'object') {
      const payload = rpcRes.data as {
        hasActiveDatabaseLicense?: boolean;
        matchedStatus?: 'active' | 'revoked' | 'expired' | 'not_found' | 'none';
        totalLicenses?: number;
        license?: ReturnType<typeof toPublicLicense> | null;
      };
      const dbTotal = Number(payload.totalLicenses ?? 0);
      totalDatabaseLicenses = Math.max(totalDatabaseLicenses, dbTotal);
      if (payload.matchedStatus === 'revoked' || payload.matchedStatus === 'expired') {
        return {
          hasActiveDatabaseLicense: false,
          matchedStatus: payload.matchedStatus,
          totalDatabaseLicenses,
          activeLicense: null,
        };
      }
      if (payload.hasActiveDatabaseLicense && payload.license) {
        return {
          hasActiveDatabaseLicense: true,
          matchedStatus: payload.matchedStatus || 'active',
          totalDatabaseLicenses,
          activeLicense: payload.license,
        };
      }
    } else if (supabaseCfg.isServiceRole) {
      const tableRes = await callSupabaseRest(
        supabaseCfg,
        'app_licenses?select=license_key_hash,license_key_masked,holder_name,status,activated_at,expires_at,created_at,updated_at&order=created_at.desc&limit=50',
        { method: 'GET' }
      );
      if (tableRes.ok && Array.isArray(tableRes.data)) {
        const rows = tableRes.data as Array<{
          license_key_hash: string;
          license_key_masked: string;
          holder_name: string;
          status: 'active' | 'revoked' | 'expired';
          activated_at: string | null;
          expires_at: string | null;
          created_at: string;
          updated_at: string;
        }>;
        totalDatabaseLicenses = Math.max(totalDatabaseLicenses, rows.length);
        if (cleanHash) {
          const matched = rows.find((r) => timingSafeHexEqual(r.license_key_hash, cleanHash));
          if (matched) {
            if (matched.status === 'revoked') {
              return {
                hasActiveDatabaseLicense: false,
                matchedStatus: 'revoked',
                totalDatabaseLicenses,
                activeLicense: null,
              };
            }
            if (matched.status === 'expired' || isExpired(matched.expires_at)) {
              return {
                hasActiveDatabaseLicense: false,
                matchedStatus: 'expired',
                totalDatabaseLicenses,
                activeLicense: null,
              };
            }
            return {
              hasActiveDatabaseLicense: true,
              matchedStatus: 'active',
              totalDatabaseLicenses,
              activeLicense: {
                licenseKeyMasked: matched.license_key_masked,
                keyHash: matched.license_key_hash,
                holderName: matched.holder_name,
                status: 'active',
                activatedAt: matched.activated_at || matched.created_at,
                expiresAt: matched.expires_at,
              },
            };
          }
        }
        const firstActive = rows.find((r) => r.status === 'active' && !isExpired(r.expires_at));
        if (firstActive) {
          return {
            hasActiveDatabaseLicense: true,
            matchedStatus: cleanHash ? 'not_found' : 'active',
            totalDatabaseLicenses,
            activeLicense: {
              licenseKeyMasked: firstActive.license_key_masked,
              keyHash: firstActive.license_key_hash,
              holderName: firstActive.holder_name,
              status: 'active',
              activatedAt: firstActive.activated_at || firstActive.created_at,
              expiresAt: firstActive.expires_at,
            },
          };
        }
      }
    }
  }

  if (cleanHash) {
    const matchedLocal = localRecords.find((r) => timingSafeHexEqual(r.licenseKeyHash, cleanHash));
    if (matchedLocal) {
      if (matchedLocal.status === 'revoked') {
        return {
          hasActiveDatabaseLicense: false,
          matchedStatus: 'revoked',
          totalDatabaseLicenses,
          activeLicense: null,
        };
      }
      if (matchedLocal.status === 'expired' || isExpired(matchedLocal.expiresAt)) {
        return {
          hasActiveDatabaseLicense: false,
          matchedStatus: 'expired',
          totalDatabaseLicenses,
          activeLicense: null,
        };
      }
      return {
        hasActiveDatabaseLicense: true,
        matchedStatus: 'active',
        totalDatabaseLicenses,
        activeLicense: toPublicLicense(matchedLocal),
      };
    }
  }

  const activeLocal = localRecords.find((r) => r.status === 'active' && !isExpired(r.expiresAt));
  if (activeLocal) {
    return {
      hasActiveDatabaseLicense: true,
      matchedStatus: cleanHash ? 'not_found' : 'active',
      totalDatabaseLicenses,
      activeLicense: toPublicLicense(activeLocal),
    };
  }

  return {
    hasActiveDatabaseLicense: false,
    matchedStatus: cleanHash ? 'not_found' : 'none',
    totalDatabaseLicenses,
    activeLicense: null,
  };
}

async function persistLicenseToDatabaseAndStore(record: StoredServerLicense): Promise<void> {
  const existing = readServerLicenseStore().filter(
    (item) => !timingSafeHexEqual(item.licenseKeyHash, record.licenseKeyHash)
  );
  writeServerLicenseStore([record, ...existing]);

  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg && supabaseCfg.isServiceRole) {
    await callSupabaseRest(supabaseCfg, 'app_licenses?on_conflict=license_key_hash', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        license_key_hash: record.licenseKeyHash,
        license_key_masked: record.licenseKeyMasked,
        holder_name: record.holderName,
        status: record.status,
        device_label: record.deviceLabel || null,
        activated_at: record.activatedAt,
        expires_at: record.expiresAt,
        updated_at: record.updatedAt,
      }),
    });
  }
}

function generateFormattedLicenseKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const makeChunk = () =>
    Array.from({ length: 4 }, () => alphabet[crypto.randomInt(0, alphabet.length)]).join('');
  return `SK-${makeChunk()}-${makeChunk()}-${makeChunk()}`;
}

async function inspectAllLicensesForDeveloper(): Promise<StoredServerLicense[]> {
  const merged = new Map<string, StoredServerLicense>();
  for (const item of readServerLicenseStore()) {
    merged.set(item.licenseKeyHash.toLowerCase(), item);
  }

  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg && supabaseCfg.isServiceRole) {
    const tableRes = await callSupabaseRest(
      supabaseCfg,
      'app_licenses?select=license_key_hash,license_key_masked,holder_name,status,device_label,activated_at,expires_at,created_at,updated_at&order=created_at.desc&limit=100',
      { method: 'GET' }
    );
    if (tableRes.ok && Array.isArray(tableRes.data)) {
      for (const row of tableRes.data as Array<{
        license_key_hash: string;
        license_key_masked: string;
        holder_name: string;
        status: 'active' | 'revoked' | 'expired';
        device_label: string | null;
        activated_at: string | null;
        expires_at: string | null;
        created_at: string;
        updated_at: string;
      }>) {
        if (!row?.license_key_hash) continue;
        const cleanHash = row.license_key_hash.toLowerCase();
        merged.set(cleanHash, {
          licenseKeyHash: cleanHash,
          licenseKeyMasked: row.license_key_masked,
          holderName: row.holder_name || 'Perumahan Saung Kebun',
          status: row.status,
          deviceLabel: row.device_label || null,
          activatedAt: row.activated_at || row.created_at,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
      }
    }
  }

  return Array.from(merged.values()).sort((a, b) =>
    (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)
  );
}

async function deleteLicenseFromDatabaseAndStore(targetHash: string): Promise<void> {
  const cleanHash = targetHash.trim().toLowerCase();
  const remaining = readServerLicenseStore().filter(
    (item) => !timingSafeHexEqual(item.licenseKeyHash, cleanHash)
  );
  writeServerLicenseStore(remaining);

  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg && supabaseCfg.isServiceRole && /^[0-9a-f]{64}$/.test(cleanHash)) {
    await callSupabaseRest(
      supabaseCfg,
      `app_licenses?license_key_hash=eq.${encodeURIComponent(cleanHash)}`,
      { method: 'DELETE' }
    );
  }
}

function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function chooseLatestSystemConfig(
  localConfig: AppSystemConfig,
  remoteConfig: AppSystemConfig
): AppSystemConfig {
  const localMs = parseTimestampMs(localConfig.updated_at);
  const remoteMs = parseTimestampMs(remoteConfig.updated_at);
  if (localMs > 0 && localMs > remoteMs) {
    return localConfig;
  }
  writeServerSystemConfigStore(remoteConfig);
  return remoteConfig;
}

async function inspectAppSystemConfig(): Promise<AppSystemConfig> {
  const localConfig = readServerSystemConfigStore();
  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg) {
    // 1. Jika service role tersedia, baca langsung baris global di public.app_system_config
    if (supabaseCfg.isServiceRole) {
      const tableRes = await callSupabaseRest(
        supabaseCfg,
        'app_system_config?id=eq.global&select=app_mode,is_locked,lock_message,trial_expires_at,active_license_key,updated_at&limit=1',
        { method: 'GET' }
      );
      if (tableRes.ok && Array.isArray(tableRes.data) && tableRes.data[0]) {
        const sanitized = sanitizeSystemConfig(tableRes.data[0], localConfig);
        return chooseLatestSystemConfig(localConfig, sanitized);
      }
    }

    // 2. Baca via RPC get_remote_app_status() (membaca public.app_system_config id='global' & kompatibel dengan format lama)
    const remoteRpc = await callSupabaseRest(supabaseCfg, 'rpc/get_remote_app_status', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (remoteRpc.ok && remoteRpc.data && typeof remoteRpc.data === 'object') {
      const raw = remoteRpc.data as Record<string, unknown>;
      if (typeof raw.app_mode === 'string' || typeof raw.is_locked === 'boolean') {
        const sanitized = sanitizeSystemConfig(raw, localConfig);
        return chooseLatestSystemConfig(localConfig, sanitized);
      }
      const legacy = sanitizeRemoteControlState(raw);
      const merged = sanitizeSystemConfig(
        {
          app_mode: legacy.appEnabled ? localConfig.app_mode : 'dev',
          is_locked: !legacy.appEnabled,
          lock_message:
            (typeof raw.lockMessage === 'string' ? raw.lockMessage : legacy.disabledMessage) ??
            localConfig.lock_message,
          updated_at: legacy.updatedAt ?? localConfig.updated_at,
        },
        localConfig
      );
      return chooseLatestSystemConfig(localConfig, merged);
    }

    // 3. Fallback ke RPC get_app_system_config()
    const rpcRes = await callSupabaseRest(supabaseCfg, 'rpc/get_app_system_config', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (rpcRes.ok && rpcRes.data && typeof rpcRes.data === 'object') {
      const sanitized = sanitizeSystemConfig(rpcRes.data, localConfig);
      return chooseLatestSystemConfig(localConfig, sanitized);
    }
  }
  return localConfig;
}

interface PersistSystemConfigResult {
  systemConfig: AppSystemConfig;
  supabaseSynced: boolean;
  syncWarning?: string;
}

async function persistAppSystemConfig(
  patch: Partial<AppSystemConfig>
): Promise<PersistSystemConfigResult> {
  const previous = await inspectAppSystemConfig();
  const requestedMode =
    patch.app_mode === 'pro' || patch.app_mode === 'trial' || patch.app_mode === 'dev'
      ? patch.app_mode
      : previous.app_mode;

  // Saat berpindah ke Versi Pro atau Trial, pastikan is_locked selalu dibuka (false)
  // kecuali pemanggil secara eksplisit mengirim is_locked: true (tombol Kunci Darurat)
  const nextLocked =
    requestedMode === 'dev'
      ? true
      : typeof patch.is_locked === 'boolean'
        ? patch.is_locked
        : patch.app_mode === 'pro' || patch.app_mode === 'trial'
          ? false
          : previous.is_locked;

  const nextLockMessage =
    patch.lock_message !== undefined
      ? typeof patch.lock_message === 'string' && patch.lock_message.trim()
        ? patch.lock_message.trim().slice(0, 280)
        : null
      : previous.lock_message;

  const nextTrialExpires =
    patch.trial_expires_at !== undefined
      ? patch.trial_expires_at === null
        ? null
        : normalizeIsoTimestampOrNull(patch.trial_expires_at)
      : previous.trial_expires_at;

  const nextActiveKey =
    patch.active_license_key !== undefined
      ? patch.active_license_key === null
        ? null
        : typeof patch.active_license_key === 'string' && patch.active_license_key.trim()
          ? patch.active_license_key.trim().slice(0, 64)
          : null
      : previous.active_license_key;

  const nextConfig: AppSystemConfig = {
    app_mode: requestedMode,
    is_locked: nextLocked,
    lock_message: nextLockMessage,
    trial_expires_at: nextTrialExpires,
    active_license_key: nextActiveKey,
    updated_at: new Date().toISOString(),
  };

  writeServerSystemConfigStore(nextConfig);

  const supabaseCfg = getSupabaseServerConfig();
  let supabaseSynced = false;
  let syncWarning: string | undefined;

  if (!supabaseCfg) {
    supabaseSynced = true;
  } else if (!supabaseCfg.isServiceRole) {
    // Fallback aman via RPC terautentikasi master_key_hash jika sudah dipasang di Supabase
    const masterHash = parseConfiguredMasterKeyHash();
    if (masterHash) {
      const rpcFallback = await callSupabaseRest(
        supabaseCfg,
        'rpc/set_app_system_config_with_master_hash',
        {
          method: 'POST',
          body: JSON.stringify({
            p_master_key_hash: masterHash,
            p_app_mode: nextConfig.app_mode,
            p_is_locked: nextConfig.is_locked,
            p_lock_message: nextConfig.lock_message,
            p_trial_expires_at: nextConfig.trial_expires_at,
            p_active_license_key: nextConfig.active_license_key,
          }),
        }
      );
      if (
        rpcFallback.ok &&
        rpcFallback.data &&
        typeof rpcFallback.data === 'object' &&
        (rpcFallback.data as { ok?: boolean }).ok === true
      ) {
        supabaseSynced = true;
      }
    }

    if (!supabaseSynced) {
      syncWarning =
        supabaseCfg.keyDiagnostic ||
        'SUPABASE_SERVICE_ROLE_KEY belum diatur dengan kunci service_role yang benar di server.';
    }
  } else {
    const payload = {
      id: 'global',
      app_mode: nextConfig.app_mode,
      is_locked: nextConfig.is_locked,
      lock_message: nextConfig.lock_message,
      trial_expires_at: nextConfig.trial_expires_at,
      active_license_key: nextConfig.active_license_key,
      updated_at: nextConfig.updated_at,
    };

    const hasWrittenRow = (res: { ok: boolean; data: unknown }) =>
      res.ok &&
      ((Array.isArray(res.data) && res.data.length > 0) ||
        (res.data !== null &&
          typeof res.data === 'object' &&
          !Array.isArray(res.data) &&
          'app_mode' in (res.data as Record<string, unknown>)));

    const extractPostgrestError = (data: unknown): string => {
      if (!data || typeof data !== 'object') return '';
      const obj = data as { message?: unknown; code?: unknown; details?: unknown };
      const code = typeof obj.code === 'string' ? obj.code : '';
      const msg = typeof obj.message === 'string' ? obj.message : '';
      return [code, msg].filter(Boolean).join(': ').slice(0, 140);
    };

    const postRes = await callSupabaseRest(supabaseCfg, 'app_system_config?on_conflict=id', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: JSON.stringify(payload),
    });

    let written = hasWrittenRow(postRes);
    let patchRes: { ok: boolean; status: number; data: unknown } | null = null;

    if (!written) {
      patchRes = await callSupabaseRest(supabaseCfg, 'app_system_config?id=eq.global', {
        method: 'PATCH',
        headers: {
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          app_mode: nextConfig.app_mode,
          is_locked: nextConfig.is_locked,
          lock_message: nextConfig.lock_message,
          trial_expires_at: nextConfig.trial_expires_at,
          active_license_key: nextConfig.active_license_key,
          updated_at: nextConfig.updated_at,
        }),
      });
      written = hasWrittenRow(patchRes);
    }

    // Verifikasi baca ulang jika HTTP ok tetapi body kosong (mis. 204 No Content)
    if (!written && (postRes.ok || patchRes?.ok)) {
      const verifyRes = await callSupabaseRest(
        supabaseCfg,
        'app_system_config?id=eq.global&select=app_mode,is_locked,updated_at&limit=1',
        { method: 'GET' }
      );
      if (verifyRes.ok && Array.isArray(verifyRes.data) && verifyRes.data[0]) {
        const row = verifyRes.data[0] as Partial<AppSystemConfig>;
        const rowTs = parseTimestampMs(row.updated_at);
        const expectedTs = parseTimestampMs(nextConfig.updated_at);
        if (
          row.app_mode === nextConfig.app_mode &&
          row.is_locked === nextConfig.is_locked &&
          Math.abs(rowTs - expectedTs) < 10_000
        ) {
          written = true;
        }
      }
    }

    if (written) {
      supabaseSynced = true;
    } else {
      supabaseSynced = false;
      const postErr = extractPostgrestError(postRes.data);
      const patchErr = patchRes ? extractPostgrestError(patchRes.data) : '';
      const detail = postErr || patchErr;
      if (detail) {
        syncWarning = `Gagal memperbarui tabel public.app_system_config di Supabase (POST HTTP ${postRes.status} — ${detail}). Periksa ${supabaseCfg.keySourceName || 'SUPABASE_SERVICE_ROLE_KEY'} di Vercel Environment Variables.`;
      } else {
        syncWarning = `Baris id='global' di tabel public.app_system_config tidak berubah (POST HTTP ${postRes.status}, PATCH HTTP ${patchRes?.status ?? '-'}). Kemungkinan RLS menolak update karena kunci ${supabaseCfg.keySourceName || 'SUPABASE_SERVICE_ROLE_KEY'} bukan service_role / Secret key yang valid.`;
      }
    }

    const remoteMirror = computeRemoteControlFromConfig(nextConfig);
    const mirrorRes = await callSupabaseRest(supabaseCfg, 'app_remote_control?on_conflict=id', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        id: 'global',
        app_enabled: remoteMirror.appEnabled,
        disabled_message: remoteMirror.disabledMessage,
        updated_at: nextConfig.updated_at,
      }),
    });
    if (!mirrorRes.ok) {
      await callSupabaseRest(supabaseCfg, 'app_remote_control?id=eq.global', {
        method: 'PATCH',
        headers: {
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          app_enabled: remoteMirror.appEnabled,
          disabled_message: remoteMirror.disabledMessage,
          updated_at: nextConfig.updated_at,
        }),
      });
    }
  }

  return { systemConfig: nextConfig, supabaseSynced, syncWarning };
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const method = (req.method || 'GET').toUpperCase();

  if (method === 'GET') {
    const keyHashParam = getQueryParam(req, 'keyHash');
    const masterHash = parseConfiguredMasterKeyHash();
    const configuredHashes = parseConfiguredEnvLicenseHashes();
    const [dbStatus, systemConfig] = await Promise.all([
      inspectDatabaseLicenseStatus(keyHashParam),
      inspectAppSystemConfig(),
    ]);
    const remoteControl = computeRemoteControlFromConfig(systemConfig);
    const bootstrapAvailable =
      !masterHash && configuredHashes.length === 0 && dbStatus.totalDatabaseLicenses === 0;

    const matchesMasterEnv = Boolean(
      masterHash && keyHashParam && timingSafeHexEqual(masterHash, keyHashParam)
    );
    const matchesAppEnv = Boolean(
      keyHashParam && configuredHashes.some((envHash) => timingSafeHexEqual(envHash, keyHashParam))
    );

    if (
      !dbStatus.hasActiveDatabaseLicense &&
      keyHashParam &&
      dbStatus.matchedStatus !== 'revoked' &&
      dbStatus.matchedStatus !== 'expired' &&
      (matchesMasterEnv || matchesAppEnv)
    ) {
      const nowIso = new Date().toISOString();
      res.status(200).json({
        ok: true,
        hasActiveDatabaseLicense: true,
        matchedStatus: 'active',
        bootstrapAvailable: false,
        developerKeyConfigured: Boolean(masterHash),
        systemConfig,
        remoteAppEnabled: remoteControl.appEnabled,
        remoteDisabledMessage: remoteControl.disabledMessage,
        remoteControlUpdatedAt: remoteControl.updatedAt,
        activeLicense: {
          licenseKeyMasked: matchesMasterEnv ? 'MASTER-••••-KEY' : 'ENV-••••-ACTIVE',
          keyHash: keyHashParam.trim().toLowerCase(),
          holderName: matchesMasterEnv ? 'Developer Master License' : 'Perumahan Saung Kebun',
          status: 'active',
          activatedAt: nowIso,
          expiresAt: null,
        },
      });
      return;
    }

    res.status(200).json({
      ok: true,
      hasActiveDatabaseLicense: dbStatus.hasActiveDatabaseLicense,
      matchedStatus: dbStatus.matchedStatus,
      bootstrapAvailable,
      developerKeyConfigured: Boolean(masterHash),
      systemConfig,
      remoteAppEnabled: remoteControl.appEnabled,
      remoteDisabledMessage: remoteControl.disabledMessage,
      remoteControlUpdatedAt: remoteControl.updatedAt,
      activeLicense: dbStatus.activeLicense,
    });
    return;
  }

  if (method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Metode tidak diizinkan.' });
    return;
  }

  const body = await parseJsonBody(req);
  if (!body) {
    res.status(400).json({ ok: false, error: 'Payload JSON tidak valid.' });
    return;
  }

  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'verify';

  // Konsol Super Admin (/superadmin-console) — Autentikasi via DEVELOPER_MASTER_KEY
  if (action === 'dev_auth') {
    const masterHash = parseConfiguredMasterKeyHash();
    if (!masterHash) {
      res.status(503).json({
        ok: false,
        developerKeyConfigured: false,
        error:
          'Variabel server DEVELOPER_MASTER_KEY belum dikonfigurasi di Settings → Secrets.',
      });
      return;
    }

    const clientKey = getClientKey(req);
    if (isDevAuthRateLimited(clientKey)) {
      res.status(429).json({
        ok: false,
        error: 'Terlalu banyak percobaan kode master. Tunggu beberapa menit sebelum mencoba lagi.',
      });
      return;
    }

    const rawMasterInput = typeof body.masterKey === 'string' ? body.masterKey : '';
    const normalizedInput = normalizeLicenseKey(rawMasterInput);
    if (!normalizedInput || normalizedInput.length > 128) {
      recordDevAuthFailure(clientKey);
      res.status(400).json({
        ok: false,
        error: 'Masukkan kode DEVELOPER_MASTER_KEY yang valid.',
      });
      return;
    }

    const candidateHash = sha256Hex(normalizedInput);
    if (!timingSafeHexEqual(masterHash, candidateHash)) {
      recordDevAuthFailure(clientKey);
      res.status(401).json({
        ok: false,
        error: 'Kode DEVELOPER_MASTER_KEY tidak cocok.',
      });
      return;
    }

    clearDevAuthFailures(clientKey);
    const sessionToken = issueDeveloperSessionToken();
    const [dbStatus, systemConfig, licenses] = await Promise.all([
      inspectDatabaseLicenseStatus(),
      inspectAppSystemConfig(),
      inspectAllLicensesForDeveloper(),
    ]);
    const remoteControl = computeRemoteControlFromConfig(systemConfig);
    const supabaseCfgForAuth = getSupabaseServerConfig();

    res.status(200).json({
      ok: true,
      token: sessionToken.token,
      expiresAt: sessionToken.expiresAt,
      developerKeyConfigured: true,
      supabaseServiceRoleConfigured: Boolean(supabaseCfgForAuth?.isServiceRole),
      supabaseKeyDiagnostic: supabaseCfgForAuth?.keyDiagnostic,
      systemConfig,
      remoteAppEnabled: remoteControl.appEnabled,
      remoteDisabledMessage: remoteControl.disabledMessage,
      remoteControlUpdatedAt: remoteControl.updatedAt,
      edition: systemConfig.app_mode === 'pro' ? 'pro' : 'trial',
      activeLicense: dbStatus.activeLicense,
      totalLicenses: Math.max(dbStatus.totalDatabaseLicenses, licenses.length),
      licenses,
    });
    return;
  }

  if (action === 'dev_status' || action === 'dev_list_keys') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }
    const [dbStatus, systemConfig, licenses] = await Promise.all([
      inspectDatabaseLicenseStatus(),
      inspectAppSystemConfig(),
      inspectAllLicensesForDeveloper(),
    ]);
    const remoteControl = computeRemoteControlFromConfig(systemConfig);
    const supabaseCfgForStatus = getSupabaseServerConfig();
    res.status(200).json({
      ok: true,
      developerKeyConfigured: true,
      supabaseServiceRoleConfigured: Boolean(supabaseCfgForStatus?.isServiceRole),
      supabaseKeyDiagnostic: supabaseCfgForStatus?.keyDiagnostic,
      systemConfig,
      remoteAppEnabled: remoteControl.appEnabled,
      remoteDisabledMessage: remoteControl.disabledMessage,
      remoteControlUpdatedAt: remoteControl.updatedAt,
      edition: systemConfig.app_mode === 'pro' ? 'pro' : 'trial',
      activeLicense: dbStatus.activeLicense,
      totalLicenses: Math.max(dbStatus.totalDatabaseLicenses, licenses.length),
      licenses,
    });
    return;
  }

  if (action === 'dev_set_system_config') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }

    const patch: Partial<AppSystemConfig> = {};

    if (typeof body.app_mode === 'string') {
      const m = body.app_mode.trim().toLowerCase();
      if (m !== 'pro' && m !== 'trial' && m !== 'dev') {
        res.status(400).json({
          ok: false,
          error: 'Mode aplikasi harus "pro", "trial", atau "dev".',
        });
        return;
      }
      patch.app_mode = m;
    }

    if (typeof body.is_locked === 'boolean') {
      patch.is_locked = body.is_locked;
    }

    if (body.lock_message !== undefined) {
      patch.lock_message =
        typeof body.lock_message === 'string' && body.lock_message.trim()
          ? body.lock_message.trim().slice(0, 280)
          : null;
    }

    if (body.trial_expires_at !== undefined) {
      if (body.trial_expires_at === null || body.trial_expires_at === '') {
        patch.trial_expires_at = null;
      } else {
        const parsed = normalizeIsoTimestampOrNull(body.trial_expires_at);
        if (!parsed) {
          res.status(400).json({
            ok: false,
            error: 'Format tanggal batas Trial (trial_expires_at) tidak valid.',
          });
          return;
        }
        patch.trial_expires_at = parsed;
      }
    }

    if (body.active_license_key !== undefined) {
      patch.active_license_key =
        typeof body.active_license_key === 'string' && body.active_license_key.trim()
          ? body.active_license_key.trim().slice(0, 64)
          : null;
    }

    const persisted = await persistAppSystemConfig(patch);
    const { systemConfig, supabaseSynced, syncWarning } = persisted;
    const remoteControl = computeRemoteControlFromConfig(systemConfig);

    res.status(200).json({
      ok: true,
      systemConfig,
      supabaseSynced,
      syncWarning,
      remoteAppEnabled: remoteControl.appEnabled,
      remoteDisabledMessage: remoteControl.disabledMessage,
      remoteControlUpdatedAt: remoteControl.updatedAt,
    });
    return;
  }

  if (action === 'dev_set_app_enabled') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }
    const currentConfig = await inspectAppSystemConfig();
    const nextEnabled =
      typeof body.enabled === 'boolean'
        ? body.enabled
        : currentConfig.app_mode !== 'dev' && !currentConfig.is_locked;

    const rawMsg =
      typeof body.lock_message === 'string'
        ? body.lock_message
        : typeof body.lockMessage === 'string'
          ? body.lockMessage
          : typeof body.disabledMessage === 'string'
            ? body.disabledMessage
            : currentConfig.lock_message || '';
    const message = rawMsg.trim() ? rawMsg.trim().slice(0, 280) : null;

    const persisted = await persistAppSystemConfig({
      app_mode: nextEnabled
        ? currentConfig.app_mode === 'dev'
          ? 'pro'
          : currentConfig.app_mode
        : 'dev',
      is_locked: !nextEnabled,
      lock_message: message,
    });
    const { systemConfig, supabaseSynced, syncWarning } = persisted;
    const remoteControl = computeRemoteControlFromConfig(systemConfig);

    res.status(200).json({
      ok: true,
      systemConfig,
      supabaseSynced,
      syncWarning,
      remoteAppEnabled: remoteControl.appEnabled,
      remoteDisabledMessage: remoteControl.disabledMessage,
      remoteControlUpdatedAt: remoteControl.updatedAt,
    });
    return;
  }

  const applyLicenseToSystemConfig = async (license: {
    licenseKeyMasked: string;
    expiresAt: string | null;
  }) => {
    const isTimed = Boolean(license.expiresAt);
    return persistAppSystemConfig({
      app_mode: isTimed ? 'trial' : 'pro',
      is_locked: false,
      trial_expires_at: isTimed ? license.expiresAt : null,
      active_license_key: license.licenseKeyMasked,
    });
  };

  if (action === 'dev_create_key') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }

    const customRaw = typeof body.licenseKey === 'string' ? body.licenseKey : '';
    const generatedKey = customRaw.trim()
      ? normalizeLicenseKey(customRaw)
      : generateFormattedLicenseKey();

    if (generatedKey.length < 6 || generatedKey.length > 128) {
      res.status(400).json({
        ok: false,
        error: 'Format license key minimal 6 karakter dan maksimal 128 karakter.',
      });
      return;
    }

    const customHolder =
      typeof body.holderName === 'string' && body.holderName.trim()
        ? body.holderName.trim().slice(0, 100)
        : 'Perumahan Saung Kebun';

    const requestedKeyType =
      typeof body.keyType === 'string' ? body.keyType.trim().toLowerCase() : '';
    const rawDurationDays =
      typeof body.durationDays === 'number'
        ? body.durationDays
        : typeof body.durationDays === 'string' && body.durationDays.trim()
          ? Number(body.durationDays)
          : NaN;
    const rawExpiresAt =
      typeof body.expiresAt === 'string' && body.expiresAt.trim() ? body.expiresAt.trim() : null;

    let resolvedExpiresAt: string | null = null;
    if (requestedKeyType === 'timed' || rawExpiresAt || (Number.isFinite(rawDurationDays) && rawDurationDays > 0)) {
      if (rawExpiresAt) {
        const parsedIso = normalizeIsoTimestampOrNull(rawExpiresAt);
        if (!parsedIso || Date.parse(parsedIso) <= Date.now()) {
          res.status(400).json({
            ok: false,
            error: 'Tanggal berakhir Key Aktivasi Berjangka harus valid dan di masa mendatang.',
          });
          return;
        }
        resolvedExpiresAt = parsedIso;
      } else if (Number.isFinite(rawDurationDays) && rawDurationDays >= 1 && rawDurationDays <= 3650) {
        resolvedExpiresAt = new Date(
          Date.now() + Math.round(rawDurationDays) * 24 * 60 * 60 * 1000
        ).toISOString();
      } else {
        res.status(400).json({
          ok: false,
          error: 'Tentukan durasi (1–3650 hari) atau tanggal berakhir untuk Key Aktivasi Berjangka.',
        });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const record: StoredServerLicense = {
      licenseKeyHash: sha256Hex(generatedKey),
      licenseKeyMasked: maskLicenseKey(generatedKey),
      holderName: customHolder,
      status: 'active',
      deviceLabel: resolvedExpiresAt
        ? 'Key Aktivasi Berjangka (Super Admin)'
        : 'Key Aktivasi Pro Selamanya (Super Admin)',
      activatedAt: nowIso,
      expiresAt: resolvedExpiresAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await persistLicenseToDatabaseAndStore(record);
    let systemConfig = await inspectAppSystemConfig();
    let supabaseSynced = true;
    let syncWarning: string | undefined;
    if (body.activateImmediately === true) {
      const persisted = await applyLicenseToSystemConfig(record);
      systemConfig = persisted.systemConfig;
      supabaseSynced = persisted.supabaseSynced;
      syncWarning = persisted.syncWarning;
    }
    const licenses = await inspectAllLicensesForDeveloper();

    res.status(201).json({
      ok: true,
      generatedKey,
      license: toPublicLicense(record),
      systemConfig,
      supabaseSynced,
      syncWarning,
      licenses,
    });
    return;
  }

  if (action === 'dev_activate_key') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }

    const targetHash =
      typeof body.keyHash === 'string' ? body.keyHash.trim().toLowerCase() : '';
    if (!/^[0-9a-f]{64}$/.test(targetHash)) {
      res.status(400).json({
        ok: false,
        error: 'Parameter keyHash lisensi tidak valid.',
      });
      return;
    }

    const allLicenses = await inspectAllLicensesForDeveloper();
    const target = allLicenses.find((item) => timingSafeHexEqual(item.licenseKeyHash, targetHash));
    if (!target) {
      res.status(404).json({ ok: false, error: 'License key tidak ditemukan.' });
      return;
    }

    if (target.status === 'expired' || isExpired(target.expiresAt)) {
      res.status(400).json({
        ok: false,
        error: 'Key aktivasi berjangka ini sudah kedaluwarsa. Buat key baru untuk mengaktifkan.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedRecord: StoredServerLicense = {
      ...target,
      status: 'active',
      activatedAt: nowIso,
      updatedAt: nowIso,
    };
    await persistLicenseToDatabaseAndStore(updatedRecord);

    const { systemConfig, supabaseSynced, syncWarning } = await applyLicenseToSystemConfig(
      updatedRecord
    );
    const licenses = await inspectAllLicensesForDeveloper();

    res.status(200).json({
      ok: true,
      systemConfig,
      supabaseSynced,
      syncWarning,
      activeLicense: toPublicLicense(updatedRecord),
      licenses,
    });
    return;
  }

  if (action === 'dev_revoke_key') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }

    const targetHash =
      typeof body.keyHash === 'string' ? body.keyHash.trim().toLowerCase() : '';
    if (!/^[0-9a-f]{64}$/.test(targetHash)) {
      res.status(400).json({
        ok: false,
        error: 'Parameter keyHash lisensi tidak valid.',
      });
      return;
    }

    const allLicenses = await inspectAllLicensesForDeveloper();
    const target = allLicenses.find((item) => timingSafeHexEqual(item.licenseKeyHash, targetHash));
    if (!target) {
      res.status(404).json({ ok: false, error: 'License key tidak ditemukan.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedRecord: StoredServerLicense = {
      ...target,
      status: 'revoked',
      updatedAt: nowIso,
    };
    await persistLicenseToDatabaseAndStore(updatedRecord);

    const currentConfig = await inspectAppSystemConfig();
    const systemConfig =
      currentConfig.active_license_key === target.licenseKeyMasked
        ? (await persistAppSystemConfig({ active_license_key: null })).systemConfig
        : currentConfig;

    const licenses = await inspectAllLicensesForDeveloper();

    res.status(200).json({
      ok: true,
      systemConfig,
      licenses,
    });
    return;
  }

  if (action === 'dev_delete_key') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }

    const targetHash =
      typeof body.keyHash === 'string' ? body.keyHash.trim().toLowerCase() : '';
    if (!/^[0-9a-f]{64}$/.test(targetHash)) {
      res.status(400).json({
        ok: false,
        error: 'Parameter keyHash lisensi tidak valid.',
      });
      return;
    }

    const beforeLicenses = await inspectAllLicensesForDeveloper();
    const deleted = beforeLicenses.find((item) => timingSafeHexEqual(item.licenseKeyHash, targetHash));

    await deleteLicenseFromDatabaseAndStore(targetHash);
    const currentConfig = await inspectAppSystemConfig();
    const systemConfig =
      deleted && currentConfig.active_license_key === deleted.licenseKeyMasked
        ? (await persistAppSystemConfig({ active_license_key: null })).systemConfig
        : currentConfig;

    const [dbStatus, licenses] = await Promise.all([
      inspectDatabaseLicenseStatus(),
      inspectAllLicensesForDeveloper(),
    ]);

    res.status(200).json({
      ok: true,
      systemConfig,
      edition: systemConfig.app_mode === 'pro' ? 'pro' : 'trial',
      activeLicense: dbStatus.activeLicense,
      licenses,
    });
    return;
  }

  if (action === 'dev_set_edition') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi Super Admin tidak valid atau telah berakhir.',
      });
      return;
    }
    const targetEdition =
      typeof body.edition === 'string' ? body.edition.trim().toLowerCase() : '';
    if (targetEdition !== 'pro' && targetEdition !== 'trial') {
      res.status(400).json({ ok: false, error: 'Pilihan edisi harus "pro" atau "trial".' });
      return;
    }

    const { systemConfig, supabaseSynced, syncWarning } = await persistAppSystemConfig({
      app_mode: targetEdition,
      is_locked: false,
    });
    const licenses = await inspectAllLicensesForDeveloper();
    res.status(200).json({
      ok: true,
      edition: targetEdition,
      systemConfig,
      supabaseSynced,
      syncWarning,
      licenses,
    });
    return;
  }

  if (action === 'deactivate') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(403).json({
        ok: false,
        error: 'Penonaktifan lisensi hanya diizinkan dari konsol Super Admin.',
      });
      return;
    }

    const targetHash =
      typeof body.keyHash === 'string' ? body.keyHash.trim().toLowerCase() : '';
    const current = readServerLicenseStore();
    const updatedStore = targetHash
      ? current.filter((item) => !timingSafeHexEqual(item.licenseKeyHash, targetHash))
      : [];
    writeServerLicenseStore(updatedStore);

    const supabaseCfg = getSupabaseServerConfig();
    if (supabaseCfg && supabaseCfg.isServiceRole && /^[0-9a-f]{64}$/.test(targetHash)) {
      await callSupabaseRest(
        supabaseCfg,
        `app_licenses?license_key_hash=eq.${encodeURIComponent(targetHash)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'revoked',
            updated_at: new Date().toISOString(),
          }),
        }
      );
    }

    const { systemConfig } = await persistAppSystemConfig({
      app_mode: 'trial',
      is_locked: false,
      active_license_key: null,
    });

    res.status(200).json({ ok: true, systemConfig });
    return;
  }

  const rawKey = typeof body.licenseKey === 'string' ? body.licenseKey : '';
  const normalizedKey = normalizeLicenseKey(rawKey);
  const holderName =
    typeof body.holderName === 'string' && body.holderName.trim()
      ? body.holderName.trim().slice(0, 100)
      : 'Perumahan Saung Kebun';
  const deviceLabel =
    typeof body.deviceLabel === 'string' && body.deviceLabel.trim()
      ? body.deviceLabel.trim().slice(0, 120)
      : null;

  if (normalizedKey.length < 6 || normalizedKey.length > 128) {
    res.status(400).json({
      ok: false,
      error: 'Format license key minimal 6 karakter dan maksimal 128 karakter.',
    });
    return;
  }

  const candidateHash = sha256Hex(normalizedKey);
  const maskedKey = maskLicenseKey(normalizedKey);
  const masterHash = parseConfiguredMasterKeyHash();
  const configuredHashes = parseConfiguredEnvLicenseHashes();

  if (action === 'bootstrap') {
    const dbStatus = await inspectDatabaseLicenseStatus();
    if (masterHash || configuredHashes.length > 0 || dbStatus.totalDatabaseLicenses > 0) {
      res.status(409).json({
        ok: false,
        error: 'Lisensi awal sudah terdaftar di server. Masukkan key aktivasi atau Developer Master Key yang valid.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const record: StoredServerLicense = {
      licenseKeyHash: candidateHash,
      licenseKeyMasked: maskedKey,
      holderName,
      status: 'active',
      deviceLabel,
      activatedAt: nowIso,
      expiresAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await persistLicenseToDatabaseAndStore(record);
    res.status(201).json({
      ok: true,
      license: toPublicLicense(record),
    });
    return;
  }

  // 1. Cek kecocokan terhadap ENV DEVELOPER_MASTER_KEY (selalu dapat mengaktifkan Versi Pro)
  const matchedMaster = Boolean(masterHash && timingSafeHexEqual(masterHash, candidateHash));
  if (matchedMaster) {
    const nowIso = new Date().toISOString();
    const record: StoredServerLicense = {
      licenseKeyHash: candidateHash,
      licenseKeyMasked: maskedKey,
      holderName:
        typeof body.holderName === 'string' && body.holderName.trim()
          ? holderName
          : 'Developer Master License',
      status: 'active',
      deviceLabel,
      activatedAt: nowIso,
      expiresAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await persistLicenseToDatabaseAndStore(record);
    const { systemConfig } = await applyLicenseToSystemConfig(record);
    res.status(200).json({
      ok: true,
      license: toPublicLicense(record),
      systemConfig,
      activationTier: 'pro_lifetime',
    });
    return;
  }

  // 2. Cek kecocokan terhadap ENV APP_LICENSE_KEYS / APP_LICENSE_KEY
  const matchedEnv = configuredHashes.some((envHash) => timingSafeHexEqual(envHash, candidateHash));
  if (matchedEnv) {
    const nowIso = new Date().toISOString();
    const record: StoredServerLicense = {
      licenseKeyHash: candidateHash,
      licenseKeyMasked: maskedKey,
      holderName,
      status: 'active',
      deviceLabel,
      activatedAt: nowIso,
      expiresAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await persistLicenseToDatabaseAndStore(record);
    const { systemConfig } = await applyLicenseToSystemConfig(record);
    res.status(200).json({
      ok: true,
      license: toPublicLicense(record),
      systemConfig,
      activationTier: 'pro_lifetime',
    });
    return;
  }

  // 3. Cek kecocokan terhadap database Supabase / RPC / server store
  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg) {
    const rpcRes = await callSupabaseRest(supabaseCfg, 'rpc/verify_and_activate_license', {
      method: 'POST',
      body: JSON.stringify({
        p_key_hash: candidateHash,
        p_device_label: deviceLabel,
      }),
    });
    if (rpcRes.ok && rpcRes.data && typeof rpcRes.data === 'object') {
      const payload = rpcRes.data as {
        ok?: boolean;
        error?: string;
        license?: ReturnType<typeof toPublicLicense>;
      };
      if (payload.ok && payload.license) {
        await persistLicenseToDatabaseAndStore({
          licenseKeyHash: payload.license.keyHash,
          licenseKeyMasked: payload.license.licenseKeyMasked,
          holderName: payload.license.holderName,
          status: 'active',
          deviceLabel,
          activatedAt: payload.license.activatedAt,
          expiresAt: payload.license.expiresAt,
          createdAt: payload.license.activatedAt,
          updatedAt: new Date().toISOString(),
        });
        const { systemConfig } = await applyLicenseToSystemConfig(payload.license);
        res.status(200).json({
          ok: true,
          license: payload.license,
          systemConfig,
          activationTier: payload.license.expiresAt ? 'timed' : 'pro_lifetime',
        });
        return;
      }
      if (payload.error && !payload.error.includes('tidak terdaftar')) {
        res.status(403).json({ ok: false, error: payload.error });
        return;
      }
    }
  }

  const dbCheck = await inspectDatabaseLicenseStatus(candidateHash);
  if (dbCheck.matchedStatus === 'revoked') {
    res.status(403).json({ ok: false, error: 'License key telah dinonaktifkan.' });
    return;
  }
  if (dbCheck.matchedStatus === 'expired') {
    res.status(403).json({ ok: false, error: 'License key sudah kedaluwarsa.' });
    return;
  }
  if (dbCheck.matchedStatus === 'active' && dbCheck.activeLicense) {
    const { systemConfig } = await applyLicenseToSystemConfig(dbCheck.activeLicense);
    res.status(200).json({
      ok: true,
      license: dbCheck.activeLicense,
      systemConfig,
      activationTier: dbCheck.activeLicense.expiresAt ? 'timed' : 'pro_lifetime',
    });
    return;
  }

  res.status(401).json({
    ok: false,
    error: 'Key aktivasi tidak valid atau tidak terdaftar.',
  });
}
