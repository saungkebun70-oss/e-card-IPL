import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  PowerOff,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import bgLoginAsset from '../assets/bg-login.jpg';
import { BrandLogo, DEVELOPER_PANEL_EVENT } from './BrandLogo';
import { DeveloperControlModal } from './DeveloperControlModal';
import { useAppBrand } from '../lib/brandContext';
import {
  checkLicenseAccess,
  deactivateLicense,
  LICENSE_STORAGE_KEY,
  readStoredLicense,
  readStoredRemoteControl,
  registerInitialLicenseKey,
  REMOTE_CONTROL_STORAGE_KEY,
  subscribeRemoteAppControlRealtime,
  verifyAndActivateLicense,
  type ActiveLicenseRecord,
  type LicenseActivationResult,
} from '../lib/licenseService';

export type AppLicenseEdition = 'trial' | 'pro';

interface LicenseContextValue {
  edition: AppLicenseEdition;
  isPro: boolean;
  checking: boolean;
  activeLicense: ActiveLicenseRecord | null;
  bootstrapAvailable: boolean;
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
  /**
   * Jika false (default), aplikasi berjalan dalam Versi Trial ketika belum ada lisensi
   * dan beralih otomatis ke Versi Pro setelah key aktivasi dimasukkan di Pengaturan.
   * Jika true, overlay penuh layar akan memblokir akses hingga lisensi aktif terverifikasi.
   */
  enforceBlocking?: boolean;
}

type GuardStatus = 'checking' | 'blocked' | 'active';

