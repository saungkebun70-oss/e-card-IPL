import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Power,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { formatTanggalWaktu } from '../lib/format';
import {
  authenticateDeveloperMasterKey,
  fetchDeveloperControlStatus,
  setDeveloperEdition,
  setRemoteAppEnabled,
  type DeveloperControlSnapshot,
} from '../lib/licenseService';

interface DeveloperControlModalProps {
  open: boolean;
  onClose: () => void;
  onStateChanged: () => Promise<void>;
}

export function DeveloperControlModal({
  open,
  onClose,
  onStateChanged,
}: DeveloperControlModalProps) {
  const [masterKeyInput, setMasterKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);

  // Token sesi pembuat hanya disimpan di memori React (tidak pernah di localStorage/sessionStorage)
  const [devToken, setDevToken] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<DeveloperControlSnapshot | null>(null);
  const [disabledMessageInput, setDisabledMessageInput] = useState(
    'Layanan aplikasi sedang dinonaktifkan sementara oleh pembuat sistem.'
  );
  const [actionBusy, setActionBusy] = useState<'toggle_app' | 'edition' | 'refresh' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleLockAndClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleLockAndClose = () => {
    setMasterKeyInput('');
    setShowKey(false);
    setDevToken(null);
    setSnapshot(null);
    setErrorMessage(null);
    setFeedbackMessage(null);
    setActionBusy(null);
    onClose();
  };

  if (!open) return null;

  const handleAuthSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (authenticating) return;

    const trimmed = masterKeyInput.trim();
    if (!trimmed) {
      setErrorMessage('Masukkan kode DEVELOPER_MASTER_KEY terlebih dahulu.');
      return;
    }

    setAuthenticating(true);
    setErrorMessage(null);
    setFeedbackMessage(null);

    try {
      const res = await authenticateDeveloperMasterKey(trimmed);
      if (!res.ok || !res.token || !res.snapshot) {
        setErrorMessage(res.error || 'Kode DEVELOPER_MASTER_KEY tidak valid.');
        return;
      }
      setDevToken(res.token);
      setSnapshot(res.snapshot);
      if (res.snapshot.remoteDisabledMessage) {
        setDisabledMessageInput(res.snapshot.remoteDisabledMessage);
      }
      setMasterKeyInput('');
      setShowKey(false);
    } finally {
      setAuthenticating(false);
    }
  };

  const handleRefreshPanel = async () => {
    if (!devToken || actionBusy) return;
    setActionBusy('refresh');
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const res = await fetchDeveloperControlStatus(devToken);
      if (!res.ok || !res.snapshot) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          setDevToken(null);
          setSnapshot(null);
        }
        setErrorMessage(res.error || 'Gagal memperbarui status.');
        return;
      }
      setSnapshot(res.snapshot);
      if (res.snapshot.remoteDisabledMessage) {
        setDisabledMessageInput(res.snapshot.remoteDisabledMessage);
      }
      await onStateChanged();
      setFeedbackMessage('Status server berhasil disinkronkan.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleRemoteApp = async (targetEnabled: boolean) => {
    if (!devToken || actionBusy) return;
    setActionBusy('toggle_app');
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const res = await setRemoteAppEnabled(
        devToken,
        targetEnabled,
        targetEnabled ? undefined : disabledMessageInput
      );
      if (!res.ok) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          setDevToken(null);
          setSnapshot(null);
        }
        setErrorMessage(res.error || 'Gagal mengubah status aplikasi.');
        return;
      }
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              remoteAppEnabled:
                typeof res.remoteAppEnabled === 'boolean' ? res.remoteAppEnabled : targetEnabled,
              remoteDisabledMessage: res.remoteDisabledMessage ?? null,
              remoteControlUpdatedAt: res.remoteControlUpdatedAt ?? new Date().toISOString(),
            }
          : prev
      );
      await onStateChanged();
      setFeedbackMessage(
        targetEnabled
          ? 'Aplikasi diaktifkan kembali untuk semua pengguna.'
          : 'Aplikasi dinonaktifkan dari jarak jauh untuk semua pengguna.'
      );
    } finally {
      setActionBusy(null);
    }
  };

  const handleSwitchEdition = async (targetEdition: 'pro' | 'trial') => {
    if (!devToken || actionBusy) return;
    setActionBusy('edition');
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const res = await setDeveloperEdition(devToken, targetEdition);
      if (!res.ok) {
        if (res.error?.includes('berakhir') || res.error?.includes('tidak valid')) {
          setDevToken(null);
          setSnapshot(null);
        }
        setErrorMessage(res.error || 'Gagal mengubah edisi aplikasi.');
        return;
      }
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              edition: targetEdition,
              activeLicense: res.activeLicense
                ? {
                    licenseKeyMasked: res.activeLicense.licenseKeyMasked,
                    keyHash: res.activeLicense.keyHash,
                    holderName: res.activeLicense.holderName,
                    status: 'active',
                    activatedAt: res.activeLicense.activatedAt,
                    expiresAt: res.activeLicense.expiresAt,
                  }
                : null,
            }
          : prev
      );
      await onStateChanged();
      setFeedbackMessage(
        targetEdition === 'pro'
          ? 'Edisi aplikasi dialihkan ke Versi Pro.'
          : 'Edisi aplikasi dikembalikan ke Versi Trial.'
      );
    } finally {
      setActionBusy(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="developer-panel-title"
      className="fixed inset-0 z-[120] overflow-y-auto bg-[#142015]/70 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-lg rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] shadow-2xl overflow-hidden text-[#1B271B]">
        {/* Header Modal */}
        <div className="px-5 py-4 bg-[#243825] text-[#FFFDF8] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo
              size="xs"
              variant="cream"
              showWordmark={false}
              enableDeveloperTap={false}
              className="w-8 h-8 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[#E5EEE3]/85 leading-tight truncate">
                Akses Pembuat Sistem
              </p>
              <h2
                id="developer-panel-title"
                className="font-serif-brand text-base sm:text-lg font-bold tracking-tight truncate"
              >
                Panel Kendali Pembuat
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLockAndClose}
            aria-label="Tutup panel kendali pembuat"
            className="min-h-[40px] min-w-[40px] rounded-full bg-white/15 hover:bg-white/25 text-[#FFFDF8] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {!devToken || !snapshot ? (
            <form onSubmit={handleAuthSubmit} className="space-y-4" noValidate>
              <p className="text-xs sm:text-sm text-[#4A554A] leading-relaxed">
                Masukkan kode <code className="font-mono font-semibold text-[#243825]">DEVELOPER_MASTER_KEY</code> untuk membuka kontrol aktivasi dan penonaktifan aplikasi dari jarak jauh.
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="developer-master-key-input"
                  className="block text-xs font-semibold text-[#243825]"
                >
                  DEVELOPER_MASTER_KEY
                </label>
                <div className="relative flex items-center">
                  <KeyRound
                    className="pointer-events-none absolute left-3.5 w-4 h-4 text-[#6E786D]"
                    aria-hidden="true"
                  />
                  <input
                    id="developer-master-key-input"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    autoFocus
                    disabled={authenticating}
                    value={masterKeyInput}
                    onChange={(e) => {
                      setMasterKeyInput(e.target.value.toUpperCase());
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="Masukkan kode DEVELOPER_MASTER_KEY"
                    className="w-full min-h-[48px] pl-10 pr-12 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm font-mono tracking-wider text-[#1B271B] placeholder:text-[#6E786D]/70 placeholder:tracking-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] focus:border-[#2B3F29]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? 'Sembunyikan kode master' : 'Tampilkan kode master'}
                    className="absolute right-1 min-h-[44px] min-w-[44px] rounded-xl text-[#4A554A] hover:text-[#1B271B] hover:bg-[#F1ECE0] flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#E2A898] bg-[#C87058]/12 px-3.5 py-3 text-xs text-[#7A311E] leading-relaxed"
                >
                  <AlertCircle className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleLockAndClose}
                  className="min-h-[44px] px-4 rounded-2xl border border-[#E6E2D6] bg-[#F6F3EA] hover:bg-[#EAE5D9] text-xs font-semibold text-[#4A554A] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={authenticating}
                  className="min-h-[46px] px-5 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  {authenticating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Memverifikasi...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Buka Panel Kendali</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-5">
              {feedbackMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/65 px-3.5 py-2.5 text-xs text-[#243825] leading-relaxed"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#2B3F29] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{feedbackMessage}</span>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-2xl border border-[#E2A898] bg-[#C87058]/12 px-3.5 py-2.5 text-xs text-[#7A311E] leading-relaxed"
                >
                  <AlertCircle className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Kontrol 1: Aktifkan / Nonaktifkan Aplikasi Jarak Jauh */}
              <div className="rounded-2xl border border-[#E6E2D6] bg-[#FAF7F0] p-4 space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6E786D]">
                      Kendali Operasional Jarak Jauh
                    </p>
                    <h3 className="text-base font-bold text-[#1B271B]">
                      {snapshot.remoteAppEnabled
                        ? 'Aplikasi Sedang Aktif'
                        : 'Aplikasi Sedang Dinonaktifkan'}
                    </h3>
                    {snapshot.remoteControlUpdatedAt && (
                      <p className="text-[11px] font-mono text-[#6E786D] tabular-nums">
                        Diperbarui: {formatTanggalWaktu(snapshot.remoteControlUpdatedAt)}
                      </p>
                    )}
                  </div>
                  <Power
                    className={`w-5 h-5 shrink-0 ${
                      snapshot.remoteAppEnabled ? 'text-[#2B3F29]' : 'text-[#C87058]'
                    }`}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="dev-disabled-message"
                    className="block text-xs font-semibold text-[#243825]"
                  >
                    Pesan layar saat dinonaktifkan
                  </label>
                  <textarea
                    id="dev-disabled-message"
                    rows={2}
                    maxLength={280}
                    disabled={Boolean(actionBusy)}
                    value={disabledMessageInput}
                    onChange={(e) => setDisabledMessageInput(e.target.value)}
                    placeholder="Contoh: Aplikasi sedang dinonaktifkan sementara oleh pembuat."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D4C5] bg-[#FFFDF8] text-xs text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] resize-none"
                  />
                </div>

                <div className="flex flex-wrap gap-2.5">
                  {snapshot.remoteAppEnabled ? (
                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => void handleToggleRemoteApp(false)}
                      className="w-full min-h-[46px] px-4 rounded-2xl bg-[#C87058] hover:bg-[#B25C45] disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {actionBusy === 'toggle_app' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Power className="w-4 h-4" />
                      )}
                      <span>Nonaktifkan Aplikasi Sekarang</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(actionBusy)}
                      onClick={() => void handleToggleRemoteApp(true)}
                      className="w-full min-h-[46px] px-4 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      {actionBusy === 'toggle_app' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Power className="w-4 h-4" />
                      )}
                      <span>Aktifkan Kembali Aplikasi</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Kontrol 2: Edisi Aplikasi (Versi Trial / Versi Pro) */}
              <div className="rounded-2xl border border-[#E6E2D6] bg-[#FAF7F0] p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6E786D]">
                      Status Edisi Aplikasi
                    </p>
                    <h3 className="text-base font-bold text-[#1B271B]">
                      {snapshot.edition === 'pro' ? 'Versi Pro Aktif' : 'Versi Trial'}
                    </h3>
                    {snapshot.activeLicense && (
                      <p className="text-[11px] font-mono text-[#6E786D] tabular-nums">
                        {snapshot.activeLicense.licenseKeyMasked} · {snapshot.activeLicense.holderName}
                      </p>
                    )}
                  </div>
                  <ShieldCheck
                    className={`w-5 h-5 shrink-0 ${
                      snapshot.edition === 'pro' ? 'text-[#2B3F29]' : 'text-[#6E786D]'
                    }`}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={Boolean(actionBusy) || snapshot.edition === 'pro'}
                    onClick={() => void handleSwitchEdition('pro')}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-50 text-[#FFFDF8] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {actionBusy === 'edition' && snapshot.edition !== 'pro' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>Aktifkan Versi Pro</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(actionBusy) || snapshot.edition === 'trial'}
                    onClick={() => void handleSwitchEdition('trial')}
                    className="min-h-[44px] px-3.5 rounded-xl border border-[#D9D4C5] bg-[#FFFDF8] hover:bg-[#EAE5D9] disabled:opacity-50 text-[#243825] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {actionBusy === 'edition' && snapshot.edition !== 'trial' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>Set ke Versi Trial</span>
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-[#EAE5D9] flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={Boolean(actionBusy)}
                  onClick={() => void handleRefreshPanel()}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#E6E2D6] bg-[#F6F3EA] hover:bg-[#E5EEE3] disabled:opacity-60 text-xs font-semibold text-[#243825] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${actionBusy === 'refresh' ? 'animate-spin' : ''}`} />
                  <span>Sinkronkan</span>
                </button>

                <button
                  type="button"
                  onClick={handleLockAndClose}
                  className="min-h-[42px] px-4 rounded-xl bg-[#243825] hover:bg-[#1B271B] text-xs font-bold text-[#FFFDF8] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Kunci &amp; Tutup</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
