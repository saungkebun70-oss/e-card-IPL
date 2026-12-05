import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  Wrench,
} from 'lucide-react';
import bgLoginAsset from '../assets/bg-login.jpg';
import { BrandLogo } from './BrandLogo';
import {
  activateDeveloperLicenseKey,
  authenticateDeveloperMasterKey,
  createDeveloperLicenseKey,
  DEFAULT_SYSTEM_CONFIG,
  deleteDeveloperLicenseKey,
  fetchDeveloperControlStatus,
  isTrialConfigExpired,
  readStoredSystemConfig,
  revokeDeveloperLicenseKey,
  updateAppSystemConfig,
  type AppMode,
  type AppSystemConfig,
  type DeveloperLicenseRecord,
} from '../lib/licenseService';
import {
  clearSuperAdminSession,
  loadEncryptedSuperAdminSession,
  saveEncryptedSuperAdminSession,
} from '../lib/superAdminSession';

const VERIFY_SESSION_TIMEOUT_MS = 7000;

interface SuperAdminConsolePageProps {
  onSystemConfigUpdated: () => void;
  onNavigateToApp: (options?: { replace?: boolean }) => void;
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatReadableDateTime(iso: string | null): string {
  if (!iso) return 'Tanpa batas waktu';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Tanpa batas waktu';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ts));
  } catch {
    return iso;
  }
}

