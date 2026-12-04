import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { formatTanggalWaktu } from '../lib/format';
import {
  authenticateDeveloperMasterKey,
  createDeveloperLicenseKey,
  deleteDeveloperLicenseKey,
  fetchDeveloperControlStatus,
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
  const [lockMessageInput, setLockMessageInput] = useState(
    'Layanan aplikasi sedang dinonaktifkan sementara oleh pembuat sistem.'
  );
  const [newKeyHolderInput, setNewKeyHolderInput] = useState('Perumahan Saung Kebun');
  const [newlyGeneratedKey, setNewlyGeneratedKey] = useState<string | null>(null);
  const [copiedNewKey, setCopiedNewKey] = useState(false);
  const [confirmDeleteHash, setConfirmDeleteHash] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<
    'switch' | 'save_message' | 'create_key' | 'delete_key' | 'refresh' | null
  >(null);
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
    setNewlyGeneratedKey(null);
    setCopiedNewKey(false);
    setConfirmDeleteHash(null);
    setErrorMessage(null);
    setFeedbackMessage(null);
    setActionBusy(null);
    onClose();
  };

  if (!open) return null;

  const expireSessionIfUnauthorized = (err?: string): boolean => {
    if (err && (err.includes('berakhir') || err.includes('tidak valid'))) {
      setDevToken(null);
      setSnapshot(null);
      return true;
    }
    return false;
  };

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
        setLockMessageInput(res.snapshot.remoteDisabledMessage);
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
        expireSessionIfUnauthorized(res.error);
        setErrorMessage(res.error || 'Gagal memperbarui status.');
        return;
      }
      setSnapshot(res.snapshot);
      if (res.snapshot.remoteDisabledMessage) {
        setLockMessageInput(res.snapshot.remoteDisabledMessage);
      }
      await onStateChanged();
      setFeedbackMessage('Status panel kendali berhasil disinkronkan.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleSwitch = async () => {
    if (!devToken || !snapshot || actionBusy) return;
    const targetEnabled = !snapshot.remoteAppEnabled;
    setActionBusy('switch');
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const res = await setRemoteAppEnabled(devToken, targetEnabled, lockMessageInput);
      if (!res.ok) {
        expireSessionIfUnauthorized(res.error);
        setErrorMessage(res.error || 'Gagal mengubah sakelar aplikasi.');
        return;
      }
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              remoteAppEnabled:
                typeof res.remoteAppEnabled === 'boolean' ? res.remoteAppEnabled : targetEnabled,
              remoteDisabledMessage: res.remoteDisabledMessage ?? prev.remoteDisabledMessage,
              remoteControlUpdatedAt: res.remoteControlUpdatedAt ?? new Date().toISOString(),
            }
          : prev
      );
      await onStateChanged();
      setFeedbackMessage(
        targetEnabled
          ? 'Sakelar diubah ke AKTIF — seluruh perangkat pengguna dapat mengakses aplikasi.'
          : 'Sakelar diubah ke NONAKTIF — seluruh perangkat pengguna terkunci dengan pesan penguncian.'
      );
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveLockMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!devToken || !snapshot || actionBusy) return;
    setActionBusy('save_message');
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const res = await setRemoteAppEnabled(devToken, snapshot.remoteAppEnabled, lockMessageInput);
      if (!res.ok) {
        expireSessionIfUnauthorized(res.error);
        setErrorMessage(res.error || 'Gagal menyimpan pesan penguncian.');
        return;
      }
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              remoteDisabledMessage: res.remoteDisabledMessage ?? null,
              remoteControlUpdatedAt: res.remoteControlUpdatedAt ?? new Date().toISOString(),
            }
          : prev
      );
      await onStateChanged();
      setFeedbackMessage('Pesan penguncian (lock_message) berhasil disimpan.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleCreateLicenseKey = async () => {
    if (!devToken || actionBusy) return;
    setActionBusy('create_key');
    setErrorMessage(null);
    setFeedbackMessage(null);
    setCopiedNewKey(false);
    try {
      const res = await createDeveloperLicenseKey(devToken, newKeyHolderInput);
      if (!res.ok || !res.generatedKey) {
        expireSessionIfUnauthorized(res.error);
        setErrorMessage(res.error || 'Gagal membuat license key baru.');
        return;
      }
      setNewlyGeneratedKey(res.generatedKey);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              licenses: res.licenses ?? prev.licenses,
              totalLicenses: res.licenses?.length ?? prev.totalLicenses,
            }
          : prev
      );
      setFeedbackMessage(`License key baru ${res.generatedKey} berhasil dibuat dan didaftarkan.`);
    } finally {
      setActionBusy(null);
    }
  };

  const handleDeleteLicenseKey = async (keyHash: string) => {
    if (!devToken || actionBusy) return;
    setActionBusy('delete_key');
    setErrorMessage(null);
    setFeedbackMessage(null);
    try {
      const res = await deleteDeveloperLicenseKey(devToken, keyHash);
      if (!res.ok) {
        expireSessionIfUnauthorized(res.error);
        setErrorMessage(res.error || 'Gagal menghapus license key.');
        return;
      }
      setConfirmDeleteHash(null);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              edition: res.edition ?? prev.edition,
              activeLicense: res.activeLicense ?? null,
              licenses: res.licenses ?? prev.licenses,
              totalLicenses: res.licenses?.length ?? prev.totalLicenses,
            }
          : prev
      );
      await onStateChanged();
      setFeedbackMessage('License key telah dihapus dari daftar terdaftar.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleCopyGeneratedKey = async () => {
    if (!newlyGeneratedKey || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(newlyGeneratedKey);
      setCopiedNewKey(true);
      window.setTimeout(() => setCopiedNewKey(false), 2500);
    } catch {
      // Abaikan bila clipboard ditolak
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="developer-panel-title"
      className="fixed inset-0 z-[120] overflow-y-auto bg-[#142015]/75 backdrop-blur-sm flex items-start sm:items-center justify-center p-3.5 sm:p-6"
    >
      <div className="w-full max-w-xl my-auto rounded-3xl bg-[#FFFDF8] border border-[#E6E2D6] shadow-2xl overflow-hidden text-[#1B271B]">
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
                Kendali Jarak Jauh Pembuat
              </p>
              <h2
                id="developer-panel-title"
                className="font-serif-brand text-base sm:text-lg font-bold tracking-tight truncate"
              >
                Developer Remote Control
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLockAndClose}
            aria-label="Tutup Developer Remote Control"
            className="min-h-[40px] min-w-[40px] rounded-full bg-white/15 hover:bg-white/25 text-[#FFFDF8] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5 max-h-[82dvh] overflow-y-auto saung-table-scroll">
          {!devToken || !snapshot ? (
            <form onSubmit={handleAuthSubmit} className="space-y-4" noValidate>
              <p className="text-xs sm:text-sm text-[#4A554A] leading-relaxed">
                Masukkan password{' '}
                <code className="font-mono font-semibold text-[#243825]">DEVELOPER_MASTER_KEY</code>{' '}
                untuk memverifikasi akses ke server dan membuka dashboard kendali pembuat.
              </p>

              <div className="space-y-1.5">
                <label
                  htmlFor="developer-master-key-input"
                  className="block text-xs font-semibold text-[#243825]"
                >
                  Password DEVELOPER_MASTER_KEY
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
                    placeholder="Masukkan DEVELOPER_MASTER_KEY"
                    className="w-full min-h-[48px] pl-10 pr-12 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm font-mono tracking-wider text-[#1B271B] placeholder:text-[#6E786D]/70 placeholder:tracking-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] focus:border-[#2B3F29]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? 'Sembunyikan password' : 'Tampilkan password'}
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
                      <span>Verifikasi &amp; Buka</span>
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

              {/* 1. Sakelar (Aktif / Nonaktif) Real-Time Seluruh Perangkat */}
              <div className="rounded-2xl border border-[#E6E2D6] bg-[#FAF7F0] p-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6E786D]">
                      Sakelar Lisensi Aplikasi Real-Time
                    </p>
                    <h3 className="text-base font-bold text-[#1B271B]">
                      {snapshot.remoteAppEnabled ? 'Status: Aktif' : 'Status: Nonaktif (Terkunci)'}
                    </h3>
                    <p className="text-xs text-[#4A554A] leading-relaxed">
                      {snapshot.remoteAppEnabled
                        ? 'Seluruh perangkat pengguna dapat membuka dan menggunakan aplikasi secara normal.'
                        : 'Seluruh perangkat pengguna terkunci dan menampilkan pesan penguncian di bawah.'}
                    </p>
                    {snapshot.remoteControlUpdatedAt && (
                      <p className="text-[11px] font-mono text-[#6E786D] tabular-nums pt-0.5">
                        Diperbarui: {formatTanggalWaktu(snapshot.remoteControlUpdatedAt)}
                      </p>
                    )}
                  </div>

                  {/* Sakelar Toggle Aktif / Nonaktif */}
                  <div className="flex flex-col items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={snapshot.remoteAppEnabled}
                      aria-label={
                        snapshot.remoteAppEnabled
                          ? 'Nonaktifkan lisensi aplikasi'
                          : 'Aktifkan lisensi aplikasi'
                      }
                      disabled={Boolean(actionBusy)}
                      onClick={() => void handleToggleSwitch()}
                      className={`relative inline-flex h-9 w-16 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] ${
                        snapshot.remoteAppEnabled
                          ? 'bg-[#2B3F29] border-[#243825]'
                          : 'bg-[#C87058] border-[#A44831]'
                      }`}
                    >
                      <span
                        className={`inline-flex h-7 w-7 transform items-center justify-center rounded-full bg-[#FFFDF8] shadow-sm transition-transform ${
                          snapshot.remoteAppEnabled ? 'translate-x-8' : 'translate-x-1'
                        }`}
                      >
                        {actionBusy === 'switch' && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#243825]" />
                        )}
                      </span>
                    </button>
                    <span
                      className={`text-[11px] font-bold ${
                        snapshot.remoteAppEnabled ? 'text-[#2B3F29]' : 'text-[#A44831]'
                      }`}
                    >
                      {snapshot.remoteAppEnabled ? 'AKTIF' : 'NONAKTIF'}
                    </span>
                  </div>
                </div>

                {/* 2. Kolom Edit Pesan Penguncian (lock_message) */}
                <form
                  onSubmit={handleSaveLockMessage}
                  className="pt-3 border-t border-[#EAE5D9] space-y-2.5"
                >
                  <label
                    htmlFor="dev-lock-message-input"
                    className="block text-xs font-semibold text-[#243825]"
                  >
                    Pesan Penguncian (<code className="font-mono">lock_message</code>)
                  </label>
                  <textarea
                    id="dev-lock-message-input"
                    rows={2}
                    maxLength={280}
                    disabled={Boolean(actionBusy)}
                    value={lockMessageInput}
                    onChange={(e) => setLockMessageInput(e.target.value)}
                    placeholder="Pesan yang tampil saat aplikasi dinonaktifkan..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9D4C5] bg-[#FFFDF8] text-xs sm:text-sm text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] resize-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={Boolean(actionBusy)}
                      className="min-h-[40px] px-4 rounded-xl border border-[#C6D2BF] bg-[#FFFDF8] hover:bg-[#E5EEE3] disabled:opacity-60 text-xs font-semibold text-[#243825] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      {actionBusy === 'save_message' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>Simpan Pesan Penguncian</span>
                    </button>
                  </div>
                </form>
              </div>

              {/* 3. Daftar License Key Terdaftar + Tombol Buat Key Baru + Tombol Hapus */}
              <div className="rounded-2xl border border-[#E6E2D6] bg-[#FAF7F0] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6E786D]">
                      Manajemen License Key
                    </p>
                    <h3 className="text-base font-bold text-[#1B271B]">
                      Daftar Key Terdaftar ({snapshot.licenses.length})
                    </h3>
                  </div>
                  <span className="text-xs font-semibold text-[#243825]">
                    Edisi: {snapshot.edition === 'pro' ? 'Versi Pro' : 'Versi Trial'}
                  </span>
                </div>

                {/* Buat Key Baru (SK-XXXX-XXXX-XXXX) */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    disabled={Boolean(actionBusy)}
                    value={newKeyHolderInput}
                    onChange={(e) => setNewKeyHolderInput(e.target.value)}
                    placeholder="Nama pemegang lisensi (opsional)"
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-[#D9D4C5] bg-[#FFFDF8] text-xs sm:text-sm text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29]"
                  />
                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleCreateLicenseKey()}
                    className="min-h-[44px] px-4 rounded-xl bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                  >
                    {actionBusy === 'create_key' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span>Buat Key Baru</span>
                  </button>
                </div>

                {newlyGeneratedKey && (
                  <div className="rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3] p-3.5 space-y-2">
                    <p className="text-[11px] font-semibold text-[#243825]">
                      Key Baru Siap Digunakan (salin sebelum menutup panel):
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FFFDF8] border border-[#C6D2BF] px-3 py-2">
                      <code className="font-mono text-sm font-bold tracking-wider text-[#1B271B] select-all">
                        {newlyGeneratedKey}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyGeneratedKey()}
                        className="min-h-[36px] px-3 rounded-lg bg-[#2B3F29] hover:bg-[#243825] text-[#FFFDF8] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        {copiedNewKey ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Tersalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Salin</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Daftar Key Terdaftar */}
                {snapshot.licenses.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#D9D4C5] bg-[#FFFDF8] px-4 py-5 text-center text-xs text-[#6E786D]">
                    Belum ada license key yang tersimpan di daftar. Klik <strong>Buat Key Baru</strong>{' '}
                    untuk membuat key format <code className="font-mono">SK-XXXX-XXXX-XXXX</code>.
                  </div>
                ) : (
                  <ul className="divide-y divide-[#EAE5D9] rounded-2xl border border-[#E6E2D6] bg-[#FFFDF8] overflow-hidden">
                    {snapshot.licenses.map((item) => {
                      const isConfirming = confirmDeleteHash === item.licenseKeyHash;
                      return (
                        <li
                          key={item.licenseKeyHash}
                          className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <ShieldCheck
                                className={`w-4 h-4 shrink-0 ${
                                  item.status === 'active' ? 'text-[#2B3F29]' : 'text-[#A44831]'
                                }`}
                              />
                              <span className="font-mono text-xs sm:text-sm font-bold text-[#1B271B] tabular-nums">
                                {item.licenseKeyMasked}
                              </span>
                              <span className="text-[11px] font-semibold text-[#4A554A]">
                                · {item.status === 'active' ? 'Aktif' : item.status === 'revoked' ? 'Dicabut' : 'Kedaluwarsa'}
                              </span>
                            </div>
                            <p className="text-xs text-[#4A554A] truncate">
                              {item.holderName}
                              {item.deviceLabel ? ` · ${item.deviceLabel}` : ''}
                            </p>
                            <p className="text-[11px] font-mono text-[#6E786D] tabular-nums">
                              {formatTanggalWaktu(item.activatedAt || item.createdAt)}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {isConfirming ? (
                              <>
                                <button
                                  type="button"
                                  disabled={Boolean(actionBusy)}
                                  onClick={() => setConfirmDeleteHash(null)}
                                  className="min-h-[36px] px-3 rounded-xl border border-[#E6E2D6] bg-[#F6F3EA] text-xs font-semibold text-[#4A554A] cursor-pointer"
                                >
                                  Batal
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(actionBusy)}
                                  onClick={() => void handleDeleteLicenseKey(item.licenseKeyHash)}
                                  className="min-h-[36px] px-3 rounded-xl bg-[#C87058] hover:bg-[#B25C45] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {actionBusy === 'delete_key' && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  )}
                                  <span>Hapus</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={Boolean(actionBusy)}
                                onClick={() => setConfirmDeleteHash(item.licenseKeyHash)}
                                aria-label={`Hapus license key ${item.licenseKeyMasked}`}
                                className="min-h-[40px] px-3 rounded-xl border border-[#E2A898] bg-[#C87058]/10 hover:bg-[#C87058]/20 text-xs font-semibold text-[#7A311E] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Hapus</span>
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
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
