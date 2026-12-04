import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  PowerOff,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import bgLoginAsset from '../assets/bg-login.jpg';
import { BrandLogo } from './BrandLogo';
import { SuperAdminConsolePage } from './SuperAdminConsolePage';
import { useAppBrand } from '../lib/brandContext';
import {
  checkLicenseAccess,
  deactivateLicense,
  fetchDeveloperControlStatus,
  isTrialConfigExpired,
  LICENSE_STORAGE_KEY,
  readStoredLicense,
  readStoredSystemConfig,
  registerInitialLicenseKey,
  REMOTE_CONTROL_STORAGE_KEY,
  subscribeRemoteAppControlRealtime,
  SYSTEM_CONFIG_STORAGE_KEY,
  verifyAndActivateLicense,
  type ActiveLicenseRecord,
  type AppSystemConfig,
  type LicenseActivationResult,
} from '../lib/licenseService';
import {
  clearSuperAdminSession,
  hasStoredSuperAdminSession,
  isSuperAdminConsoleRoute,
  loadEncryptedSuperAdminSession,
  navigateOutOfSuperAdminConsole,
  navigateToSuperAdminConsole,
  SUPERADMIN_ROUTE_EVENT,
  SUPERADMIN_SESSION_EVENT,
} from '../lib/superAdminSession';

export type AppLicenseEdition = 'trial' | 'pro';

interface LicenseContextValue {
  edition: AppLicenseEdition;
  isPro: boolean;
  checking: boolean;
  activeLicense: ActiveLicenseRecord | null;
  bootstrapAvailable: boolean;
  systemConfig: AppSystemConfig;
  remoteAppEnabled: boolean;
  remoteDisabledMessage: string | null;
  lastReason?: 'missing' | 'revoked' | 'expired' | 'invalid';
  activateKey: (licenseKey: string) => Promise<LicenseActivationResult>;
  registerInitialKey: (
    licenseKey: string,
    holderName?: string
  ) => Promise<LicenseActivationResult>;
  resetToTrial: (callerRole?: 'admin' | 'warga' | 'petugas') => Promise<{ ok: boolean; error?: string }>;
  refreshLicense: () => Promise<void>;
  openDeveloperPanel: () => void;
}

const LicenseContext = createContext<LicenseContextValue>({
  edition: 'trial',
  isPro: false,
  checking: false,
  activeLicense: null,
  bootstrapAvailable: false,
  systemConfig: readStoredSystemConfig(),
  remoteAppEnabled: true,
  remoteDisabledMessage: null,
  activateKey: async () => ({ ok: false, error: 'Layanan lisensi belum siap.' }),
  registerInitialKey: async () => ({ ok: false, error: 'Layanan lisensi belum siap.' }),
  resetToTrial: async () => ({ ok: false, error: 'Layanan lisensi belum siap.' }),
  refreshLicense: async () => undefined,
  openDeveloperPanel: () => undefined,
});

export function useAppLicense(): LicenseContextValue {
  return useContext(LicenseContext);
}

interface LicenseKeyGuardProps {
  children: React.ReactNode;
  enforceBlocking?: boolean;
}

type GuardStatus = 'checking' | 'blocked' | 'active';

function formatTrialCountdown(expiresAt: string | null, nowMs: number): string | null {
  if (!expiresAt) return null;
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return null;
  const diffMs = target - nowMs;
  if (diffMs <= 0) return 'Masa uji coba berakhir';
  const totalMinutes = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `Sisa ${days} hari ${hours} jam`;
  if (hours > 0) return `Sisa ${hours} jam ${mins} menit`;
  return `Sisa ${mins} menit`;
}

function isSameSystemConfig(a: AppSystemConfig, b: AppSystemConfig): boolean {
  return (
    a.app_mode === b.app_mode &&
    a.is_locked === b.is_locked &&
    (a.lock_message ?? null) === (b.lock_message ?? null) &&
    (a.trial_expires_at ?? null) === (b.trial_expires_at ?? null) &&
    (a.active_license_key ?? null) === (b.active_license_key ?? null) &&
    (a.updated_at ?? null) === (b.updated_at ?? null)
  );
}