export function LicenseKeyGuard({
  children,
  enforceBlocking = false,
}: LicenseKeyGuardProps) {
  const { brand } = useAppBrand();

  const [status, setStatus] = useState<GuardStatus>(() => {
    const cached = readStoredLicense();
    if (cached) return 'active';
    return enforceBlocking ? 'checking' : 'active';
  });
  const [checking, setChecking] = useState<boolean>(true);
  const [activeLicense, setActiveLicense] = useState<ActiveLicenseRecord | null>(() =>
    readStoredLicense()
  );
  const [lastReason, setLastReason] = useState<'missing' | 'revoked' | 'expired' | 'invalid' | undefined>(
    undefined
  );
  const [licenseInput, setLicenseInput] = useState('');
  const [holderInput, setHolderInput] = useState('Perumahan Saung Kebun');
  const [showKey, setShowKey] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [bootstrapAvailable, setBootstrapAvailable] = useState(false);
  const [remoteAppEnabled, setRemoteAppEnabled] = useState<boolean>(
    () => readStoredRemoteControl().appEnabled
  );
  const [remoteDisabledMessage, setRemoteDisabledMessage] = useState<string | null>(
    () => readStoredRemoteControl().disabledMessage
  );
  const [developerModalOpen, setDeveloperModalOpen] = useState(false);
  const [bootstrapMode, setBootstrapMode] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const runVerificationCheck = useCallback(
    async (isManualRecheck = false) => {
      setChecking(true);
      if (isManualRecheck) {
        setRechecking(true);
        setErrorMessage(null);
        setStatusNote(null);
      }

      try {
        const result = await checkLicenseAccess();
        setBootstrapAvailable(result.bootstrapAvailable);
        setRemoteAppEnabled(result.remoteAppEnabled);
        setRemoteDisabledMessage(result.remoteDisabledMessage);

        if (result.unlocked && result.license) {
          setActiveLicense(result.license);
          setLastReason(undefined);
          setStatus('active');
          setErrorMessage(null);
          return;
        }

        setActiveLicense(null);
        setLastReason(result.reason);
        setStatus(enforceBlocking ? 'blocked' : 'active');

        if (result.reason === 'revoked') {
          setErrorMessage(
            'Lisensi aplikasi telah dinonaktifkan oleh pengelola. Masukkan license key aktif baru.'
          );
        } else if (result.reason === 'expired') {
          setErrorMessage(
            'Masa aktif lisensi telah berakhir. Masukkan license key perpanjangan.'
          );
        } else if (isManualRecheck) {
          setStatusNote('Belum ditemukan lisensi aktif di penyimpanan lokal maupun database.');
        }
      } finally {
        setChecking(false);
        if (isManualRecheck) {
          setRechecking(false);
        }
      }
    },
    [enforceBlocking]
  );

  useEffect(() => {
    void runVerificationCheck(false);
  }, [runVerificationCheck]);

  // Buka Panel Kendali Pembuat saat logo Saung Kebun diketuk 5 kali
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOpenDeveloperPanel = () => {
      setDeveloperModalOpen(true);
    };
    window.addEventListener(DEVELOPER_PANEL_EVENT, handleOpenDeveloperPanel);
    return () => window.removeEventListener(DEVELOPER_PANEL_EVENT, handleOpenDeveloperPanel);
  }, []);

  // Sinkronkan status remote & lisensi secara real-time, saat fokus kembali, dan polling berkala
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncRemoteStatus = () => {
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

  // Sinkronkan apabila status lisensi atau kendali jarak jauh di localStorage diubah dari tab lain
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorageChange = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === LICENSE_STORAGE_KEY ||
        event.key === REMOTE_CONTROL_STORAGE_KEY
      ) {
        void runVerificationCheck(false);
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [runVerificationCheck]);

  // Kunci scroll halaman latar belakang saat overlay blokir atau nonaktif jarak jauh aktif
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (remoteAppEnabled && (!enforceBlocking || status === 'active')) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [enforceBlocking, remoteAppEnabled, status]);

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
      setActiveLicense(null);
      setLastReason('missing');
      setStatus(enforceBlocking ? 'blocked' : 'active');
      void runVerificationCheck(false);
      return res;
    },
    [enforceBlocking, runVerificationCheck]
  );

  const refreshLicense = useCallback(async () => {
    await runVerificationCheck(false);
  }, [runVerificationCheck]);

  const openDeveloperPanel = useCallback(() => {
    setDeveloperModalOpen(true);
  }, []);

  const contextValue = useMemo<LicenseContextValue>(() => {
    const isPro = Boolean(activeLicense && activeLicense.status === 'active');
    return {
      edition: isPro ? 'pro' : 'trial',
      isPro,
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
    };
  }, [
    activeLicense,
    checking,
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

  const developerModalElement = (
    <DeveloperControlModal
      open={developerModalOpen}
      onClose={() => setDeveloperModalOpen(false)}
      onStateChanged={() => runVerificationCheck(false)}
    />
  );

  if (!remoteAppEnabled) {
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
                <PowerOff className="w-6 h-6" />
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
                  Aplikasi Sedang Dinonaktifkan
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
        {developerModalElement}
      </LicenseContext.Provider>
    );
  }

  if (!enforceBlocking || (status === 'active' && activeLicense)) {
    return (
      <LicenseContext.Provider value={contextValue}>
        {children}
        {developerModalElement}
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
              <span>Memeriksa lisensi aktif...</span>
            </div>
            <p className="text-xs text-[#6E786D] leading-relaxed">
              Memvalidasi lisensi pada penyimpanan lokal dan database aplikasi.
            </p>
          </div>
        </div>
        {developerModalElement}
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

        <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-8 pt-[calc(max(env(safe-area-inset-top,0px),16px)+1.5rem)] pb-[calc(max(env(safe-area-inset-bottom,0px),16px)+1.5rem)]">
          <section className="w-full max-w-md rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] shadow-2xl p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-3">
              <div className="flex justify-center">
                <BrandLogo size="md" variant="light" />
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
                    ? 'Belum ada license key yang terdaftar di server. Buat dan daftarkan license key pertama untuk mengunci serta mengaktifkan aplikasi ini.'
                    : 'Akses ke konten aplikasi terkunci hingga license key aktif terverifikasi di perangkat atau database.'}
                </p>
              </div>
            </div>

            <hr className="border-[#EAE5D9]" />

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="license-key-input"
                  className="block text-xs font-semibold text-[#243825]"
                >
                  License Key / Developer Master Key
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
                    placeholder="Masukkan License Key atau Master Key"
                    className="w-full min-h-[48px] pl-10 pr-12 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm font-mono tracking-wider text-[#1B271B] placeholder:text-[#6E786D]/70 placeholder:tracking-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] focus:border-[#2B3F29] transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? 'Sembunyikan license key' : 'Tampilkan license key'}
                    className="absolute right-1 min-h-[44px] min-w-[44px] rounded-xl text-[#4A554A] hover:text-[#1B271B] hover:bg-[#F1ECE0] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29]"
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
                    Nama Pemegang Lisensi / Lingkungan
                  </label>
                  <input
                    id="license-holder-input"
                    type="text"
                    disabled={submitting || rechecking}
                    value={holderInput}
                    onChange={(e) => setHolderInput(e.target.value)}
                    placeholder="Perumahan Saung Kebun"
                    className="w-full min-h-[46px] px-3.5 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm text-[#1B271B] placeholder:text-[#6E786D]/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] focus:border-[#2B3F29] transition"
                  />
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#E2A898] bg-[#C87058]/12 px-3.5 py-3 text-xs text-[#7A311E] leading-relaxed"
                >
                  <AlertCircle
                    className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{errorMessage}</span>
                </div>
              )}

              {statusNote && !errorMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/65 px-3.5 py-3 text-xs text-[#243825] leading-relaxed"
                >
                  <CheckCircle2
                    className="w-4 h-4 text-[#2B3F29] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{statusNote}</span>
                </div>
              )}

              <div className="space-y-2.5 pt-1">
                <button
                  type="submit"
                  disabled={submitting || rechecking}
                  className="w-full min-h-[48px] px-6 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] active:scale-[0.99] disabled:opacity-60 text-[#FFFDF8] text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#2B3F29]"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {bootstrapMode ? 'Mendaftarkan Lisensi...' : 'Memverifikasi Lisensi...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>
                        {bootstrapMode ? 'Simpan & Aktifkan Lisensi Awal' : 'Aktifkan Lisensi'}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={submitting || rechecking}
                  onClick={() => void runVerificationCheck(true)}
                  className="w-full min-h-[44px] px-4 rounded-2xl border border-[#C6D2BF] bg-[#F6F3EA] hover:bg-[#E5EEE3] active:scale-[0.99] disabled:opacity-60 text-[#243825] text-xs font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rechecking ? 'animate-spin' : ''}`} />
                  <span>
                    {rechecking ? 'Memeriksa Database...' : 'Periksa Ulang Status Database'}
                  </span>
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
                  className="min-h-[40px] px-3 text-xs font-semibold text-[#2B3F29] hover:text-[#1B271B] underline underline-offset-4 cursor-pointer transition-colors"
                >
                  {bootstrapMode
                    ? 'Kembali ke Verifikasi License Key'
                    : 'Aktivasi Awal: Daftarkan License Key Pertama'}
                </button>
              </div>
            )}

            <div className="pt-2 border-t border-[#EAE5D9] flex items-center justify-center gap-2 text-[11px] text-[#6E786D]">
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Akses Portal Warga · Pengurus · Keamanan terlindungi lisensi</span>
            </div>
          </section>
        </main>
      </div>
      {developerModalElement}
    </LicenseContext.Provider>
  );
}