export function SuperAdminConsolePage({
  onSystemConfigUpdated,
  onNavigateToApp,
}: SuperAdminConsolePageProps) {
  const [isVerifying, setIsVerifying] = useState(true);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);

  // Ref stabil agar callback parent tidak pernah memicu ulang effect verifikasi sesi
  const onSystemConfigUpdatedRef = useRef(onSystemConfigUpdated);
  onSystemConfigUpdatedRef.current = onSystemConfigUpdated;
  const didRunInitialVerifyRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Form Login Super Admin
  const [masterInput, setMasterInput] = useState('');
  const [showMaster, setShowMaster] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);

  // State Dashboard
  const [systemConfig, setSystemConfig] = useState<AppSystemConfig>(() =>
    readStoredSystemConfig()
  );
  const [licenses, setLicenses] = useState<DeveloperLicenseRecord[]>([]);
  const [lockMessageInput, setLockMessageInput] = useState('');
  const [trialExpiryInput, setTrialExpiryInput] = useState('');
  const [holderInput, setHolderInput] = useState('Perumahan Saung Kebun');
  const [newKeyType, setNewKeyType] = useState<'pro_lifetime' | 'timed'>('pro_lifetime');
  const [newKeyDurationDays, setNewKeyDurationDays] = useState<number>(30);
  const [newKeyCustomExpiry, setNewKeyCustomExpiry] = useState<string>('');
  const [newlyGeneratedKey, setNewlyGeneratedKey] = useState<string | null>(null);
  const [newlyGeneratedMeta, setNewlyGeneratedMeta] = useState<{
    keyType: 'pro_lifetime' | 'timed';
    expiresAt: string | null;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Status aksi
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);

  const applySnapshot = useCallback(
    (
      cfg: AppSystemConfig,
      nextLicenses: DeveloperLicenseRecord[],
      options?: { notifyParent?: boolean }
    ) => {
      setSystemConfig(cfg);
      setLockMessageInput(
        cfg.lock_message ||
          'Akses aplikasi sedang dikunci. Masukkan key aktivasi dari developer untuk membuka akses.'
      );
      setTrialExpiryInput(toDatetimeLocalValue(cfg.trial_expires_at));
      setLicenses(nextLicenses);
      if (options?.notifyParent !== false) {
        onSystemConfigUpdatedRef.current();
      }
    },
    []
  );

  // Verifikasi sesi terenkripsi sekali saat mount dengan try/catch/finally + timeout 7 detik
  const verifyStoredSession = useCallback(async () => {
    setIsVerifying(true);
    setVerificationError(null);

    let timeoutTimer: number | null = null;
    try {
      const timeoutPromise = new Promise<'__TIMEOUT__'>((resolve) => {
        timeoutTimer = window.setTimeout(() => resolve('__TIMEOUT__'), VERIFY_SESSION_TIMEOUT_MS);
      });

      const storedResult = await Promise.race([
        loadEncryptedSuperAdminSession(),
        timeoutPromise,
      ]);

      if (!isMountedRef.current) return;

      if (storedResult === '__TIMEOUT__') {
        setVerificationError(
          'Pemeriksaan sesi lokal melewati batas waktu (7 detik). Silakan coba ulang atau masuk kembali.'
        );
        return;
      }

      if (!storedResult) {
        setDevToken(null);
        setSessionExpiresAt(null);
        return;
      }

      const statusResult = await Promise.race([
        fetchDeveloperControlStatus(storedResult.token, VERIFY_SESSION_TIMEOUT_MS),
        timeoutPromise,
      ]);

      if (!isMountedRef.current) return;

      if (statusResult === '__TIMEOUT__' || statusResult.timedOut) {
        setVerificationError(
          'Verifikasi sesi ke server melewati batas waktu (7 detik). Periksa koneksi atau masuk ulang.'
        );
        return;
      }

      if (!statusResult.ok || !statusResult.snapshot) {
        if (statusResult.unauthorized) {
          clearSuperAdminSession({ silent: true });
          setDevToken(null);
          setSessionExpiresAt(null);
          setErrorMsg(
            statusResult.error ||
              'Sesi Super Admin tidak valid atau telah berakhir. Silakan masuk kembali dengan DEVELOPER_MASTER_KEY.'
          );
        } else {
          setVerificationError(
            statusResult.error ||
              'Gagal memverifikasi sesi konsol Super Admin ke server. Coba lagi atau masuk ulang.'
          );
        }
        return;
      }

      setDevToken(storedResult.token);
      setSessionExpiresAt(storedResult.expiresAt);
      setSyncWarning(
        statusResult.snapshot.supabaseKeyDiagnostic ||
          (statusResult.snapshot.supabaseServiceRoleConfigured === false
            ? 'SUPABASE_SERVICE_ROLE_KEY belum diatur dengan kunci service_role yang benar di server.'
            : null)
      );
      applySnapshot(
        statusResult.snapshot.systemConfig || DEFAULT_SYSTEM_CONFIG,
        statusResult.snapshot.licenses,
        { notifyParent: false }
      );
    } catch {
      if (isMountedRef.current) {
        setVerificationError(
          'Terjadi kesalahan saat memverifikasi sesi konsol Super Admin. Silakan coba lagi atau keluar.'
        );
      }
    } finally {
      if (timeoutTimer !== null) {
        window.clearTimeout(timeoutTimer);
      }
      if (isMountedRef.current) {
        setIsVerifying(false);
      }
    }
  }, [applySnapshot]);

  // Jalankan verifikasi awal HANYA SEKALI saat halaman dibuka; jangan pernah re-run saat sudah di menu konsol
  useEffect(() => {
    if (didRunInitialVerifyRef.current) return;
    didRunInitialVerifyRef.current = true;
    void verifyStoredSession();
  }, [verifyStoredSession]);

  // Tunggu verifikasi selesai sebelum navigasi keluar & gunakan replace: true untuk mencegah redirect loop
  const handleSafeNavigateToApp = useCallback(() => {
    if (isVerifying) return;
    onNavigateToApp({ replace: true });
  }, [isVerifying, onNavigateToApp]);

  const handleForceResetToLogin = useCallback(() => {
    clearSuperAdminSession({ silent: true });
    setDevToken(null);
    setSessionExpiresAt(null);
    setVerificationError(null);
    setIsVerifying(false);
    setErrorMsg(null);
    setSuccessMsg(null);
  }, []);

  const handleSessionExpired = useCallback(() => {
    clearSuperAdminSession({ silent: true });
    setDevToken(null);
    setSessionExpiresAt(null);
    setVerificationError(null);
    setErrorMsg('Sesi Super Admin telah berakhir. Silakan masukkan kembali DEVELOPER_MASTER_KEY.');
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authenticating || isVerifying) return;
    setErrorMsg(null);
    setVerificationError(null);
    setSuccessMsg(null);
    setAuthenticating(true);
    try {
      const res = await authenticateDeveloperMasterKey(masterInput);
      if (!res.ok || !res.token || !res.snapshot) {
        setErrorMsg(res.error || 'Kode DEVELOPER_MASTER_KEY tidak valid.');
        return;
      }
      await saveEncryptedSuperAdminSession(res.token, res.expiresAt);
      setDevToken(res.token);
      setSessionExpiresAt(res.expiresAt || null);
      setMasterInput('');
      setSyncWarning(
        res.snapshot.supabaseKeyDiagnostic ||
          (res.snapshot.supabaseServiceRoleConfigured === false
            ? 'SUPABASE_SERVICE_ROLE_KEY belum diatur dengan kunci service_role yang benar di server.'
            : null)
      );
      applySnapshot(res.snapshot.systemConfig, res.snapshot.licenses, { notifyParent: true });
      setSuccessMsg('Autentikasi Super Admin berhasil. Sesi terenkripsi sementara aktif.');
    } catch {
      setErrorMsg('Terjadi kesalahan saat memverifikasi DEVELOPER_MASTER_KEY.');
    } finally {
      setAuthenticating(false);
    }
  };

  const handleLogout = () => {
    clearSuperAdminSession();
    setDevToken(null);
    setSessionExpiresAt(null);
    setVerificationError(null);
    setNewlyGeneratedKey(null);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleRefresh = async () => {
    if (!devToken || busyAction) return;
    setBusyAction('refresh');
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetchDeveloperControlStatus(devToken);
      if (!res.ok || !res.snapshot) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal menyegarkan konfigurasi sistem.');
        }
        return;
      }
      applySnapshot(res.snapshot.systemConfig, res.snapshot.licenses);
      setSuccessMsg('Status lisensi dan mode sistem disinkronkan dari server.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchMode = async (mode: AppMode) => {
    if (!devToken || busyAction) return;
    setBusyAction(`mode:${mode}`);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const patch =
        mode === 'dev'
          ? {
              app_mode: 'dev' as const,
              is_locked: true,
              lock_message: lockMessageInput.trim() || systemConfig.lock_message,
            }
          : mode === 'trial'
            ? {
                app_mode: 'trial' as const,
                is_locked: false,
                trial_expires_at: trialExpiryInput
                  ? new Date(trialExpiryInput).toISOString()
                  : systemConfig.trial_expires_at,
              }
            : {
                app_mode: 'pro' as const,
                is_locked: false,
              };

      const res = await updateAppSystemConfig(devToken, patch);
      if (!res.ok || !res.systemConfig) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal mengganti mode aplikasi.');
        }
        return;
      }

      setSyncWarning(res.syncWarning || null);
      applySnapshot(res.systemConfig, licenses);
      if (res.supabaseSynced === false) {
        setSuccessMsg(null);
      } else {
        setSuccessMsg(
          mode === 'pro'
            ? 'Mode diubah ke Versi Pro (Aktif Penuh) dan tersinkron ke Supabase.'
            : mode === 'trial'
              ? 'Mode diubah ke Versi Trial (Uji Coba Terbatas) dan tersinkron ke Supabase.'
              : 'Dev Mode diaktifkan dan tersinkron ke Supabase. Seluruh pengguna publik diblokir.'
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveLockConfig = async (nextLocked?: boolean) => {
    if (!devToken || busyAction) return;
    setBusyAction('lock_config');
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await updateAppSystemConfig(devToken, {
        lock_message: lockMessageInput.trim() || null,
        ...(typeof nextLocked === 'boolean' ? { is_locked: nextLocked } : {}),
      });
      if (!res.ok || !res.systemConfig) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal menyimpan pesan penguncian.');
        }
        return;
      }
      setSyncWarning(res.syncWarning || null);
      applySnapshot(res.systemConfig, licenses);
      if (res.supabaseSynced === false) {
        setSuccessMsg(null);
      } else {
        setSuccessMsg(
          nextLocked === false
            ? 'Kunci aplikasi dibuka dan tersinkron ke Supabase.'
            : 'Pesan dan status kunci aplikasi berhasil diperbarui dan tersinkron ke Supabase.'
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveTrialExpiry = async (explicitIso?: string | null) => {
    if (!devToken || busyAction) return;
    setBusyAction('trial_expiry');
    setErrorMsg(null);
    setSuccessMsg(null);

    let targetIso: string | null = null;
    if (explicitIso !== undefined) {
      targetIso = explicitIso;
    } else if (trialExpiryInput.trim()) {
      const parsed = new Date(trialExpiryInput);
      if (!Number.isFinite(parsed.getTime())) {
        setErrorMsg('Format tanggal batas waktu Trial tidak valid.');
        setBusyAction(null);
        return;
      }
      targetIso = parsed.toISOString();
    }

    try {
      const res = await updateAppSystemConfig(devToken, {
        trial_expires_at: targetIso,
      });
      if (!res.ok || !res.systemConfig) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal menyimpan batas waktu Trial.');
        }
        return;
      }
      applySnapshot(res.systemConfig, licenses);
      setSuccessMsg(
        targetIso
          ? `Batas waktu Versi Trial diatur hingga ${formatReadableDateTime(targetIso)}.`
          : 'Batas waktu Versi Trial dihapus (tanpa kedaluwarsa otomatis).'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyTrialPresetDays = (days: number | null) => {
    if (days === null) {
      setTrialExpiryInput('');
      void handleSaveTrialExpiry(null);
      return;
    }
    const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const iso = target.toISOString();
    setTrialExpiryInput(toDatetimeLocalValue(iso));
    void handleSaveTrialExpiry(iso);
  };

  const handleCreateKey = async (activateImmediately = false) => {
    if (!devToken || busyAction) return;

    let customExpiresIso: string | null = null;
    if (newKeyType === 'timed' && newKeyCustomExpiry.trim()) {
      const parsed = new Date(newKeyCustomExpiry);
      if (!Number.isFinite(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setErrorMsg('Tanggal berakhir Key Berjangka harus lebih dari waktu sekarang.');
        return;
      }
      customExpiresIso = parsed.toISOString();
    }

    setBusyAction(activateImmediately ? 'create_activate_key' : 'create_key');
    setErrorMsg(null);
    setSuccessMsg(null);
    setNewlyGeneratedKey(null);
    setNewlyGeneratedMeta(null);
    try {
      const res = await createDeveloperLicenseKey(
        devToken,
        holderInput,
        undefined,
        activateImmediately,
        {
          keyType: newKeyType,
          durationDays:
            newKeyType === 'timed' && !customExpiresIso ? newKeyDurationDays : undefined,
          expiresAt: newKeyType === 'timed' ? customExpiresIso : null,
        }
      );
      if (!res.ok || !res.generatedKey) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal membuat license key baru.');
        }
        return;
      }

      const resolvedExpiresAt = res.license?.expiresAt ?? customExpiresIso ?? null;
      const resolvedType: 'pro_lifetime' | 'timed' = resolvedExpiresAt ? 'timed' : 'pro_lifetime';

      setNewlyGeneratedKey(res.generatedKey);
      setNewlyGeneratedMeta({
        keyType: resolvedType,
        expiresAt: resolvedExpiresAt,
      });
      setCopiedKey(false);
      setSyncWarning(res.syncWarning || null);
      applySnapshot(res.systemConfig || systemConfig, res.licenses || licenses);
      setSuccessMsg(
        activateImmediately
          ? resolvedType === 'timed'
            ? `Key Aktivasi Berjangka dibuat dan langsung diaktifkan hingga ${formatReadableDateTime(resolvedExpiresAt)}.`
            : 'Key Pro (Aktif Selamanya) dibuat dan langsung diaktifkan ke Versi Pro.'
          : resolvedType === 'timed'
            ? `Key Aktivasi Berjangka berhasil dibuat (berlaku s.d. ${formatReadableDateTime(resolvedExpiresAt)}). Salin key untuk dikirim ke pengguna.`
            : 'Key Pro (Aktif Selamanya) berhasil dibuat. Salin key untuk dikirim ke pengguna.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleActivateKey = async (keyHash: string) => {
    if (!devToken || busyAction) return;
    setBusyAction(`activate:${keyHash}`);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await activateDeveloperLicenseKey(devToken, keyHash);
      if (!res.ok) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal mengaktifkan license key.');
        }
        return;
      }
      applySnapshot(res.systemConfig || systemConfig, res.licenses || licenses);
      const isTimedActivated = Boolean(res.systemConfig?.trial_expires_at);
      setSuccessMsg(
        isTimedActivated
          ? `Key Aktivasi Berjangka diaktifkan (berlaku s.d. ${formatReadableDateTime(res.systemConfig?.trial_expires_at ?? null)}).`
          : 'Key Pro (Aktif Selamanya) diaktifkan dan aplikasi dialihkan ke Versi Pro.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeKey = async (keyHash: string) => {
    if (!devToken || busyAction) return;
    setBusyAction(`revoke:${keyHash}`);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await revokeDeveloperLicenseKey(devToken, keyHash);
      if (!res.ok) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal mencabut license key.');
        }
        return;
      }
      applySnapshot(res.systemConfig || systemConfig, res.licenses || licenses);
      setSuccessMsg('License key berhasil dicabut (status nonaktif).');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteKey = async (keyHash: string) => {
    if (!devToken || busyAction) return;
    setBusyAction(`delete:${keyHash}`);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await deleteDeveloperLicenseKey(devToken, keyHash);
      if (!res.ok) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          handleSessionExpired();
        } else {
          setErrorMsg(res.error || 'Gagal menghapus license key.');
        }
        return;
      }
      applySnapshot(res.systemConfig || systemConfig, res.licenses || licenses);
      setSuccessMsg('License key dihapus permanen dari daftar.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyGeneratedKey = async () => {
    if (!newlyGeneratedKey || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(newlyGeneratedKey);
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 2500);
    } catch {
      // Abaikan bila clipboard dibatasi
    }
  };

  const syncUnlockSql = `UPDATE public.app_system_config SET app_mode = '${systemConfig.app_mode}', is_locked = ${systemConfig.is_locked ? 'true' : 'false'}, updated_at = now() WHERE id = 'global';`;

  const handleCopySyncSql = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(syncUnlockSql);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      // Abaikan bila clipboard dibatasi
    }
  };

  const trialExpired = isTrialConfigExpired(systemConfig);
  const currentModeLabel =
    systemConfig.app_mode === 'dev'
      ? 'Dev Mode (Pemeliharaan / Nonaktif)'
      : systemConfig.is_locked
        ? systemConfig.app_mode === 'pro'
          ? 'Versi Pro (Terkunci Darurat)'
          : 'Versi Trial (Terkunci Darurat)'
        : systemConfig.app_mode === 'pro'
          ? 'Versi Pro (Aktif Penuh)'
          : trialExpired
            ? 'Versi Trial (Masa Uji Coba Berakhir)'
            : 'Versi Trial (Uji Coba Terbatas)';

  if (isVerifying) {
    return (
      <div className="min-h-[100dvh] bg-[#F6F3EA] text-[#1B271B] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] p-8 text-center shadow-lg space-y-4">
          <div className="flex justify-center">
            <BrandLogo size="md" variant="light" enableDeveloperTap={false} />
          </div>
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-[#243825]">
            <Loader2 className="w-4 h-4 animate-spin text-[#2B3F29]" />
            <span>Memverifikasi sesi konsol Super Admin...</span>
          </div>
          <p className="text-xs text-[#6E786D] leading-relaxed">
            Memeriksa token terenkripsi dengan batas waktu maksimal 7 detik.
          </p>
          <button
            type="button"
            onClick={handleForceResetToLogin}
            className="min-h-[40px] px-4 rounded-xl border border-[#D9D4C5] bg-[#F6F3EA] hover:bg-[#E5EEE3] text-xs font-semibold text-[#243825] transition cursor-pointer"
          >
            Lewati &amp; Masuk dengan Master Key
          </button>
        </div>
      </div>
    );
  }

  if (verificationError && !devToken) {
    return (
      <div className="min-h-[100dvh] bg-[#F6F3EA] text-[#1B271B] flex items-center justify-center p-6">
        <section className="w-full max-w-md rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] p-6 sm:p-8 text-center shadow-xl space-y-5">
          <div className="flex justify-center">
            <BrandLogo size="md" variant="light" enableDeveloperTap={false} />
          </div>
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#C87058]/14 border border-[#E2A898] text-[#A44831] flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-serif-brand text-xl font-bold text-[#1B271B]">
              Verifikasi Sesi Tidak Berhasil
            </h1>
            <p className="text-xs sm:text-sm text-[#4A554A] leading-relaxed">
              {verificationError}
            </p>
          </div>
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => void verifyStoredSession()}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] text-[#FFFDF8] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Coba Verifikasi Ulang</span>
            </button>
            <button
              type="button"
              onClick={handleForceResetToLogin}
              className="w-full min-h-[44px] px-4 rounded-2xl border border-[#C6D2BF] bg-[#F6F3EA] hover:bg-[#E5EEE3] text-[#243825] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>Masuk Ulang dengan Master Key</span>
            </button>
            <button
              type="button"
              onClick={handleSafeNavigateToApp}
              className="w-full min-h-[40px] px-4 rounded-2xl text-[#6E786D] hover:text-[#1B271B] hover:bg-[#F1ECE0] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Keluar ke Aplikasi</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (!devToken) {
    return (
      <div className="min-h-[100dvh] relative bg-[#162619] text-[#1B271B] flex flex-col justify-between overflow-x-clip">
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 select-none">
          <img
            src={bgLoginAsset}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-[#162619]/60" />
          <div className="absolute inset-0 bg-gradient-to-b from-[#162619]/85 via-[#162619]/75 to-[#162619]/95" />
        </div>

        <header className="relative z-10 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-5 flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 text-[#FFFDF8]">
            <BrandLogo size="xs" variant="cream" showWordmark={false} enableDeveloperTap={false} />
            <span className="text-xs font-mono tracking-wider uppercase text-[#E5EEE3]/85">
              /superadmin
            </span>
          </div>
          <button
            type="button"
            onClick={handleSafeNavigateToApp}
            className="min-h-[40px] px-4 rounded-xl bg-[#FFFDF8]/15 hover:bg-[#FFFDF8]/25 border border-white/25 text-[#FFFDF8] text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Aplikasi</span>
          </button>
        </header>

        <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-8">
          <section className="w-full max-w-md rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] shadow-2xl p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-3">
              <div className="flex justify-center">
                <BrandLogo size="md" variant="light" enableDeveloperTap={false} />
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#2B3F29]">
                  Konsol Pembuat Aplikasi
                </p>
                <h1 className="font-serif-brand text-2xl font-bold text-[#1B271B] tracking-tight">
                  Super Admin Console
                </h1>
                <p className="text-xs sm:text-sm text-[#4A554A] leading-relaxed">
                  Halaman terisolasi khusus pembuat untuk mengelola mode Pro, Trial, Dev Mode, dan
                  daftar license key secara real-time.
                </p>
              </div>
            </div>

            <form onSubmit={handleLogin} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="superadmin-master-key"
                  className="block text-xs font-semibold text-[#243825]"
                >
                  Developer Master Key
                </label>
                <div className="relative flex items-center">
                  <KeyRound className="pointer-events-none absolute left-3.5 w-4 h-4 text-[#6E786D]" />
                  <input
                    id="superadmin-master-key"
                    type={showMaster ? 'text' : 'password'}
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    disabled={authenticating}
                    value={masterInput}
                    onChange={(e) => {
                      setMasterInput(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="Masukkan DEVELOPER_MASTER_KEY"
                    className="w-full min-h-[48px] pl-10 pr-12 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm font-mono tracking-wider text-[#1B271B] placeholder:tracking-normal placeholder:text-[#6E786D]/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMaster((prev) => !prev)}
                    aria-label={showMaster ? 'Sembunyikan kunci master' : 'Tampilkan kunci master'}
                    className="absolute right-1 min-h-[44px] min-w-[44px] rounded-xl text-[#4A554A] hover:text-[#1B271B] hover:bg-[#F1ECE0] flex items-center justify-center transition cursor-pointer"
                  >
                    {showMaster ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#E2A898] bg-[#C87058]/12 px-3.5 py-3 text-xs text-[#7A311E]"
                >
                  <AlertCircle className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={authenticating}
                className="w-full min-h-[48px] px-5 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
              >
                {authenticating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Memverifikasi ke Server...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Masuk Konsol Super Admin</span>
                  </>
                )}
              </button>
            </form>

            <div className="pt-3 border-t border-[#EAE5D9] flex items-center justify-center gap-2 text-[11px] text-[#6E786D]">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Validasi server-side · Sesi terenkripsi sementara di sessionStorage</span>
            </div>
          </section>
        </main>

        <footer className="relative z-10 pb-5 text-center text-[11px] text-[#E5EEE3]/65">
          Perumahan Saung Kebun · Rute Terisolasi Super Admin
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#F6F3EA] text-[#1B271B] flex flex-col">
      {/* Header Atas Konsol */}
      <header className="sticky top-0 z-30 bg-[#243825] text-[#FFFDF8] border-b border-white/10 shadow-sm">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size="xs" variant="cream" showWordmark={false} enableDeveloperTap={false} />
            <div className="min-w-0">
              <h1 className="font-serif-brand text-base sm:text-lg font-bold tracking-tight text-[#FFFDF8] truncate">
                Konsol Super Admin · Saung Kebun
              </h1>
              <p className="text-[11px] text-[#E5EEE3]/80 truncate">
                Kendali Lisensi, Mode Aplikasi Real-Time &amp; Akses Uji Pembuat
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleRefresh()}
              aria-label="Segarkan status sistem"
              className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-[#FFFDF8] text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Segarkan</span>
            </button>

            <button
              type="button"
              onClick={handleSafeNavigateToApp}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#E5EEE3] hover:bg-[#D5E6D2] text-[#243825] text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Buka / Uji Aplikasi</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[38px] px-3 rounded-xl border border-white/25 hover:bg-white/10 text-[#FFFDF8] text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Notifikasi Aksi */}
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-[#E2A898] bg-[#C87058]/12 px-4 py-3 text-xs sm:text-sm text-[#7A311E]"
          >
            <AlertCircle className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3] px-4 py-3 text-xs sm:text-sm text-[#243825]"
          >
            <CheckCircle2 className="w-4 h-4 text-[#2B3F29] shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {systemConfig.is_locked && systemConfig.app_mode !== 'dev' && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#E2A898] bg-[#C87058]/14 px-4 py-3.5 text-xs sm:text-sm text-[#7A311E]"
          >
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Kunci Darurat (is_locked = true) Masih Aktif</p>
                <p className="text-xs mt-0.5">
                  Meskipun mode berada di {systemConfig.app_mode === 'pro' ? 'Versi Pro' : 'Versi Trial'},
                  aplikasi tetap terkunci untuk warga/pengurus sampai tombol Buka Kunci ditekan.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleSaveLockConfig(false)}
              className="min-h-[38px] px-4 rounded-xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Buka Kunci Sekarang</span>
            </button>
          </div>
        )}

        {syncWarning && (
          <div
            role="status"
            className="rounded-2xl border border-[#E2C285] bg-[#F4E4C4]/65 px-4 py-3.5 text-xs sm:text-sm text-[#5C4114] space-y-2.5"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-[#9E6A1C] shrink-0 mt-0.5" />
              <div className="space-y-2 min-w-0 flex-1">
                <p className="font-bold">Sinkronisasi ke Database Supabase Belum Aktif</p>
                <p className="text-xs leading-relaxed">{syncWarning}</p>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] font-semibold">
                    Atau jalankan SQL berikut di Supabase SQL Editor:
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySyncSql()}
                    className="min-h-[30px] px-2.5 rounded-lg bg-[#FFFDF8] hover:bg-[#F6F3EA] border border-[#D4B072] text-[#4A3410] text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {copiedSql ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedSql ? 'Tersalin' : 'Salin SQL'}</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded-xl bg-[#FFFDF8]/90 border border-[#E2C285] text-[11px] font-mono text-[#1B271B] overflow-x-auto select-all whitespace-pre-wrap">
                  {syncUnlockSql}
                </pre>
              </div>
            </div>
          </div>
        )}

        {/* Ringkasan Status Global Saat Ini */}
        <section className="rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#6E786D]">
                Status Global Aplikasi Saat Ini
              </p>
              <h2 className="font-serif-brand text-xl sm:text-2xl font-bold text-[#1B271B]">
                {currentModeLabel}
              </h2>
              <p className="text-xs text-[#4A554A]">
                Diperbarui: {formatReadableDateTime(systemConfig.updated_at)}
                {sessionExpiresAt
                  ? ` · Sesi konsol aktif s.d. ${formatReadableDateTime(sessionExpiresAt)}`
                  : ''}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:items-center gap-3 text-xs">
              <div className="rounded-2xl bg-[#F6F3EA] border border-[#E6E2D6] px-3.5 py-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#6E786D]">
                  Kunci Aktif
                </div>
                <div className="font-mono font-semibold text-[#1B271B] mt-0.5">
                  {systemConfig.active_license_key || 'Belum ditautkan'}
                </div>
              </div>
              <div className="rounded-2xl bg-[#F6F3EA] border border-[#E6E2D6] px-3.5 py-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#6E786D]">
                  Akses Publik
                </div>
                <div
                  className={`font-semibold mt-0.5 ${
                    systemConfig.app_mode === 'dev' || systemConfig.is_locked || trialExpired
                      ? 'text-[#A44831]'
                      : 'text-[#2B3F29]'
                  }`}
                >
                  {systemConfig.app_mode === 'dev' || systemConfig.is_locked || trialExpired
                    ? 'Terkunci / Diblokir'
                    : 'Terbuka Normal'}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Kontrol 3 Mode Aplikasi Real-Time */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#1B271B]">
                Pilih Mode Aplikasi Real-Time
              </h2>
              <p className="text-xs text-[#4A554A]">
                Perubahan langsung disinkronkan ke seluruh perangkat Warga, Keamanan, dan Pengurus.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* 1. Versi Pro */}
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleSwitchMode('pro')}
              className={`text-left rounded-3xl p-5 border-2 transition cursor-pointer flex flex-col justify-between gap-4 ${
                systemConfig.app_mode === 'pro' && !systemConfig.is_locked
                  ? 'bg-[#E5EEE3]/75 border-[#2B3F29] shadow-md'
                  : 'bg-[#FFFDF8] border-[#E6E2D6] hover:border-[#9EB399]'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-2xl bg-[#2B3F29] text-[#FFFDF8] flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  {systemConfig.app_mode === 'pro' && !systemConfig.is_locked && (
                    <span className="text-[11px] font-bold text-[#243825] bg-[#FFFDF8] border border-[#2B3F29]/30 px-2.5 py-1 rounded-lg">
                      Mode Aktif
                    </span>
                  )}
                </div>
                <h3 className="text-base font-bold text-[#1B271B]">Versi Pro (Aktif Penuh)</h3>
                <p className="text-xs text-[#4A554A] leading-relaxed">
                  Membuka seluruh fitur aplikasi untuk warga, keamanan, dan pengurus tanpa batasan
                  waktu maupun banner trial.
                </p>
              </div>
              <div className="text-xs font-bold text-[#2B3F29] inline-flex items-center gap-1.5">
                {busyAction === 'mode:pro' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Mengaktifkan Pro...</span>
                  </>
                ) : (
                  <span>Aktifkan Versi Pro</span>
                )}
              </div>
            </button>

            {/* 2. Versi Trial */}
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleSwitchMode('trial')}
              className={`text-left rounded-3xl p-5 border-2 transition cursor-pointer flex flex-col justify-between gap-4 ${
                systemConfig.app_mode === 'trial' && !systemConfig.is_locked
                  ? 'bg-[#F4E4C4]/45 border-[#A87528] shadow-md'
                  : 'bg-[#FFFDF8] border-[#E6E2D6] hover:border-[#D4B072]'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-2xl bg-[#9E6A1C] text-[#FFFDF8] flex items-center justify-center">
                    <Clock className="w-5 h-5" />
                  </div>
                  {systemConfig.app_mode === 'trial' && !systemConfig.is_locked && (
                    <span className="text-[11px] font-bold text-[#6E4911] bg-[#FFFDF8] border border-[#A87528]/35 px-2.5 py-1 rounded-lg">
                      Mode Aktif
                    </span>
                  )}
                </div>
                <h3 className="text-base font-bold text-[#1B271B]">
                  Versi Trial (Uji Coba Terbatas)
                </h3>
                <p className="text-xs text-[#4A554A] leading-relaxed">
                  Menampilkan banner indikator &ldquo;Versi Trial&rdquo; dan otomatis mengunci
                  aplikasi ketika batas waktu uji coba terlewati.
                </p>
              </div>
              <div className="text-xs font-bold text-[#7A5418] inline-flex items-center gap-1.5">
                {busyAction === 'mode:trial' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Mengaktifkan Trial...</span>
                  </>
                ) : (
                  <span>Aktifkan Versi Trial</span>
                )}
              </div>
            </button>

            {/* 3. Dev Mode */}
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleSwitchMode('dev')}
              className={`text-left rounded-3xl p-5 border-2 transition cursor-pointer flex flex-col justify-between gap-4 ${
                systemConfig.app_mode === 'dev'
                  ? 'bg-[#C87058]/14 border-[#A44831] shadow-md'
                  : 'bg-[#FFFDF8] border-[#E6E2D6] hover:border-[#D79684]'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-2xl bg-[#A44831] text-[#FFFDF8] flex items-center justify-center">
                    <Wrench className="w-5 h-5" />
                  </div>
                  {systemConfig.app_mode === 'dev' && (
                    <span className="text-[11px] font-bold text-[#7A311E] bg-[#FFFDF8] border border-[#A44831]/35 px-2.5 py-1 rounded-lg">
                      Mode Aktif
                    </span>
                  )}
                </div>
                <h3 className="text-base font-bold text-[#1B271B]">
                  Dev Mode (Nonaktif Jarak Jauh)
                </h3>
                <p className="text-xs text-[#4A554A] leading-relaxed">
                  Memblokir seluruh warga, keamanan, dan pengurus dengan layar pemeliharaan; sesi
                  Super Admin Anda tetap bisa mengakses aplikasi.
                </p>
              </div>
              <div className="text-xs font-bold text-[#A44831] inline-flex items-center gap-1.5">
                {busyAction === 'mode:dev' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Mengaktifkan Dev Mode...</span>
                  </>
                ) : (
                  <span>Aktifkan Dev Mode</span>
                )}
              </div>
            </button>
          </div>
        </section>

        {/* Pengaturan Batas Trial & Pesan Penguncian */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Batas Waktu Trial */}
          <div className="rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] p-5 sm:p-6 space-y-4 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#F4E4C4]/70 border border-[#E2C285] text-[#6E4911] flex items-center justify-center shrink-0">
                <CalendarClock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#1B271B]">
                  Batas Waktu Uji Coba (Trial)
                </h3>
                <p className="text-xs text-[#4A554A] mt-0.5">
                  Saat mode Trial aktif dan waktu ini terlewati, aplikasi otomatis terkunci di semua
                  perangkat.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="trial-expiry-input"
                className="block text-xs font-semibold text-[#243825]"
              >
                Tanggal &amp; Jam Berakhir Trial
              </label>
              <input
                id="trial-expiry-input"
                type="datetime-local"
                value={trialExpiryInput}
                onChange={(e) => setTrialExpiryInput(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm font-mono text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29]"
              />
              <p className="text-[11px] text-[#6E786D]">
                Tersimpan di server: {formatReadableDateTime(systemConfig.trial_expires_at)}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleApplyTrialPresetDays(7)}
                className="min-h-[36px] px-3 rounded-xl bg-[#F6F3EA] hover:bg-[#E5EEE3] border border-[#D9D4C5] text-xs font-semibold text-[#243825] transition cursor-pointer"
              >
                +7 Hari
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleApplyTrialPresetDays(14)}
                className="min-h-[36px] px-3 rounded-xl bg-[#F6F3EA] hover:bg-[#E5EEE3] border border-[#D9D4C5] text-xs font-semibold text-[#243825] transition cursor-pointer"
              >
                +14 Hari
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleApplyTrialPresetDays(30)}
                className="min-h-[36px] px-3 rounded-xl bg-[#F6F3EA] hover:bg-[#E5EEE3] border border-[#D9D4C5] text-xs font-semibold text-[#243825] transition cursor-pointer"
              >
                +30 Hari
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleApplyTrialPresetDays(null)}
                className="min-h-[36px] px-3 rounded-xl bg-[#F6F3EA] hover:bg-[#EFE9DA] border border-[#D9D4C5] text-xs font-semibold text-[#4A554A] transition cursor-pointer"
              >
                Tanpa Batas
              </button>
            </div>

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void handleSaveTrialExpiry()}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer"
            >
              {busyAction === 'trial_expiry' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>Simpan Batas Waktu Trial</span>
            </button>
          </div>

          {/* Pesan Penguncian & Kunci Manual */}
          <div className="rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] p-5 sm:p-6 space-y-4 shadow-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#C87058]/14 border border-[#E2A898] text-[#A44831] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#1B271B]">
                    Pesan Layar Penguncian (lock_message)
                  </h3>
                  <p className="text-xs text-[#4A554A] mt-0.5">
                    Tampil pada seluruh perangkat pengguna ketika Dev Mode atau kunci aktif.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lock-message-input"
                className="block text-xs font-semibold text-[#243825]"
              >
                Teks Pesan Penguncian
              </label>
              <textarea
                id="lock-message-input"
                rows={3}
                maxLength={280}
                value={lockMessageInput}
                onChange={(e) => setLockMessageInput(e.target.value)}
                placeholder="Contoh: Akses aplikasi sedang dikunci. Masukkan key aktivasi dari developer untuk membuka akses."
                className="w-full p-3.5 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] resize-none"
              />
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleSaveLockConfig()}
                className="flex-1 min-w-[160px] min-h-[44px] px-4 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {busyAction === 'lock_config' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>Simpan Pesan</span>
              </button>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleSaveLockConfig(!systemConfig.is_locked)}
                className={`min-h-[44px] px-4 rounded-2xl border text-xs font-bold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
                  systemConfig.is_locked
                    ? 'border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#D5E6D2] text-[#243825]'
                    : 'border-[#E2A898] bg-[#C87058]/14 hover:bg-[#C87058]/24 text-[#7A311E]'
                }`}
              >
                {systemConfig.is_locked ? (
                  <>
                    <Unlock className="w-4 h-4" />
                    <span>Buka Kunci</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>Kunci Darurat</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Manajemen License Key (SK-XXXX-XXXX-XXXX) */}
        <section className="rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] p-5 sm:p-6 space-y-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#E5EEE3] border border-[#C6D2BF] text-[#243825] flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#1B271B]">
                  Manajemen License Key (SK-XXXX-XXXX-XXXX)
                </h2>
                <p className="text-xs text-[#4A554A] mt-0.5">
                  Buat key lisensi baru, aktifkan secara jarak jauh, cabut, atau hapus key yang
                  terdaftar.
                </p>
              </div>
            </div>
          </div>

          {/* Generator Key Baru */}
          <div className="rounded-2xl bg-[#F6F3EA] border border-[#E6E2D6] p-4 space-y-3.5">
            {/* Pilihan Jenis Key Aktivasi */}
            <div className="space-y-2">
              <p className="text-xs font-bold text-[#243825]">
                Pilih Jenis Key Aktivasi untuk Akun Publik (Admin, Warga &amp; Keamanan)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => {
                    setNewKeyType('pro_lifetime');
                    setNewKeyCustomExpiry('');
                  }}
                  className={`text-left rounded-2xl border p-3.5 transition cursor-pointer ${
                    newKeyType === 'pro_lifetime'
                      ? 'border-[#2B3F29] bg-[#E5EEE3]/70 ring-1 ring-[#2B3F29]'
                      : 'border-[#D9D4C5] bg-[#FFFDF8] hover:border-[#2B3F29]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1B271B]">
                      <ShieldCheck className="w-4 h-4 text-[#2B3F29]" />
                      Key Pro (Aktif Selamanya)
                    </span>
                    {newKeyType === 'pro_lifetime' && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#2B3F29] text-[#FFFDF8]">
                        Dipilih
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#4A554A] mt-1 leading-relaxed">
                    Membuka seluruh portal secara permanen ke Versi Pro tanpa batas waktu.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => setNewKeyType('timed')}
                  className={`text-left rounded-2xl border p-3.5 transition cursor-pointer ${
                    newKeyType === 'timed'
                      ? 'border-[#B6812D] bg-[#F4E4C4]/60 ring-1 ring-[#B6812D]'
                      : 'border-[#D9D4C5] bg-[#FFFDF8] hover:border-[#B6812D]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1B271B]">
                      <Clock className="w-4 h-4 text-[#7A5418]" />
                      Key Aktivasi Berjangka
                    </span>
                    {newKeyType === 'timed' && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#7A5418] text-[#FFFDF8]">
                        Dipilih
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#4A554A] mt-1 leading-relaxed">
                    Mengaktifkan aplikasi sesuai durasi tertentu dan otomatis terkunci saat habis.
                  </p>
                </button>
              </div>
            </div>

            {/* Pengaturan Durasi untuk Key Aktivasi Berjangka */}
            {newKeyType === 'timed' && (
              <div className="rounded-xl bg-[#FFFDF8] border border-[#E2C285] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#5C4114] inline-flex items-center gap-1.5">
                    <CalendarClock className="w-4 h-4 text-[#7A5418]" />
                    Masa Berlaku Key Berjangka
                  </span>
                  <span className="text-[11px] text-[#6E786D]">
                    {newKeyCustomExpiry
                      ? `Kustom s.d. ${formatReadableDateTime(new Date(newKeyCustomExpiry).toISOString())}`
                      : `Preset: ${newKeyDurationDays} hari sejak dibuat`}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[7, 30, 90, 180, 365].map((days) => {
                    const isSelected = !newKeyCustomExpiry && newKeyDurationDays === days;
                    return (
                      <button
                        key={days}
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => {
                          setNewKeyDurationDays(days);
                          setNewKeyCustomExpiry('');
                        }}
                        className={`min-h-[34px] px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                          isSelected
                            ? 'border-[#7A5418] bg-[#F4E4C4] text-[#4A3410]'
                            : 'border-[#D9D4C5] bg-[#F6F3EA] hover:bg-[#EFE9DA] text-[#243825]'
                        }`}
                      >
                        {days === 365 ? '1 Tahun (365 Hari)' : `${days} Hari`}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="new-key-custom-expiry"
                    className="block text-[11px] font-semibold text-[#5C4114]"
                  >
                    Atau Pilih Tanggal &amp; Jam Berakhir Kustom (opsional)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="new-key-custom-expiry"
                      type="datetime-local"
                      value={newKeyCustomExpiry}
                      onChange={(e) => setNewKeyCustomExpiry(e.target.value)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl border border-[#D9D4C5] bg-[#FFFDF8] text-xs sm:text-sm text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7A5418]"
                    />
                    {newKeyCustomExpiry && (
                      <button
                        type="button"
                        onClick={() => setNewKeyCustomExpiry('')}
                        className="min-h-[40px] px-3 rounded-xl border border-[#D9D4C5] bg-[#F6F3EA] hover:bg-[#EFE9DA] text-xs font-semibold text-[#4A554A] cursor-pointer"
                      >
                        Pakai Preset Hari
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2.5">
              <input
                type="text"
                value={holderInput}
                onChange={(e) => setHolderInput(e.target.value)}
                placeholder="Nama pemegang lisensi (mis. Perumahan Saung Kebun)"
                className="min-h-[44px] px-3.5 rounded-xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29]"
              />
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleCreateKey(false)}
                className="min-h-[44px] px-4 rounded-xl border border-[#2B3F29] bg-[#FFFDF8] hover:bg-[#E5EEE3] text-[#243825] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                {busyAction === 'create_key' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>{newKeyType === 'timed' ? 'Buat Key Berjangka' : 'Buat Key Pro'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => void handleCreateKey(true)}
                className="min-h-[44px] px-4 rounded-xl bg-[#2B3F29] hover:bg-[#243825] text-[#FFFDF8] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                {busyAction === 'create_activate_key' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>
                  {newKeyType === 'timed' ? 'Buat & Aktifkan Berjangka' : 'Buat & Aktifkan Pro'}
                </span>
              </button>
            </div>

            {newlyGeneratedKey && (
              <div className="rounded-2xl bg-[#FFFDF8] border border-[#2B3F29]/30 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[11px] font-bold text-[#2B3F29]">
                      Key Aktivasi Berhasil Dibuat (berikan ke Admin, Warga, atau Keamanan):
                    </p>
                    <span
                      className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md ${
                        newlyGeneratedMeta?.keyType === 'timed'
                          ? 'bg-[#F4E4C4] text-[#5C4114]'
                          : 'bg-[#E5EEE3] text-[#243825]'
                      }`}
                    >
                      {newlyGeneratedMeta?.keyType === 'timed'
                        ? `Berjangka · s.d. ${formatReadableDateTime(newlyGeneratedMeta.expiresAt)}`
                        : 'Pro · Aktif Selamanya'}
                    </span>
                  </div>
                  <p className="font-mono text-sm sm:text-base font-bold tracking-wider text-[#1B271B] select-all">
                    {newlyGeneratedKey}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyGeneratedKey()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#E5EEE3] hover:bg-[#D5E6D2] text-[#243825] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey ? 'Tersalin' : 'Salin Key'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Daftar License Key Terdaftar */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#6E786D]">
                Daftar License Key Terdaftar ({licenses.length})
              </h3>
            </div>

            {licenses.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#D9D4C5] bg-[#F6F3EA]/60 p-6 text-center text-xs text-[#6E786D]">
                Belum ada license key terdaftar. Gunakan generator di atas untuk membuat Key Pro
                (Aktif Selamanya) atau Key Berjangka berformat{' '}
                <span className="font-mono">SK-XXXX-XXXX-XXXX</span>.
              </div>
            ) : (
              <div className="divide-y divide-[#EAE5D9] rounded-2xl border border-[#E6E2D6] overflow-hidden bg-[#FFFDF8]">
                {licenses.map((item) => {
                  const isCurrentActiveKey =
                    systemConfig.active_license_key === item.licenseKeyMasked &&
                    item.status === 'active';
                  const isTimedKey = Boolean(item.expiresAt);
                  const expiresAtMs = item.expiresAt ? Date.parse(item.expiresAt) : NaN;
                  const isTimedExpired =
                    isTimedKey && Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now();
                  return (
                    <div
                      key={item.licenseKeyHash}
                      className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#1B271B]">
                            {item.licenseKeyMasked}
                          </span>
                          <span
                            className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md ${
                              item.status === 'active' && !isTimedExpired
                                ? 'bg-[#E5EEE3] text-[#243825]'
                                : item.status === 'revoked'
                                  ? 'bg-[#C87058]/15 text-[#7A311E]'
                                  : 'bg-[#EAE5D9] text-[#4A554A]'
                            }`}
                          >
                            {item.status === 'revoked'
                              ? 'Dicabut'
                              : isTimedExpired || item.status === 'expired'
                                ? 'Kedaluwarsa'
                                : isCurrentActiveKey
                                  ? 'Aktif Terpasang'
                                  : 'Aktif'}
                          </span>
                          <span
                            className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md ${
                              !isTimedKey
                                ? 'bg-[#2B3F29]/10 text-[#243825]'
                                : isTimedExpired
                                  ? 'bg-[#C87058]/15 text-[#7A311E]'
                                  : 'bg-[#F4E4C4] text-[#5C4114]'
                            }`}
                          >
                            {!isTimedKey
                              ? 'Pro · Aktif Selamanya'
                              : isTimedExpired
                                ? `Berjangka · Kedaluwarsa (${formatReadableDateTime(item.expiresAt)})`
                                : `Berjangka · s.d. ${formatReadableDateTime(item.expiresAt)}`}
                          </span>
                        </div>
                        <p className="text-xs text-[#4A554A] truncate">
                          {item.holderName} · Diperbarui {formatReadableDateTime(item.updatedAt)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={Boolean(busyAction) || isCurrentActiveKey || isTimedExpired}
                          onClick={() => void handleActivateKey(item.licenseKeyHash)}
                          className="min-h-[36px] px-3 rounded-xl bg-[#E5EEE3] hover:bg-[#D5E6D2] disabled:opacity-50 text-[#243825] text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                        >
                          {busyAction === `activate:${item.licenseKeyHash}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>Aktifkan</span>
                        </button>

                        {item.status !== 'revoked' && (
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            onClick={() => void handleRevokeKey(item.licenseKeyHash)}
                            className="min-h-[36px] px-3 rounded-xl bg-[#F4E4C4]/70 hover:bg-[#F4E4C4] disabled:opacity-50 text-[#5C4114] text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                          >
                            {busyAction === `revoke:${item.licenseKeyHash}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Ban className="w-3.5 h-3.5" />
                            )}
                            <span>Cabut</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => void handleDeleteKey(item.licenseKeyHash)}
                          aria-label={`Hapus license key ${item.licenseKeyMasked}`}
                          className="min-h-[36px] px-3 rounded-xl border border-[#E2A898] hover:bg-[#C87058]/15 disabled:opacity-50 text-[#A44831] text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                        >
                          {busyAction === `delete:${item.licenseKeyHash}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          <span>Hapus</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