export function LicenseKeyGuard({
  children,
  enforceBlocking = false,
}: LicenseKeyGuardProps) {
  const { brand } = useAppBrand();

  const [isSuperAdminRoute, setIsSuperAdminRoute] = useState<boolean>(() =>
    isSuperAdminConsoleRoute()
  );
  const [superAdminVerified, setSuperAdminVerified] = useState<boolean>(false);
  const [superAdminChecking, setSuperAdminChecking] = useState<boolean>(() =>
    hasStoredSuperAdminSession()
  );
  const inFlightCheckRef = useRef<Promise<void> | null>(null);
  const hasCompletedInitialCheckRef = useRef<boolean>(false);

  const [status, setStatus] = useState<GuardStatus>(() => {
    const cached = readStoredLicense();
    if (cached) return 'active';
    return enforceBlocking ? 'checking' : 'active';
  });
  const [checking, setChecking] = useState<boolean>(true);
  const [activeLicense, setActiveLicense] = useState<ActiveLicenseRecord | null>(() =>
    readStoredLicense()
  );
  const [systemConfig, setSystemConfig] = useState<AppSystemConfig>(() =>
    readStoredSystemConfig()
  );
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const [lastReason, setLastReason] = useState<
    'missing' | 'revoked' | 'expired' | 'invalid' | undefined
  >(undefined);
  const [licenseInput, setLicenseInput] = useState('');
  const [holderInput, setHolderInput] = useState('Perumahan Saung Kebun');
  const [showKey, setShowKey] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [bootstrapAvailable, setBootstrapAvailable] = useState(false);
  const [bootstrapMode, setBootstrapMode] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Sinkronkan rute terisolasi /superadmin, /superadmin-console, atau ?mode=superadmin
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncRoute = () => {
      setIsSuperAdminRoute(isSuperAdminConsoleRoute());
    };
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener(SUPERADMIN_ROUTE_EVENT, syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener(SUPERADMIN_ROUTE_EVENT, syncRoute);
    };
  }, []);

  // Verifikasi sesi terenkripsi Super Admin di server agar bypass Dev Mode aman & otentik
  const verifySuperAdminBypass = useCallback(async () => {
    let timeoutId: number | null = null;
    try {
      const stored = await Promise.race([
        loadEncryptedSuperAdminSession(),
        new Promise<null>((resolve) => {
          timeoutId = window.setTimeout(() => resolve(null), 7000);
        }),
      ]);
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (!stored) {
        setSuperAdminVerified(false);
        return;
      }

      const res = await fetchDeveloperControlStatus(stored.token, 7000);
      if (res.ok && res.snapshot) {
        setSuperAdminVerified(true);
        const nextCfg = res.snapshot.systemConfig;
        setSystemConfig((prev) => (isSameSystemConfig(prev, nextCfg) ? prev : nextCfg));
      } else if (res.unauthorized) {
        clearSuperAdminSession({ silent: true });
        setSuperAdminVerified(false);
      }
    } catch {
      // Pertahankan state sebelumnya bila hanya terjadi gangguan jaringan sementara
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      setSuperAdminChecking(false);
    }
  }, []);

  useEffect(() => {
    void verifySuperAdminBypass();
    if (typeof window === 'undefined') return;
    const onSessionChange = () => {
      void verifySuperAdminBypass();
    };
    window.addEventListener(SUPERADMIN_SESSION_EVENT, onSessionChange);
    return () => window.removeEventListener(SUPERADMIN_SESSION_EVENT, onSessionChange);
  }, [verifySuperAdminBypass]);

  const runVerificationCheck = useCallback(
    async (isManualRecheck = false) => {
      if (!isManualRecheck && inFlightCheckRef.current) {
        return inFlightCheckRef.current;
      }

      const task = (async () => {
        if (!hasCompletedInitialCheckRef.current) {
          setChecking(true);
        }
        if (isManualRecheck) {
          setRechecking(true);
          setErrorMessage(null);
          setStatusNote(null);
        }

        try {
          const result = await checkLicenseAccess();
          setBootstrapAvailable((prev) =>
            prev === result.bootstrapAvailable ? prev : result.bootstrapAvailable
          );
          setSystemConfig((prev) =>
            isSameSystemConfig(prev, result.systemConfig) ? prev : result.systemConfig
          );

          if (result.unlocked && result.license) {
            setActiveLicense((prev) =>
              prev?.keyHash === result.license?.keyHash && prev?.status === result.license?.status
                ? prev
                : result.license
            );
            setLastReason((prev) => (prev === undefined ? prev : undefined));
            setStatus((prev) => (prev === 'active' ? prev : 'active'));
            setErrorMessage((prev) => (prev === null ? prev : null));
            return;
          }

          setActiveLicense((prev) => (prev === null ? prev : null));
          setLastReason((prev) => (prev === result.reason ? prev : result.reason));
          const nextStatus: GuardStatus =
            enforceBlocking && !result.unlocked ? 'blocked' : 'active';
          setStatus((prev) => (prev === nextStatus ? prev : nextStatus));

          if (result.reason === 'revoked') {
            setErrorMessage(
              'Lisensi aplikasi telah dinonaktifkan oleh pembuat sistem.'
            );
          } else if (result.reason === 'expired') {
            setErrorMessage('Masa aktif lisensi telah berakhir.');
          } else if (isManualRecheck) {
            setStatusNote('Status konfigurasi aplikasi telah disinkronkan dari server.');
          }
        } finally {
          hasCompletedInitialCheckRef.current = true;
          setChecking(false);
          if (isManualRecheck) {
            setRechecking(false);
          }
          inFlightCheckRef.current = null;
        }
      })();

      inFlightCheckRef.current = task;
      return task;
    },
    [enforceBlocking]
  );

  useEffect(() => {
    void runVerificationCheck(false);
  }, [runVerificationCheck]);

  // Sinkronkan status sistem secara real-time, saat fokus kembali, dan polling berkala
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncRemoteStatus = () => {
      setNowTickMs(Date.now());
      if (document.visibilityState !== 'hidden') {
        void runVerificationCheck(false);
      }
    };
    const unsubscribeRealtime = subscribeRemoteAppControlRealtime(() => {
      void runVerificationCheck(false);
    });
    const timer = window.setInterval(syncRemoteStatus, 15000);
    window.addEventListener('focus', syncRemoteStatus);
    document.addEventListener('visibilitychange', syncRemoteStatus);
    return () => {
      unsubscribeRealtime();
      window.clearInterval(timer);
      window.removeEventListener('focus', syncRemoteStatus);
      document.removeEventListener('visibilitychange', syncRemoteStatus);
    };
  }, [runVerificationCheck]);

  // Perbarui ticker kedaluwarsa Trial tiap 30 detik agar penguncian otomatis tepat waktu
  useEffect(() => {
    if (typeof window === 'undefined' || systemConfig.app_mode !== 'trial') return;
    const ticker = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 30000);
    return () => window.clearInterval(ticker);
  }, [systemConfig.app_mode]);

  // Sinkronkan perubahan storage antar tab browser
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorageChange = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === LICENSE_STORAGE_KEY ||
        event.key === REMOTE_CONTROL_STORAGE_KEY ||
        event.key === SYSTEM_CONFIG_STORAGE_KEY
      ) {
        void runVerificationCheck(false);
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [runVerificationCheck]);

  const trialExpired = useMemo(() => {
    void nowTickMs;
    return isTrialConfigExpired(systemConfig);
  }, [systemConfig, nowTickMs]);

  const isLockedByMode =
    systemConfig.app_mode === 'dev' || systemConfig.is_locked || trialExpired;
  const remoteAppEnabled = !isLockedByMode;
  const remoteDisabledMessage = trialExpired
    ? 'Masa uji coba (Versi Trial) telah berakhir. Hubungi pembuat aplikasi untuk mengaktifkan Versi Pro.'
    : systemConfig.lock_message;

  // Kunci scroll latar belakang saat layar blokir aktif untuk pengguna publik
  useEffect(() => {
    if (typeof document === 'undefined' || isSuperAdminRoute) return;
    const blockedForPublic =
      (isLockedByMode && !superAdminVerified) || (enforceBlocking && status !== 'active');
    if (!blockedForPublic) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [enforceBlocking, isLockedByMode, isSuperAdminRoute, status, superAdminVerified]);

  const activateKey = useCallback(async (rawKey: string): Promise<LicenseActivationResult> => {
    const res = await verifyAndActivateLicense(rawKey);
    if (res.ok && res.license) {
      setActiveLicense(res.license);
      setLastReason(undefined);
      setBootstrapAvailable(false);
      setStatus('active');
      setErrorMessage(null);
    }
    return res;
  }, []);

  const registerInitialKey = useCallback(
    async (rawKey: string, holderName?: string): Promise<LicenseActivationResult> => {
      const res = await registerInitialLicenseKey(rawKey, holderName);
      if (res.ok && res.license) {
        setActiveLicense(res.license);
        setLastReason(undefined);
        setBootstrapAvailable(false);
        setStatus('active');
        setErrorMessage(null);
      }
      return res;
    },
    []
  );

  const resetToTrial = useCallback(
    async (callerRole: 'admin' | 'warga' | 'petugas' = 'admin') => {
      const res = await deactivateLicense(callerRole);
      void runVerificationCheck(false);
      return res;
    },
    [runVerificationCheck]
  );

  const refreshLicense = useCallback(async () => {
    await runVerificationCheck(false);
  }, [runVerificationCheck]);

  const openDeveloperPanel = useCallback(() => {
    navigateToSuperAdminConsole();
  }, []);

  const contextValue = useMemo<LicenseContextValue>(() => {
    const isPro = systemConfig.app_mode === 'pro';
    return {
      edition: isPro ? 'pro' : 'trial',
      isPro,
      checking,
      activeLicense,
      bootstrapAvailable,
      systemConfig,
      remoteAppEnabled,
      remoteDisabledMessage,
      lastReason,
      activateKey,
      registerInitialKey,
      resetToTrial,
      refreshLicense,
      openDeveloperPanel,
    };
  }, [
    systemConfig,
    checking,
    activeLicense,
    bootstrapAvailable,
    remoteAppEnabled,
    remoteDisabledMessage,
    lastReason,
    activateKey,
    registerInitialKey,
    resetToTrial,
    refreshLicense,
    openDeveloperPanel,
  ]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    const trimmed = licenseInput.trim();
    if (!trimmed) {
      setErrorMessage('Silakan masukkan license key terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setStatusNote(null);

    try {
      const res = bootstrapMode
        ? await registerInitialKey(trimmed, holderInput)
        : await activateKey(trimmed);

      if (!res.ok || !res.license) {
        setErrorMessage(res.error || 'License key tidak valid atau belum terdaftar.');
        return;
      }

      setLicenseInput('');
      setBootstrapMode(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSuperAdminConfigUpdated = useCallback(() => {
    setSystemConfig(readStoredSystemConfig());
    void runVerificationCheck(false);
  }, [runVerificationCheck]);

  const handleNavigateOutOfSuperAdmin = useCallback(
    (options?: { replace?: boolean }) => {
      setSystemConfig(readStoredSystemConfig());
      navigateOutOfSuperAdminConsole('/', { replace: options?.replace ?? true });
      void runVerificationCheck(false);
    },
    [runVerificationCheck]
  );

  // 1. Rute Terisolasi Super Admin (/superadmin, /superadmin-console, atau ?mode=superadmin)
  if (isSuperAdminRoute) {
    return (
      <LicenseContext.Provider value={contextValue}>
        <SuperAdminConsolePage
          onSystemConfigUpdated={handleSuperAdminConfigUpdated}
          onNavigateToApp={handleNavigateOutOfSuperAdmin}
        />
      </LicenseContext.Provider>
    );
  }

  // 2. Dev Mode / Trial Expired / Lock Screen untuk Warga, Keamanan, & Pengurus
  if (isLockedByMode && !superAdminVerified && !superAdminChecking) {
    return (
      <LicenseContext.Provider value={contextValue}>
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="remote-disabled-title"
          className="fixed inset-0 z-[95] overflow-y-auto bg-[#162619] text-[#1B271B] flex flex-col justify-between"
        >
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 select-none">
            <img
              src={bgLoginAsset}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-[#162619]/50" />
            <div className="absolute inset-0 bg-gradient-to-b from-[#162619]/85 via-[#162619]/70 to-[#162619]/92" />
          </div>

          <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-8">
            <section className="w-full max-w-md rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] shadow-2xl p-6 sm:p-8 text-center space-y-5">
              <div className="flex justify-center">
                <BrandLogo size="lg" variant="light" enableDeveloperTap />
              </div>

              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#C87058]/14 border border-[#E2A898] text-[#A44831] flex items-center justify-center">
                {trialExpired ? <Clock className="w-6 h-6" /> : <PowerOff className="w-6 h-6" />}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#6E786D]">
                  {brand.app_name || 'e-Card Verifikasi'} ·{' '}
                  {brand.app_subtitle || 'Perumahan Saung Kebun'}
                </p>
                <h1
                  id="remote-disabled-title"
                  className="font-serif-brand text-xl sm:text-2xl font-bold text-[#1B271B] tracking-tight"
                >
                  {trialExpired
                    ? 'Masa Uji Coba (Trial) Berakhir'
                    : systemConfig.app_mode === 'dev'
                      ? 'Aplikasi Dalam Pemeliharaan'
                      : 'Aplikasi Sedang Dinonaktifkan'}
                </h1>
                <p className="text-sm text-[#4A554A] leading-relaxed">
                  {remoteDisabledMessage ||
                    'Layanan aplikasi sedang dinonaktifkan sementara oleh pembuat sistem.'}
                </p>
              </div>

              <button
                type="button"
                disabled={rechecking}
                onClick={() => void runVerificationCheck(true)}
                className="w-full min-h-[46px] px-5 rounded-2xl border border-[#C6D2BF] bg-[#F6F3EA] hover:bg-[#E5EEE3] disabled:opacity-60 text-[#243825] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${rechecking ? 'animate-spin' : ''}`} />
                <span>{rechecking ? 'Memeriksa Status...' : 'Periksa Ulang Status Aplikasi'}</span>
              </button>
            </section>
          </main>
        </div>
      </LicenseContext.Provider>
    );
  }

  // 3. Tampilan Normal Portal (dengan Banner Mode Uji Super Admin atau Banner Versi Trial)
  if (!enforceBlocking || status === 'active' || superAdminVerified) {
    const trialCountdown = formatTrialCountdown(systemConfig.trial_expires_at, nowTickMs);
    return (
      <LicenseContext.Provider value={contextValue}>
        {isLockedByMode && superAdminVerified && (
          <div className="sticky top-0 z-[75] no-print bg-[#A44831] text-[#FFFDF8] border-b border-white/20 px-3.5 py-2 shadow-sm">
            <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="inline-flex items-center gap-2 font-semibold">
                <Wrench className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {systemConfig.app_mode === 'dev'
                    ? 'Dev Mode Aktif (Pengguna Publik Diblokir) — Anda masuk sebagai Super Admin'
                    : 'Aplikasi Terkunci untuk Publik — Mode Uji Super Admin'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigateToSuperAdminConsole()}
                className="min-h-[30px] px-3 rounded-lg bg-[#FFFDF8] text-[#7A311E] hover:bg-[#F6F3EA] font-bold text-[11px] transition cursor-pointer"
              >
                Kembali ke /superadmin
              </button>
            </div>
          </div>
        )}

        {!isLockedByMode && systemConfig.app_mode === 'trial' && (
          <div
            role="status"
            aria-label="Indikator Versi Trial"
            className="sticky top-0 z-[65] no-print bg-[#F4E4C4] text-[#4A3410] border-b border-[#E2C285] px-3.5 py-1.5"
          >
            <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs">
              <div className="inline-flex items-center gap-2 font-semibold">
                <Clock className="w-3.5 h-3.5 text-[#7A5418] shrink-0" />
                <span>
                  Versi Trial{trialCountdown ? ` · ${trialCountdown}` : ' · Uji Coba Terbatas'}
                </span>
              </div>
              {superAdminVerified && (
                <button
                  type="button"
                  onClick={() => navigateToSuperAdminConsole()}
                  className="text-[11px] font-bold underline underline-offset-2 text-[#4A3410] hover:text-[#243825] cursor-pointer"
                >
                  Konsol Super Admin
                </button>
              )}
            </div>
          </div>
        )}

        {children}
      </LicenseContext.Provider>
    );
  }

  if (status === 'checking') {
    return (
      <LicenseContext.Provider value={contextValue}>
        <div
          role="status"
          aria-live="polite"
          aria-label="Memeriksa status lisensi aplikasi"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-[#F6F3EA] text-[#1B271B] p-4 sm:p-6"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] p-6 sm:p-8 text-center shadow-xl space-y-4">
            <div className="flex justify-center">
              <BrandLogo size="md" variant="light" />
            </div>
            <div className="flex items-center justify-center gap-2.5 text-sm font-semibold text-[#243825]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2B3F29]" />
              <span>Memeriksa status aplikasi...</span>
            </div>
          </div>
        </div>
      </LicenseContext.Provider>
    );
  }

  return (
    <LicenseContext.Provider value={contextValue}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="license-guard-title"
        className="fixed inset-0 z-[90] overflow-y-auto bg-[#162619] text-[#1B271B] flex flex-col justify-between"
      >
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 select-none">
          <img
            src={bgLoginAsset}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-[#162619]/45" />
          <div className="absolute inset-0 bg-gradient-to-b from-[#162619]/85 via-[#162619]/65 to-[#162619]/92" />
        </div>

        <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-8">
          <section className="w-full max-w-md rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] shadow-2xl p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-3">
              <div className="flex justify-center">
                <BrandLogo size="md" variant="light" enableDeveloperTap />
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#4A554A] tracking-tight">
                  {brand.app_name || 'e-Card Verifikasi'} ·{' '}
                  {brand.app_subtitle || 'Perumahan Saung Kebun'}
                </p>
                <h1
                  id="license-guard-title"
                  className="font-serif-brand text-xl sm:text-2xl font-bold text-[#1B271B] tracking-tight text-balance"
                >
                  {bootstrapMode ? 'Daftarkan Lisensi Awal' : 'Aktivasi Lisensi Aplikasi'}
                </h1>
                <p className="text-sm text-[#4A554A] leading-relaxed">
                  {bootstrapMode
                    ? 'Belum ada license key terdaftar di server.'
                    : 'Masukkan license key aktif yang diberikan oleh pembuat aplikasi.'}
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="license-key-input"
                  className="block text-xs font-semibold text-[#243825]"
                >
                  License Key
                </label>
                <div className="relative flex items-center">
                  <KeyRound
                    className="pointer-events-none absolute left-3.5 w-4 h-4 text-[#6E786D]"
                    aria-hidden="true"
                  />
                  <input
                    id="license-key-input"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    autoFocus
                    disabled={submitting || rechecking}
                    value={licenseInput}
                    onChange={(e) => {
                      setLicenseInput(e.target.value.toUpperCase());
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="SK-XXXX-XXXX-XXXX"
                    className="w-full min-h-[48px] pl-10 pr-12 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm font-mono tracking-wider text-[#1B271B] placeholder:text-[#6E786D]/70 placeholder:tracking-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? 'Sembunyikan license key' : 'Tampilkan license key'}
                    className="absolute right-1 min-h-[44px] min-w-[44px] rounded-xl text-[#4A554A] hover:text-[#1B271B] hover:bg-[#F1ECE0] flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {bootstrapMode && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="license-holder-input"
                    className="block text-xs font-semibold text-[#243825]"
                  >
                    Nama Pemegang Lisensi
                  </label>
                  <input
                    id="license-holder-input"
                    type="text"
                    disabled={submitting || rechecking}
                    value={holderInput}
                    onChange={(e) => setHolderInput(e.target.value)}
                    placeholder="Perumahan Saung Kebun"
                    className="w-full min-h-[46px] px-3.5 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm text-[#1B271B]"
                  />
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#E2A898] bg-[#C87058]/12 px-3.5 py-3 text-xs text-[#7A311E]"
                >
                  <AlertCircle className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {statusNote && !errorMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/65 px-3.5 py-3 text-xs text-[#243825]"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#2B3F29] shrink-0 mt-0.5" />
                  <span>{statusNote}</span>
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <button
                  type="submit"
                  disabled={submitting || rechecking}
                  className="w-full min-h-[48px] px-6 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Memverifikasi Lisensi...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Aktifkan Lisensi</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={submitting || rechecking}
                  onClick={() => void runVerificationCheck(true)}
                  className="w-full min-h-[44px] px-4 rounded-2xl border border-[#C6D2BF] bg-[#F6F3EA] hover:bg-[#E5EEE3] disabled:opacity-60 text-[#243825] text-xs font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rechecking ? 'animate-spin' : ''}`} />
                  <span>Periksa Ulang Status Database</span>
                </button>
              </div>
            </form>

            {bootstrapAvailable && (
              <div className="pt-3 border-t border-[#EAE5D9] text-center">
                <button
                  type="button"
                  disabled={submitting || rechecking}
                  onClick={() => {
                    setBootstrapMode((prev) => !prev);
                    setErrorMessage(null);
                    setStatusNote(null);
                  }}
                  className="min-h-[40px] px-3 text-xs font-semibold text-[#2B3F29] hover:text-[#1B271B] underline underline-offset-4 cursor-pointer"
                >
                  {bootstrapMode
                    ? 'Kembali ke Verifikasi License Key'
                    : 'Aktivasi Awal: Daftarkan License Key Pertama'}
                </button>
              </div>
            )}

            <div className="pt-2 border-t border-[#EAE5D9] flex items-center justify-center gap-2 text-[11px] text-[#6E786D]">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Akses Portal Warga · Pengurus · Keamanan terlindungi lisensi</span>
            </div>
          </section>
        </main>
      </div>
    </LicenseContext.Provider>
  );
}
