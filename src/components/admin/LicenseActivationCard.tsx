import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { isBendaharaOnly, type SessionUser } from '../../types';
import { formatTanggalWaktu } from '../../lib/format';
import { useAppLicense } from '../LicenseKeyGuard';

interface LicenseActivationCardProps {
  session: SessionUser;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function LicenseActivationCard({ session, onToast }: LicenseActivationCardProps) {
  const {
    edition,
    isPro,
    checking,
    activeLicense,
    bootstrapAvailable,
    activateKey,
    registerInitialKey,
    resetToTrial,
    refreshLicense,
  } = useAppLicense();

  const isBendahara = isBendaharaOnly(session);

  const [licenseInput, setLicenseInput] = useState('');
  const [holderInput, setHolderInput] = useState('Perumahan Saung Kebun');
  const [showKey, setShowKey] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [bootstrapMode, setBootstrapMode] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmitActivation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    const trimmed = licenseInput.trim();
    if (!trimmed) {
      setErrorMessage('Masukkan key aktivasi terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = bootstrapMode
        ? await registerInitialKey(trimmed, holderInput)
        : await activateKey(trimmed);

      if (!res.ok || !res.license) {
        const errText = res.error || 'Key aktivasi tidak valid atau belum terdaftar.';
        setErrorMessage(errText);
        onToast('error', errText);
        return;
      }

      setLicenseInput('');
      setBootstrapMode(false);
      onToast('success', 'Aktivasi berhasil! Aplikasi telah beralih dari Versi Trial ke Versi Pro.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecheck = async () => {
    setRechecking(true);
    setErrorMessage(null);
    try {
      await refreshLicense();
      onToast('info', 'Status lisensi telah disinkronkan dengan penyimpanan lokal dan database.');
    } finally {
      setRechecking(false);
    }
  };

  const handleResetToTrial = async () => {
    if (!isBendahara || resetting) return;
    setResetting(true);
    setErrorMessage(null);
    try {
      const res = await resetToTrial('admin');
      setConfirmReset(false);
      if (!res.ok && res.error) {
        onToast('info', `Lisensi perangkat dihapus (${res.error}).`);
      } else {
        onToast('info', 'Lisensi dinonaktifkan. Aplikasi kembali ke Versi Trial.');
      }
    } finally {
      setResetting(false);
    }
  };

  return (
    <section
      aria-label="Aktivasi Lisensi & Edisi Aplikasi"
      className="max-w-3xl mx-auto rounded-3xl border border-[#E6E2D6] bg-[#FFFDF8] p-5 sm:p-6 shadow-xs space-y-5"
    >
      {/* Header Status Edisi */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
              isPro
                ? 'bg-[#E5EEE3] border-[#C6D2BF] text-[#243825]'
                : 'bg-[#F4E4C4]/65 border-[#E2C285] text-[#5C4114]'
            }`}
          >
            {isPro ? <ShieldCheck className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
          </div>

          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium text-[#6E786D]">
              Status Lisensi · {edition === 'pro' ? 'Versi Pro Aktif' : 'Versi Trial'}
            </p>
            <h3 className="font-serif-brand text-lg sm:text-xl font-bold text-[#1B271B] tracking-tight">
              {isPro ? 'Versi Pro Aktif' : 'Aplikasi Berjalan di Versi Trial'}
            </h3>
            <p className="text-xs sm:text-sm text-[#4A554A] leading-relaxed">
              {isPro
                ? 'Key aktivasi telah terverifikasi dan tersimpan pada penyimpanan lokal serta database. Seluruh fitur Versi Pro aktif sepenuhnya.'
                : 'Masukkan Key Aktivasi atau Developer Master Key di bawah ini agar aplikasi langsung beralih dari Versi Trial ke Versi Pro dan tersimpan di perangkat maupun database.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={checking || rechecking || submitting}
          onClick={() => void handleRecheck()}
          className="min-h-[40px] px-3.5 rounded-xl border border-[#E6E2D6] bg-[#F6F3EA] hover:bg-[#E5EEE3] text-xs font-semibold text-[#243825] inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking || rechecking ? 'animate-spin' : ''}`} />
          <span>{checking || rechecking ? 'Memeriksa...' : 'Cek Status'}</span>
        </button>
      </div>

      <hr className="border-[#EAE5D9]" />

      {isPro && activeLicense ? (
        <div className="space-y-5">
          <div className="flex items-start gap-2.5 rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/55 px-4 py-3 text-xs text-[#243825] leading-relaxed">
            <CheckCircle2 className="w-4 h-4 text-[#2B3F29] shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Lisensi <strong>Versi Pro</strong> aktif. Status ini diperiksa otomatis dari{' '}
              <code>localStorage</code> dan database setiap kali aplikasi dibuka.
            </span>
          </div>

          <dl className="divide-y divide-[#EAE5D9] text-sm">
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-[#6E786D]">Edisi Aktif</dt>
              <dd className="font-bold text-[#243825]">Versi Pro</dd>
            </div>
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-[#6E786D]">Key Aktivasi Terdaftar</dt>
              <dd className="font-mono font-semibold text-[#1B271B] tabular-nums">
                {activeLicense.licenseKeyMasked}
              </dd>
            </div>
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-[#6E786D]">Pemegang Lisensi</dt>
              <dd className="font-semibold text-[#1B271B]">{activeLicense.holderName}</dd>
            </div>
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-[#6E786D]">Sumber Penyimpanan</dt>
              <dd className="font-medium text-[#4A554A]">
                {activeLicense.source === 'database'
                  ? 'Database & localStorage'
                  : 'localStorage perangkat'}
              </dd>
            </div>
            <div className="py-3 flex flex-wrap items-center justify-between gap-2">
              <dt className="text-[#6E786D]">Waktu Aktivasi</dt>
              <dd className="font-mono text-xs text-[#4A554A] tabular-nums">
                {formatTanggalWaktu(activeLicense.activatedAt)}
              </dd>
            </div>
          </dl>

          {isBendahara && (
            <div className="pt-3 border-t border-[#EAE5D9] flex flex-wrap items-center justify-between gap-3">
              {confirmReset ? (
                <div className="w-full rounded-2xl border border-[#E2A898] bg-[#C87058]/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-[#7A311E] leading-relaxed">
                    Nonaktifkan lisensi aktif dan kembalikan aplikasi ke <strong>Versi Trial</strong>?
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => setConfirmReset(false)}
                      className="min-h-[38px] px-3.5 rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] text-xs font-semibold text-[#4A554A] cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => void handleResetToTrial()}
                      className="min-h-[38px] px-4 rounded-xl bg-[#C87058] hover:bg-[#B25C45] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {resetting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Ya, Kembali ke Trial</span>
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="min-h-[40px] px-4 rounded-xl border border-[#E2A898] bg-[#C87058]/10 hover:bg-[#C87058]/18 text-xs font-semibold text-[#7A311E] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Nonaktifkan / Kembali ke Versi Trial</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmitActivation} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="settings-license-key-input"
              className="block text-xs font-semibold text-[#243825]"
            >
              {bootstrapMode
                ? 'Buat & Daftarkan Key Aktivasi Pertama'
                : 'Key Aktivasi / Developer Master Key'}
            </label>
            <div className="relative flex items-center">
              <KeyRound
                className="pointer-events-none absolute left-3.5 w-4 h-4 text-[#6E786D]"
                aria-hidden="true"
              />
              <input
                id="settings-license-key-input"
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                disabled={submitting}
                value={licenseInput}
                onChange={(e) => {
                  setLicenseInput(e.target.value.toUpperCase());
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="Masukkan Key Aktivasi atau Developer Master Key"
                className="w-full min-h-[48px] pl-10 pr-12 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm font-mono tracking-wider text-[#1B271B] placeholder:text-[#6E786D]/70 placeholder:tracking-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] focus:border-[#2B3F29] transition"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Sembunyikan key aktivasi' : 'Tampilkan key aktivasi'}
                className="absolute right-1 min-h-[44px] min-w-[44px] rounded-xl text-[#4A554A] hover:text-[#1B271B] hover:bg-[#F1ECE0] flex items-center justify-center transition-colors cursor-pointer"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {bootstrapMode && (
            <div className="space-y-1.5">
              <label
                htmlFor="settings-license-holder-input"
                className="block text-xs font-semibold text-[#243825]"
              >
                Nama Pemegang Lisensi / Lingkungan
              </label>
              <input
                id="settings-license-holder-input"
                type="text"
                disabled={submitting}
                value={holderInput}
                onChange={(e) => setHolderInput(e.target.value)}
                placeholder="Perumahan Saung Kebun"
                className="w-full min-h-[44px] px-3.5 rounded-2xl border border-[#D9D4C5] bg-[#FFFDF8] text-sm text-[#1B271B] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2B3F29] focus:border-[#2B3F29]"
              />
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[#E2A898] bg-[#C87058]/12 px-3.5 py-3 text-xs text-[#7A311E] leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 text-[#A44831] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[48px] px-6 rounded-2xl bg-[#2B3F29] hover:bg-[#243825] active:scale-[0.99] disabled:opacity-60 text-[#FFFDF8] text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{bootstrapMode ? 'Mendaftarkan...' : 'Mengaktifkan...'}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {bootstrapMode ? 'Simpan & Beralih ke Versi Pro' : 'Aktifkan Versi Pro'}
                  </span>
                </>
              )}
            </button>

            {bootstrapAvailable && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setBootstrapMode((prev) => !prev);
                  setErrorMessage(null);
                }}
                className="min-h-[44px] px-3 text-xs font-semibold text-[#2B3F29] hover:text-[#1B271B] underline underline-offset-4 cursor-pointer"
              >
                {bootstrapMode
                  ? 'Sudah punya key? Verifikasi key'
                  : 'Belum ada key di server? Daftarkan Key Pertama'}
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
