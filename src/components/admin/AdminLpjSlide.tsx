import { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Printer,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  SUSUNAN_PENGURUS,
  TAHUN_AKTIF,
  TRIWULAN_LIST,
  type PengurusLingkunganRecord,
  type StatusEcardBulanan,
  type TransaksiIPL,
  type TransaksiKas,
  type Warga,
} from '../../types';
import { useAppBrand } from '../../lib/brandContext';
import { useSimulation } from '../../lib/simulationContext';
import { buildQuarterlyLpjReport } from '../../lib/financeUtils';
import { formatRupiah, formatTanggal } from '../../lib/format';
import {
  downloadLpjTriwulanPdf,
  isNativeCapacitorPlatform,
} from '../../lib/pdfGenerator';
import { BrandLogo, SaungKebunWatermark } from '../BrandLogo';
import { OfficialStamp } from '../OfficialStamp';
import { LoadingSpinner } from '../LoadingSpinner';
import { SimulationDateSwitcher } from '../SimulationDateSwitcher';

interface AdminLpjSlideProps {
  isSimulation?: boolean;
  wargaList: Warga[];
  pengurusList?: PengurusLingkunganRecord[];
  statusList: StatusEcardBulanan[];
  transaksiList: TransaksiIPL[];
  transaksiKasList: TransaksiKas[];
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

function getCompactKopAlamat(kopResmi?: string): string {
  const raw = (kopResmi || '').trim();
  if (!raw) {
    return 'Desa Bengle, Kec. Majalaya, Kab. Karawang · Sekretariat Blok B3/7';
  }
  const stripped = raw
    .replace(/^pengurus\s+lingkungan\s+perumahan\s+saung\s+kebun\s*[—–\-:|·]*\s*/i, '')
    .trim();
  return stripped || raw;
}

export function AdminLpjSlide({
  isSimulation = false,
  wargaList,
  pengurusList,
  statusList,
  transaksiList,
  transaksiKasList,
  onToast,
}: AdminLpjSlideProps) {
  const { brand } = useAppBrand();
  const { simNow } = useSimulation();
  const effectiveNow = isSimulation ? simNow : undefined;
  const currentQuarter = (Math.floor((effectiveNow || new Date()).getMonth() / 3) + 1) as 1 | 2 | 3 | 4;
  const [triwulanId, setTriwulanId] = useState<1 | 2 | 3 | 4>(currentQuarter);
  const [tahun, setTahun] = useState<number>(TAHUN_AKTIF);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [printingPdf, setPrintingPdf] = useState(false);
  const reportRef = useRef<HTMLElement | null>(null);

  const lpj = useMemo(
    () =>
      buildQuarterlyLpjReport(
        tahun,
        triwulanId,
        wargaList,
        statusList,
        transaksiList,
        transaksiKasList,
        brand,
        effectiveNow
      ),
    [tahun, triwulanId, wargaList, statusList, transaksiList, transaksiKasList, brand, effectiveNow]
  );

  const kopAlamat = getCompactKopAlamat(brand.kop_resmi);

  const pembinaInfo = useMemo(() => {
    const list = pengurusList || [];
    const activePembina = list.find(
      (p) => p.aktif !== false && String(p.jabatan || '').toLowerCase().includes('pembina')
    );
    const anyPembina =
      activePembina ||
      list.find((p) => String(p.jabatan || '').toLowerCase().includes('pembina'));
    const defaultPembina = SUSUNAN_PENGURUS.find((p) => p.jabatan === 'Pembina');

    const nama = (anyPembina?.nama || defaultPembina?.nama || 'Bp. Iwan').trim() || 'Bp. Iwan';
    const rawBlok = (anyPembina?.blok_rumah || defaultPembina?.blokRumah || 'B8/5').trim();
    const formattedBlok = rawBlok
      ? /^blok\b/i.test(rawBlok)
        ? rawBlok
        : `Blok ${rawBlok}`
      : 'Blok B8/5';

    return {
      nama,
      subjudul: `${formattedBlok} · Perumahan Saung Kebun`,
    };
  }, [pengurusList]);

  const handleDownloadPdf = async () => {
    if (downloadingPdf || printingPdf) return;
    setDownloadingPdf(true);
    try {
      const result = await downloadLpjTriwulanPdf(lpj, brand, {
        mode: 'download',
        captureElement: reportRef.current,
        pembinaNama: pembinaInfo.nama,
        pembinaSubjudul: pembinaInfo.subjudul,
      });
      if (result.method === 'native_share') {
        if (!result.cancelled) {
          onToast(
            'success',
            `LPJ ${lpj.labelTriwulan} ${lpj.tahun} (PDF A4) siap disimpan, dibuka di PDF Viewer, atau dikirim melalui menu Android.`
          );
        }
      } else {
        onToast(
          'success',
          `LPJ ${lpj.labelTriwulan} ${lpj.tahun} format PDF A4 berhasil diunduh.`
        );
      }
    } catch {
      onToast(
        'error',
        'Gagal membuat atau membagikan file PDF LPJ. Pastikan izin penyimpanan aktif lalu coba lagi.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintA4 = async () => {
    if (!isNativeCapacitorPlatform()) {
      window.print();
      return;
    }
    if (downloadingPdf || printingPdf) return;
    setPrintingPdf(true);
    try {
      const result = await downloadLpjTriwulanPdf(lpj, brand, {
        mode: 'print',
        captureElement: reportRef.current,
        pembinaNama: pembinaInfo.nama,
        pembinaSubjudul: pembinaInfo.subjudul,
      });
      if (!result.cancelled) {
        onToast(
          'info',
          `Pilih "Cetak / Print" atau aplikasi PDF dari menu Android untuk mencetak LPJ ${lpj.labelTriwulan} ${lpj.tahun}.`
        );
      }
    } catch {
      onToast(
        'error',
        'Gagal menyiapkan dokumen LPJ A4 untuk cetak di Android. Silakan coba lagi.'
      );
    } finally {
      setPrintingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      {isSimulation && <SimulationDateSwitcher />}
      {/* Toolbar Kontrol Filter Triwulan & Tombol Ekspor PDF/Cetak A4 */}
      <section className="bg-[#FFFDF8] border border-[#E6E2D6] rounded-3xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 shadow-[0_8px_24px_-12px_rgba(27,39,27,0.08)] no-print">
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#4A554A]">
            Pilih Periode Laporan Pertanggungjawaban (Per 3 Bulan)
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-[#F6F3EA] border border-[#E6E2D6] rounded-2xl flex-1 sm:flex-none">
              {TRIWULAN_LIST.map((tw) => {
                const active = triwulanId === tw.id;
                return (
                  <button
                    key={tw.id}
                    type="button"
                    onClick={() => setTriwulanId(tw.id as 1 | 2 | 3 | 4)}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#2B3F29] text-[#FFFDF8] shadow-sm'
                        : 'text-[#4A554A] hover:text-[#243825]'
                    }`}
                  >
                    {tw.label}
                  </button>
                );
              })}
            </div>

            <select
              aria-label="Pilih Tahun LPJ"
              value={tahun}
              onChange={(e) => setTahun(Number(e.target.value))}
              className="min-h-[42px] rounded-2xl border border-[#E6E2D6] bg-[#FFFDF8] px-3.5 text-sm font-mono font-bold text-[#1B271B] focus:border-[#2B3F29] focus:outline-none"
            >
              {[TAHUN_AKTIF - 1, TAHUN_AKTIF, TAHUN_AKTIF + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={printingPdf || downloadingPdf}
            onClick={() => void handlePrintA4()}
            className="min-h-[44px] px-4 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] disabled:opacity-60 text-xs sm:text-sm font-semibold text-[#1B271B] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-all duration-200 active:scale-[0.97]"
          >
            {printingPdf ? (
              <LoadingSpinner size="xs" tone="current" />
            ) : (
              <Printer className="w-4 h-4 shrink-0" />
            )}
            <span>{printingPdf ? 'Menyiapkan...' : 'Cetak A4'}</span>
          </button>
          <button
            type="button"
            disabled={downloadingPdf || printingPdf}
            onClick={() => void handleDownloadPdf()}
            className="min-h-[44px] px-4 sm:px-5 rounded-full bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-all duration-200 active:scale-[0.97] shadow-sm"
          >
            {downloadingPdf ? (
              <LoadingSpinner size="xs" tone="white" />
            ) : (
              <Download className="w-4 h-4 shrink-0" />
            )}
            <span>{downloadingPdf ? 'Menyiapkan...' : 'Unduh LPJ PDF A4'}</span>
          </button>
        </div>
      </section>

      {/* Dokumen Resmi LPJ Triwulanan (Presisi A4 Anti-Potong & Rapi di Mobile/Tablet) */}
      <article
        ref={reportRef}
        id="printable-report"
        className="relative overflow-hidden print:overflow-visible bg-white border border-[#E6E2D6] rounded-3xl print:rounded-none print:border-none print:shadow-none p-4 sm:p-7 print:p-0 space-y-5 print:space-y-3.5"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0 overflow-hidden"
        >
          <SaungKebunWatermark
            tone="moss"
            className="relative right-auto bottom-auto w-64 h-88 sm:w-80 sm:h-[26rem] opacity-[0.065] print:opacity-[0.08]"
          />
        </div>

        {/* Kop Resmi Pengurus — Proporsional Tanpa Memanjang ke Bawah */}
        <header className="relative z-10 flex items-center gap-3 sm:gap-4 border-b-2 border-[#243825] pb-3.5 print:pb-2.5">
          <BrandLogo size="md" variant="light" enableDeveloperTap={false} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-[#2B3F29] leading-tight">
              Pengurus Lingkungan Perumahan Saung Kebun
            </p>
            <h2 className="text-sm sm:text-lg print:text-base font-extrabold text-[#1B271B] tracking-tight leading-snug mt-0.5">
              LAPORAN PERTANGGUNGJAWABAN (LPJ) {lpj.labelTriwulan.toUpperCase()} {lpj.tahun}
            </h2>
            <p className="text-[11px] sm:text-xs text-[#4A554A] mt-0.5 leading-snug">
              Periode <strong>{lpj.rentangBulan} {lpj.tahun}</strong> · {kopAlamat}
            </p>
          </div>
        </header>

        {/* 1. Ikhtisar Arus Kas 3 Bulan — Otomatis 5 Kolom Sejajar Saat Cetak A4 */}
        <section className="relative z-10 space-y-2.5 print:space-y-1.5 avoid-break">
          <h3 className="text-xs sm:text-sm print:text-xs font-bold text-[#1B271B] flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-[#2B3F29] shrink-0 print:w-3.5 print:h-3.5" />
            <span>1. Ikhtisar Arus Kas ({lpj.rentangBulan} {lpj.tahun})</span>
          </h3>

          <div className="grid grid-cols-2 lg:grid-cols-5 print:grid-cols-5 gap-2.5 print:gap-2">
            <div className="rounded-xl border border-[#E6E2D6] bg-[#F6F3EA]/70 p-3 print:p-2">
              <p className="text-[10px] sm:text-[11px] print:text-[9px] font-semibold text-[#6E786D]">
                Saldo Awal
              </p>
              <p className="text-sm sm:text-base print:text-xs font-bold font-mono text-[#1B271B] tabular-nums mt-1">
                {formatRupiah(lpj.saldoAwal)}
              </p>
            </div>
            <div className="rounded-xl border border-[#C6D2BF] bg-[#E5EEE3]/50 p-3 print:p-2">
              <p className="text-[10px] sm:text-[11px] print:text-[9px] font-semibold text-[#243825] flex items-center gap-1">
                <TrendingUp className="w-3 h-3 shrink-0" />
                <span>Pemasukan IPL</span>
              </p>
              <p className="text-sm sm:text-base print:text-xs font-bold font-mono text-[#2B3F29] tabular-nums mt-1">
                {formatRupiah(lpj.totalIpl)}
              </p>
            </div>
            <div className="rounded-xl border border-[#C6D2BF] bg-[#E5EEE3]/30 p-3 print:p-2">
              <p className="text-[10px] sm:text-[11px] print:text-[9px] font-semibold text-[#384E35]">
                Pemasukan Lain
              </p>
              <p className="text-sm sm:text-base print:text-xs font-bold font-mono text-[#243825] tabular-nums mt-1">
                {formatRupiah(lpj.totalPemasukanLain)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2A898] bg-[#C87058]/10 p-3 print:p-2">
              <p className="text-[10px] sm:text-[11px] print:text-[9px] font-semibold text-[#7A311E] flex items-center gap-1">
                <TrendingDown className="w-3 h-3 shrink-0" />
                <span>Pengeluaran</span>
              </p>
              <p className="text-sm sm:text-base print:text-xs font-bold font-mono text-[#9A422B] tabular-nums mt-1">
                {formatRupiah(lpj.totalPengeluaran)}
              </p>
            </div>
            <div className="col-span-2 lg:col-span-1 print:col-span-1 rounded-xl bg-[#243825] text-[#FFFDF8] p-3 print:p-2">
              <p className="text-[10px] sm:text-[11px] print:text-[9px] font-semibold text-[#E5EEE3]/85 flex items-center gap-1">
                <Wallet className="w-3 h-3 text-[#E5EEE3] shrink-0" />
                <span>Saldo Akhir</span>
              </p>
              <p className="text-sm sm:text-base print:text-xs font-extrabold font-mono text-[#E5EEE3] tabular-nums mt-1">
                {formatRupiah(lpj.saldoAkhir)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-2.5 print:gap-2">
            <div className="rounded-xl border border-[#E6E2D6] bg-[#FAF7EF] px-3 py-2.5 print:p-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E786D]">
                Pemisahan Alokasi Dana Masuk
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs print:text-[10px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
                  <span className="w-2 h-2 rounded-full bg-emerald-600" />
                  Kas IPL Reguler: <strong className="font-mono tabular-nums">{formatRupiah(lpj.totalIplReguler)}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-purple-800">
                  <span className="w-2 h-2 rounded-full bg-purple-600" />
                  Dana Darurat: <strong className="font-mono tabular-nums">{formatRupiah(lpj.totalDanaDarurat)}</strong>
                  {lpj.jumlahTransaksiDarurat > 0 && (
                    <span className="text-[10px] text-purple-700">({lpj.jumlahTransaksiDarurat} trx)</span>
                  )}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[#E6E2D6] bg-[#FAF7EF] px-3 py-2.5 print:p-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E786D]">
                Posisi Pemegang Saldo Akhir
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs print:text-[10px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#243825]">
                  <span className="w-2 h-2 rounded-full bg-[#243825]" />
                  Kas di Bendahara: <strong className="font-mono tabular-nums">{formatRupiah(lpj.saldoAkhirBendahara)}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#6E4D12]">
                  <span className="w-2 h-2 rounded-full bg-[#C78C26]" />
                  Titipan Pengurus: <strong className="font-mono tabular-nums">{formatRupiah(lpj.saldoAkhirPengurusTitipan)}</strong>
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Tingkat Kepatuhan Pembayaran Warga */}
        <section className="relative z-10 space-y-2 print:space-y-1.5 avoid-break">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs sm:text-sm print:text-xs font-bold text-[#1B271B] flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#2B3F29] shrink-0 print:w-3.5 print:h-3.5" />
              <span>2. Tingkat Kepatuhan Pembayaran IPL Warga</span>
            </h3>
            <span className="text-[11px] sm:text-xs print:text-[10px] font-mono font-bold text-[#2B3F29]">
              Rata-rata: {lpj.rataRataKepatuhan}% ({lpj.totalUnitAktif} Unit Aktif)
            </span>
          </div>

          <div className="overflow-x-auto border border-[#E6E2D6] rounded-xl">
            <table className="w-full text-xs print:text-[10px]">
              <thead className="bg-[#F6F3EA] border-b border-[#E6E2D6] text-[#4A554A]">
                <tr>
                  <th className="text-left px-3 sm:px-4 py-2 print:py-1.5 font-semibold">Periode Bulan</th>
                  <th className="text-center px-2.5 py-2 print:py-1.5 font-semibold">Aktif</th>
                  <th className="text-center px-2.5 py-2 print:py-1.5 font-semibold">Lunas</th>
                  <th className="text-right px-3 sm:px-4 py-2 print:py-1.5 font-semibold">Kepatuhan</th>
                  <th className="text-right px-3 sm:px-4 py-2 print:py-1.5 font-semibold">IPL Terkumpul</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E2D6]/60">
                {lpj.kepatuhanPerBulan.map((row) => (
                  <tr key={row.bulan}>
                    <td className="px-3 sm:px-4 py-2 print:py-1.5 font-semibold text-[#1B271B] whitespace-nowrap">
                      {row.namaBulan} {lpj.tahun}
                      {row.isPraRilis && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#F6F3EA] text-[10px] font-medium text-[#6E786D] border border-[#E6E2D6]">
                          Pra-Rilis
                        </span>
                      )}
                      {row.isBulanBerjalan && !row.isPraRilis && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-[10px] font-semibold text-amber-800 border border-amber-300">
                          Potensi Tagihan Berjalan
                        </span>
                      )}
                      {row.isBelumPeriode && !row.isPraRilis && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-50 text-[10px] font-medium text-slate-500 border border-slate-200">
                          Belum Periode
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 print:py-1.5 text-center font-mono tabular-nums text-[#4A554A]">
                      {row.unitAktif}
                    </td>
                    <td className="px-2.5 py-2 print:py-1.5 text-center font-mono font-bold tabular-nums text-[#2B3F29]">
                      <div>{row.unitLunas}</div>
                      {(row.unitDarurat || 0) > 0 && (
                        <div className="text-[10px] font-semibold text-purple-700">
                          +{row.unitDarurat} Darurat
                        </div>
                      )}
                    </td>
                    <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono font-bold tabular-nums text-[#1B271B]">
                      {row.isPraRilis || row.isBelumPeriode ? '—' : `${row.persentase}%`}
                    </td>
                    <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono tabular-nums text-[#4A554A] whitespace-nowrap">
                      {formatRupiah(row.nominalTerkumpul)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[#E5EEE3]/60 border-t border-[#E6E2D6] font-bold">
                <tr>
                  <td className="px-3 sm:px-4 py-2 print:py-1.5 text-[#1B271B]">
                    Rata-rata / Total Triwulan
                  </td>
                  <td className="px-2.5 py-2 print:py-1.5 text-center font-mono tabular-nums">
                    {lpj.totalUnitAktif}
                  </td>
                  <td className="px-2.5 py-2 print:py-1.5 text-center font-mono">—</td>
                  <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono text-[#243825] tabular-nums">
                    {lpj.rataRataKepatuhan}%
                  </td>
                  <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono text-[#243825] tabular-nums whitespace-nowrap">
                    {formatRupiah(lpj.totalIpl)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {/* 3. Rekapitulasi Pengeluaran per Pos Anggaran */}
        <section className="relative z-10 space-y-2 print:space-y-1.5 avoid-break">
          <h3 className="text-xs sm:text-sm print:text-xs font-bold text-[#1B271B]">
            3. Rekapitulasi Realisasi Pengeluaran per Pos Anggaran
          </h3>

          <div className="overflow-x-auto border border-[#E6E2D6] rounded-xl">
            <table className="w-full text-xs print:text-[10px]">
              <thead className="bg-[#F6F3EA] border-b border-[#E6E2D6] text-[#4A554A]">
                <tr>
                  <th className="text-left px-3 sm:px-4 py-2 print:py-1.5 font-semibold">
                    Pos Anggaran / Kategori
                  </th>
                  <th className="text-center px-2.5 py-2 print:py-1.5 font-semibold">Trx</th>
                  <th className="text-right px-3 sm:px-4 py-2 print:py-1.5 font-semibold">Porsi</th>
                  <th className="text-right px-3 sm:px-4 py-2 print:py-1.5 font-semibold">
                    Total Realisasi
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E2D6]/60">
                {lpj.pengeluaranPerKategori.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-4 print:py-3 text-center text-[#6E786D]">
                      Belum ada pencatatan pengeluaran anggaran pada {lpj.labelTriwulan} {lpj.tahun}.
                    </td>
                  </tr>
                ) : (
                  lpj.pengeluaranPerKategori.map((item) => (
                    <tr key={item.kategori}>
                      <td className="px-3 sm:px-4 py-2 print:py-1.5 font-medium text-[#1B271B]">
                        {item.kategori}
                      </td>
                      <td className="px-2.5 py-2 print:py-1.5 text-center font-mono tabular-nums text-[#4A554A]">
                        {item.jumlahTransaksi}
                      </td>
                      <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono tabular-nums text-[#4A554A]">
                        {item.persentase}%
                      </td>
                      <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono font-bold tabular-nums text-[#9A422B] whitespace-nowrap">
                        {formatRupiah(item.totalNominal)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {lpj.pengeluaranPerKategori.length > 0 && (
                <tfoot className="bg-[#C87058]/10 border-t border-[#E6E2D6] font-bold">
                  <tr>
                    <td className="px-3 sm:px-4 py-2 print:py-1.5 text-[#1B271B]">
                      Total Pengeluaran Triwulan
                    </td>
                    <td className="px-2.5 py-2 print:py-1.5 text-center font-mono tabular-nums">
                      {lpj.pengeluaranPerKategori.reduce((s, k) => s + k.jumlahTransaksi, 0)}
                    </td>
                    <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono">100%</td>
                    <td className="px-3 sm:px-4 py-2 print:py-1.5 text-right font-mono text-[#9A422B] tabular-nums whitespace-nowrap">
                      {formatRupiah(lpj.totalPengeluaran)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        {/* 4. Daftar Unit Menunggak Triwulan */}
        <section className="relative z-10 space-y-2 print:space-y-1.5 avoid-break">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs sm:text-sm print:text-xs font-bold text-[#7A311E]">
              4. Daftar Unit Menunggak Triwulan (Melewati Jatuh Tempo Tgl 7)
            </h3>
            <span className="text-[11px] sm:text-xs print:text-[10px] font-mono font-bold text-[#A44831] tabular-nums">
              {lpj.daftarUnitMenunggak.length} unit
            </span>
          </div>

          {lpj.daftarUnitMenunggak.length === 0 ? (
            <div className="rounded-xl border border-[#C6D2BF] bg-[#E5EEE3]/40 px-4 py-3 text-xs text-[#243825] font-medium">
              Tidak ada unit wajib iuran yang berstatus menunggak pada {lpj.labelTriwulan} {lpj.tahun}.
            </div>
          ) : (
            <div className="overflow-x-auto border border-[#E2A898] rounded-xl">
              <table className="w-full text-xs print:text-[9.5px]">
                <thead className="bg-[#C87058]/15 border-b border-[#E2A898] text-[#7A311E]">
                  <tr>
                    <th className="text-left px-3 py-2 print:py-1.5 font-semibold whitespace-nowrap">Blok</th>
                    <th className="text-left px-3 py-2 print:py-1.5 font-semibold">Nama Warga</th>
                    <th className="text-left px-3 py-2 print:py-1.5 font-semibold">Bulan Menunggak</th>
                    <th className="text-right px-3 py-2 print:py-1.5 font-semibold whitespace-nowrap">Estimasi Tagihan</th>
                    <th className="text-left px-3 py-2 print:py-1.5 font-semibold">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6E2D6]/60">
                  {lpj.daftarUnitMenunggak.map((u) => (
                    <tr key={u.blokRumah}>
                      <td className="px-3 py-2 print:py-1.5 font-mono font-bold text-[#1B271B] whitespace-nowrap">
                        {u.blokRumah}
                      </td>
                      <td className="px-3 py-2 print:py-1.5 font-medium text-[#1B271B]">
                        {u.namaWarga}
                      </td>
                      <td className="px-3 py-2 print:py-1.5 text-[#7A311E] font-medium">
                        {u.labelBulan} ({u.bulanTunggak.length} bln)
                      </td>
                      <td className="px-3 py-2 print:py-1.5 text-right font-mono font-bold tabular-nums text-[#A44831] whitespace-nowrap">
                        {formatRupiah(u.estimasiTunggakan)}
                      </td>
                      <td className="px-3 py-2 print:py-1.5 text-[#6E786D]">
                        {u.statusKeterangan || 'Melewati jatuh tempo tgl 7'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 5. Lembar Pengesahan Resmi + Stempel Digital Pengurus (Rapi, Tidak Menutupi Nama) */}
        <section className="relative z-10 pt-3 print:pt-2.5 border-t border-[#E6E2D6] avoid-break space-y-4 print:space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs print:text-[10px] text-[#4A554A]">
            <span className="font-bold text-[#1B271B]">5. Lembar Pengesahan Pengurus</span>
            <span>Karawang, {formatTanggal(new Date().toISOString())}</span>
          </div>

          <div className="relative grid grid-cols-2 gap-4 sm:gap-6 text-center items-end">
            <div className="signature-center-stamp pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[8deg] z-10 opacity-35 mix-blend-multiply">
              <OfficialStamp
                size="md"
                unstyledTransform
                className="w-20 h-20 sm:w-24 sm:h-24 print:w-24 print:h-24"
              />
            </div>

            <div>
              <p className="text-xs print:text-[10px] font-semibold text-[#4A554A]">
                Ketua Lingkungan
              </p>
              <div className="h-16 sm:h-20 print:h-14" />
              <div className="border-b border-[#C6D2BF] w-32 sm:w-40 mx-auto" />
              <p className="text-xs sm:text-sm print:text-xs font-bold text-[#1B271B] mt-1.5">
                Erlangga
              </p>
              <p className="text-[10px] sm:text-[11px] print:text-[9px] text-[#6E786D]">
                Blok B3/7 · Perumahan Saung Kebun
              </p>
            </div>

            <div>
              <p className="text-xs print:text-[10px] font-semibold text-[#4A554A]">
                Bendahara Lingkungan
              </p>
              <div className="h-16 sm:h-20 print:h-14" />
              <div className="border-b border-[#C6D2BF] w-32 sm:w-40 mx-auto" />
              <p className="text-xs sm:text-sm print:text-xs font-bold text-[#1B271B] mt-1.5">
                Andriansyah
              </p>
              <p className="text-[10px] sm:text-[11px] print:text-[9px] text-[#6E786D]">
                Blok B7/16 · Perumahan Saung Kebun
              </p>
            </div>
          </div>

          <div className="pt-2 sm:pt-3 print:pt-2 text-center">
            <p className="text-[11px] print:text-[10px] text-[#6E786D]">Mengetahui,</p>
            <p className="text-xs print:text-[10px] font-semibold text-[#4A554A] mt-0.5">
              Pembina Lingkungan
            </p>
            <div className="h-16 sm:h-20 print:h-14" />
            <div className="border-b border-[#C6D2BF] w-32 sm:w-40 mx-auto" />
            <p className="text-xs sm:text-sm print:text-xs font-bold text-[#1B271B] mt-1.5">
              {pembinaInfo.nama}
            </p>
            <p className="text-[10px] sm:text-[11px] print:text-[9px] text-[#6E786D]">
              {pembinaInfo.subjudul}
            </p>
          </div>
        </section>
      </article>
    </div>
  );
}
