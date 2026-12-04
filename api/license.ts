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

export interface RemoteAppControlState {
  appEnabled: boolean;
  disabledMessage: string | null;
  updatedAt: string | null;
}

interface ServerLicenseStorePayload {
  licenses: StoredServerLicense[];
  remoteControl?: RemoteAppControlState;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LICENSE_STORE_FILE = path.resolve(DATA_DIR, 'license-store.json');
let memoryLicenses: StoredServerLicense[] = [];
let memoryRemoteControl: RemoteAppControlState = {
  appEnabled: true,
  disabledMessage: null,
  updatedAt: null,
};

const EPHEMERAL_DEV_SIGNING_SECRET = crypto.randomBytes(32);
const DEV_TOKEN_TTL_MS = 30 * 60 * 1000;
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
} {
  try {
    const storePath = resolveSafeStorePath();
    if (!fs.existsSync(storePath)) {
      return { licenses: memoryLicenses, remoteControl: memoryRemoteControl };
    }
    const raw = fs.readFileSync(storePath, 'utf-8').trim();
    if (!raw) return { licenses: memoryLicenses, remoteControl: memoryRemoteControl };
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
    if (parsed.remoteControl && typeof parsed.remoteControl === 'object') {
      memoryRemoteControl = sanitizeRemoteControlState(parsed.remoteControl);
    }
  } catch {
    // Fallback ke memori bila filesystem read-only (mis. serverless Vercel)
  }
  return { licenses: memoryLicenses, remoteControl: memoryRemoteControl };
}

function readServerLicenseStore(): StoredServerLicense[] {
  return readServerStoreSnapshot().licenses;
}

function readServerRemoteControlStore(): RemoteAppControlState {
  return readServerStoreSnapshot().remoteControl;
}

function writeServerStoreSnapshot(
  licenses: StoredServerLicense[],
  remoteControl: RemoteAppControlState
): void {
  memoryLicenses = licenses;
  memoryRemoteControl = remoteControl;
  try {
    const storePath = resolveSafeStorePath();
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      storePath,
      JSON.stringify({ licenses, remoteControl }, null, 2),
      'utf-8'
    );
  } catch {
    // Abaikan jika runtime bersifat read-only (Vercel); database Supabase tetap menjadi penyimpan utama
  }
}

function writeServerLicenseStore(licenses: StoredServerLicense[]): void {
  const currentControl = readServerRemoteControlStore();
  writeServerStoreSnapshot(licenses, currentControl);
}

function writeServerRemoteControlStore(remoteControl: RemoteAppControlState): void {
  const currentLicenses = readServerLicenseStore();
  writeServerStoreSnapshot(currentLicenses, remoteControl);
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

function getSupabaseServerConfig(): {
  url: string;
  apiKey: string;
  isServiceRole: boolean;
} | null {
  const url = sanitizeEnvValue(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL).replace(
    /\/+$/,
    ''
  );
  const serviceKey = sanitizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const anonKey = sanitizeEnvValue(process.env.VITE_SUPABASE_ANON_KEY);
  if (!url || (!serviceKey && !anonKey)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return { url, apiKey: serviceKey || anonKey, isServiceRole: Boolean(serviceKey) };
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
        Authorization: `Bearer ${cfg.apiKey}`,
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

async function inspectRemoteAppControl(): Promise<RemoteAppControlState> {
  const localControl = readServerRemoteControlStore();
  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg) {
    const rpcRes = await callSupabaseRest(supabaseCfg, 'rpc/get_remote_app_status', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (rpcRes.ok && rpcRes.data && typeof rpcRes.data === 'object') {
      const remote = sanitizeRemoteControlState(rpcRes.data);
      writeServerRemoteControlStore(remote);
      return remote;
    }
    if (supabaseCfg.isServiceRole) {
      const tableRes = await callSupabaseRest(
        supabaseCfg,
        'app_remote_control?id=eq.global&select=app_enabled,disabled_message,updated_at&limit=1',
        { method: 'GET' }
      );
      if (tableRes.ok && Array.isArray(tableRes.data) && tableRes.data[0]) {
        const row = tableRes.data[0] as {
          app_enabled?: boolean;
          disabled_message?: string | null;
          updated_at?: string | null;
        };
        const remote = sanitizeRemoteControlState({
          appEnabled: row.app_enabled,
          disabledMessage: row.disabled_message,
          updatedAt: row.updated_at,
        });
        writeServerRemoteControlStore(remote);
        return remote;
      }
    }
  }
  return localControl;
}

async function persistRemoteAppControl(
  appEnabled: boolean,
  disabledMessage: string | null
): Promise<RemoteAppControlState> {
  const previous = readServerRemoteControlStore();
  const cleanMsg =
    typeof disabledMessage === 'string' && disabledMessage.trim()
      ? disabledMessage.trim().slice(0, 280)
      : previous.disabledMessage;

  const nextState: RemoteAppControlState = {
    appEnabled,
    disabledMessage: cleanMsg || null,
    updatedAt: new Date().toISOString(),
  };
  writeServerRemoteControlStore(nextState);

  const supabaseCfg = getSupabaseServerConfig();
  if (supabaseCfg && supabaseCfg.isServiceRole) {
    await callSupabaseRest(supabaseCfg, 'app_remote_control?on_conflict=id', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        id: 'global',
        app_enabled: nextState.appEnabled,
        disabled_message: nextState.disabledMessage,
        updated_at: nextState.updatedAt,
      }),
    });
  }

  return nextState;
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const method = (req.method || 'GET').toUpperCase();

  if (method === 'GET') {
    const keyHashParam = getQueryParam(req, 'keyHash');
    const masterHash = parseConfiguredMasterKeyHash();
    const configuredHashes = parseConfiguredEnvLicenseHashes();
    const [dbStatus, remoteControl] = await Promise.all([
      inspectDatabaseLicenseStatus(keyHashParam),
      inspectRemoteAppControl(),
    ]);
    const bootstrapAvailable =
      !masterHash && configuredHashes.length === 0 && dbStatus.totalDatabaseLicenses === 0;

    const matchesMasterEnv = Boolean(
      masterHash && keyHashParam && timingSafeHexEqual(masterHash, keyHashParam)
    );
    const matchesAppEnv = Boolean(
      keyHashParam && configuredHashes.some((envHash) => timingSafeHexEqual(envHash, keyHashParam))
    );

    // Jika keyHash cocok dengan DEVELOPER_MASTER_KEY atau APP_LICENSE_KEYS namun belum tersimpan di DB, anggap aktif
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

  // Panel Kendali Pembuat — Autentikasi via DEVELOPER_MASTER_KEY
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
    const [dbStatus, remoteControl, licenses] = await Promise.all([
      inspectDatabaseLicenseStatus(),
      inspectRemoteAppControl(),
      inspectAllLicensesForDeveloper(),
    ]);

    res.status(200).json({
      ok: true,
      token: sessionToken.token,
      expiresAt: sessionToken.expiresAt,
      developerKeyConfigured: true,
      remoteAppEnabled: remoteControl.appEnabled,
      remoteDisabledMessage: remoteControl.disabledMessage,
      remoteControlUpdatedAt: remoteControl.updatedAt,
      edition: dbStatus.hasActiveDatabaseLicense ? 'pro' : 'trial',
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
        error: 'Sesi panel kendali pembuat tidak valid atau telah berakhir.',
      });
      return;
    }
    const [dbStatus, remoteControl, licenses] = await Promise.all([
      inspectDatabaseLicenseStatus(),
      inspectRemoteAppControl(),
      inspectAllLicensesForDeveloper(),
    ]);
    res.status(200).json({
      ok: true,
      developerKeyConfigured: true,
      remoteAppEnabled: remoteControl.appEnabled,
      remoteDisabledMessage: remoteControl.disabledMessage,
      remoteControlUpdatedAt: remoteControl.updatedAt,
      edition: dbStatus.hasActiveDatabaseLicense ? 'pro' : 'trial',
      activeLicense: dbStatus.activeLicense,
      totalLicenses: Math.max(dbStatus.totalDatabaseLicenses, licenses.length),
      licenses,
    });
    return;
  }

  if (action === 'dev_set_app_enabled') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi panel kendali pembuat tidak valid atau telah berakhir.',
      });
      return;
    }
    const currentControl = await inspectRemoteAppControl();
    const nextEnabled =
      typeof body.enabled === 'boolean' ? body.enabled : currentControl.appEnabled;

    const rawMsg =
      typeof body.lock_message === 'string'
        ? body.lock_message
        : typeof body.lockMessage === 'string'
          ? body.lockMessage
          : typeof body.disabledMessage === 'string'
            ? body.disabledMessage
            : currentControl.disabledMessage || '';
    const message = rawMsg.trim() ? rawMsg.trim().slice(0, 280) : null;

    const updated = await persistRemoteAppControl(nextEnabled, message);
    res.status(200).json({
      ok: true,
      remoteAppEnabled: updated.appEnabled,
      remoteDisabledMessage: updated.disabledMessage,
      remoteControlUpdatedAt: updated.updatedAt,
    });
    return;
  }

  if (action === 'dev_create_key') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi panel kendali pembuat tidak valid atau telah berakhir.',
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

    const nowIso = new Date().toISOString();
    const record: StoredServerLicense = {
      licenseKeyHash: sha256Hex(generatedKey),
      licenseKeyMasked: maskLicenseKey(generatedKey),
      holderName: customHolder,
      status: 'active',
      deviceLabel: 'Dibuat dari Panel Pembuat',
      activatedAt: nowIso,
      expiresAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await persistLicenseToDatabaseAndStore(record);
    const licenses = await inspectAllLicensesForDeveloper();

    res.status(201).json({
      ok: true,
      generatedKey,
      license: toPublicLicense(record),
      licenses,
    });
    return;
  }

  if (action === 'dev_delete_key') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi panel kendali pembuat tidak valid atau telah berakhir.',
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

    await deleteLicenseFromDatabaseAndStore(targetHash);
    const [dbStatus, licenses] = await Promise.all([
      inspectDatabaseLicenseStatus(),
      inspectAllLicensesForDeveloper(),
    ]);

    res.status(200).json({
      ok: true,
      edition: dbStatus.hasActiveDatabaseLicense ? 'pro' : 'trial',
      activeLicense: dbStatus.activeLicense,
      licenses,
    });
    return;
  }

  if (action === 'dev_set_edition') {
    if (!verifyDeveloperBearerToken(req)) {
      res.status(401).json({
        ok: false,
        error: 'Sesi panel kendali pembuat tidak valid atau telah berakhir.',
      });
      return;
    }
    const targetEdition =
      typeof body.edition === 'string' ? body.edition.trim().toLowerCase() : '';
    if (targetEdition !== 'pro' && targetEdition !== 'trial') {
      res.status(400).json({ ok: false, error: 'Pilihan edisi harus "pro" atau "trial".' });
      return;
    }

    if (targetEdition === 'pro') {
      const masterHash = parseConfiguredMasterKeyHash();
      if (!masterHash) {
        res.status(503).json({
          ok: false,
          error: 'DEVELOPER_MASTER_KEY belum dikonfigurasi di server.',
        });
        return;
      }
      const customHolder =
        typeof body.holderName === 'string' && body.holderName.trim()
          ? body.holderName.trim().slice(0, 100)
          : 'Developer Master License';
      const nowIso = new Date().toISOString();
      const record: StoredServerLicense = {
        licenseKeyHash: masterHash,
        licenseKeyMasked: 'MASTER-••••-DEV',
        holderName: customHolder,
        status: 'active',
        deviceLabel: 'Panel Kendali Pembuat',
        activatedAt: nowIso,
        expiresAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await persistLicenseToDatabaseAndStore(record);
      const licenses = await inspectAllLicensesForDeveloper();
      res.status(200).json({
        ok: true,
        edition: 'pro',
        activeLicense: toPublicLicense(record),
        licenses,
      });
      return;
    }

    // Kembalikan ke Versi Trial dengan mencabut lisensi aktif saat ini
    writeServerLicenseStore([]);
    const supabaseCfg = getSupabaseServerConfig();
    if (supabaseCfg && supabaseCfg.isServiceRole) {
      await callSupabaseRest(supabaseCfg, 'app_licenses?status=eq.active', {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'revoked',
          updated_at: new Date().toISOString(),
        }),
      });
    }
    const licenses = await inspectAllLicensesForDeveloper();
    res.status(200).json({
      ok: true,
      edition: 'trial',
      activeLicense: null,
      licenses,
    });
    return;
  }

  if (action === 'deactivate') {
    const rawRole = req.headers['x-user-role'] ?? req.headers['X-User-Role'];
    const callerRole = (Array.isArray(rawRole) ? rawRole[0] : rawRole || '').trim().toLowerCase();
    if (callerRole !== 'admin') {
      res.status(403).json({
        ok: false,
        error: 'Penonaktifan lisensi hanya diizinkan untuk akun Pengurus / Admin.',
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

    res.status(200).json({ ok: true });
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
    res.status(200).json({
      ok: true,
      license: toPublicLicense(record),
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
    res.status(200).json({
      ok: true,
      license: toPublicLicense(record),
    });
    return;
  }

  // 2. Cek kecocokan terhadap database Supabase / RPC / server store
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
        res.status(200).json({ ok: true, license: payload.license });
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
    res.status(200).json({ ok: true, license: dbCheck.activeLicense });
    return;
  }

  res.status(401).json({
    ok: false,
    error: 'License key tidak valid atau tidak terdaftar.',
  });
}
