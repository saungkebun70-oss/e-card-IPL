export type UserRole = 'warga' | 'admin' | 'petugas';

export type AdminJabatan =
  | 'Ketua'
  | 'Bendahara'
  | 'Humas'
  | 'Seksi Olahraga'
  | 'Pembina'
  | 'Sekretaris'
  | 'Keamanan'
  | 'Warga';

export type AdminPermission = 'full' | 'add_only' | 'warga';

export function isSuperAdminRoleString(value?: string | null): boolean {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  return (
    normalized === 'superadmin' ||
    normalized === 'superadministrator' ||
    normalized === 'developer' ||
    normalized === 'devconsole'
  );
}

export type StatusHunian = 'Tetap' | 'Kontrak' | 'Kosong';

export type OccupancyStatus = 'aktif' | 'kosong';

export type StatusBulanEcard =
  | 'Lunas'
  | 'Menunggu Verifikasi'
  | 'Jatuh Tempo'
  | 'Belum Bayar'
  | 'Belum Tagihan';

export type EffectiveStatusBulanEcard = StatusBulanEcard | 'Pra-Rilis';

export type MetodeBayar = 'QRIS' | 'Transfer Bank' | 'E-Wallet' | 'Setor Tunai';

export type StatusVerifikasi =
  | 'Pending'
  | 'ACC Bendahara'
  | 'Terverifikasi'
  | 'Ditolak';

export type FundType = 'IPL_REGULER' | 'DANA_DARURAT';

export type HolderRole = 'BENDAHARA' | 'PENGURUS_TITIPAN';

export type BotProvider = 'Fonnte' | 'Wablas';

export interface RekeningPembayaran {
  id: string;
  bank: string;
  nomor: string;
  atasNama: string;
  tipe: 'Transfer Bank' | 'E-Wallet';
}

export interface PaymentConfig {
  id: string;
  qris_aktif: boolean;
  qris_image_url: string | null;
  qris_label: string;
  qris_catatan: string;
  rekening_list: RekeningPembayaran[];
  nominal_ipl_bulanan?: number;
  updated_at: string;
  updated_by?: string | null;
}

export interface AppBrandConfig {
  id: string;
  app_name: string;
  app_subtitle: string;
  kop_resmi: string;
  logo_url: string | null;
  stempel_url?: string | null;
  wa_pengurus: string;
  wa_pengurus_label: string;
  wa_bot: string;
  pengurus_wa_map: Record<string, string>;
  billing_start_month?: number;
  billing_start_year?: number;
  updated_at: string;
  updated_by?: string | null;
}

export interface PengurusItem {
  jabatan: AdminJabatan;
  nama: string;
  username: string;
  blokRumah: string;
  permission: AdminPermission;
}

export interface PengurusAccountInfo extends PengurusItem {
  id?: string;
  blok_rumah?: string;
  pin_akses?: string;
  no_wa?: string;
  avatar_url?: string | null;
  aktif?: boolean;
  is_active_pengurus?: boolean;
}

export interface PengurusLingkunganRecord {
  id: string;
  nama: string;
  jabatan: AdminJabatan | string;
  username: string;
  blok_rumah?: string | null;
  no_wa: string;
  pin_akses: string;
  permission: AdminPermission;
  avatar_url?: string | null;
  aktif: boolean;
  is_default?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface SessionUser {
  role: UserRole;
  blok_rumah: string;
  nama_warga: string;
  jabatan?: AdminJabatan;
  admin_permission?: AdminPermission;
  is_active_pengurus?: boolean;
  central_settings_permissions?: Partial<Record<CentralSettingKey, PermissionGrantStatus>>;
  status_hunian?: StatusHunian;
  no_wa?: string;
  nominal_iuran?: number;
  petugas_id?: string;
  shift?: string;
  avatar_url?: string | null;
  login_at: string;
  is_simulation?: boolean;
}

export function isBendaharaFullAccess(session?: SessionUser | null): boolean {
  return (
    session?.role === 'admin' &&
    session.is_active_pengurus !== false &&
    session.admin_permission === 'full'
  );
}

export function isBendaharaOnly(session?: SessionUser | null): boolean {
  return (
    session?.role === 'admin' &&
    session.is_active_pengurus !== false &&
    (session.admin_permission === 'full' ||
      (session.admin_permission === undefined && session.jabatan === 'Bendahara'))
  );
}

export function isKetuaRole(session?: SessionUser | null): boolean {
  return session?.role === 'admin' && session.jabatan === 'Ketua';
}

export function getStatusVerifikasiLabel(status?: StatusVerifikasi | string | null): string {
  switch (status) {
    case 'Pending':
      return 'Menunggu Verifikasi Bendahara';
    case 'ACC Bendahara':
      return 'ACC Bendahara — Menunggu Verifikasi Ketua';
    case 'Terverifikasi':
      return 'Terverifikasi Sah (Bendahara & Ketua)';
    case 'Ditolak':
      return 'Ditolak';
    default:
      return 'Terverifikasi Sah (Bendahara & Ketua)';
  }
}

export function getStatusVerifikasiShortLabel(status?: StatusVerifikasi | string | null): string {
  switch (status) {
    case 'Pending':
      return 'Menunggu Bendahara';
    case 'ACC Bendahara':
      return 'ACC Bendahara';
    case 'Terverifikasi':
      return 'Sah Disetujui Ketua';
    case 'Ditolak':
      return 'Ditolak';
    default:
      return 'Sah Disetujui Ketua';
  }
}

export type BotAccessRole = 'warga' | 'admin' | 'bendahara';

export interface Warga {
  id: string;
  blok_rumah: string;
  nama_warga: string;
  no_wa: string;
  secondary_whatsapp?: string | null;
  status_hunian: StatusHunian;
  occupancy_status?: OccupancyStatus;
  nominal_iuran: number;
  pin_akses: string;
  bot_role?: BotAccessRole | null;
  avatar_url?: string | null;
  aktif: boolean;
  is_pengurus?: boolean;
  is_occupied?: boolean;
  is_exempt?: boolean;
  is_active_pengurus?: boolean;
  is_active_warga?: boolean;
  warga_account_status?: WargaAccountStatus | string | null;
  linked_pengurus_username?: string | null;
  pengurus_status_updated_at?: string | null;
  pengurus_status_updated_by?: string | null;
  created_at: string;
}

export function isOccupantNameEmpty(nama?: string | null): boolean {
  const clean = String(nama || '').trim();
  if (!clean || clean === '-' || clean === '—' || clean === '--') return true;
  return /^(?:unit\s*)?kosong\b/i.test(clean) || /\bunit\s+kosong\b/i.test(clean);
}

export function resolveOccupancyStatus(
  warga?: Pick<Warga, 'occupancy_status' | 'status_hunian' | 'nama_warga' | 'is_occupied'> | null
): OccupancyStatus {
  if (!warga) return 'aktif';
  if (warga.is_occupied === false) {
    return 'kosong';
  }
  if (warga.occupancy_status === 'kosong') {
    return 'kosong';
  }
  const rawStatus = String(warga.status_hunian || '').trim().toLowerCase();
  if (rawStatus === 'kosong') return 'kosong';
  if (isOccupantNameEmpty(warga.nama_warga)) return 'kosong';
  if (warga.occupancy_status === 'aktif') {
    return 'aktif';
  }
  if (rawStatus === 'tetap' || rawStatus === 'kontrak' || rawStatus === 'aktif') {
    return 'aktif';
  }
  return 'aktif';
}

export interface StatusEcardBulanan {
  id: string;
  blok_rumah: string;
  tahun: number;
  bulan: number; // 1 - 12
  status: StatusBulanEcard;
  transaksi_id?: string | null;
  updated_at: string;
}

export interface TransaksiIPL {
  id: string;
  no_kwitansi: string;
  blok_rumah: string;
  nama_warga: string;
  tahun: number;
  bulan_dibayar: number[];
  nominal: number;
  metode_bayar: MetodeBayar;
  petugas_penerima?: string | null;
  bukti_url?: string | null;
  status_verifikasi: StatusVerifikasi;
  catatan_admin?: string | null;
  keterangan?: string | null;
  tanggal_setor: string;
  verified_at?: string | null;
  verified_by?: string | null;
  bendahara_approved_at?: string | null;
  bendahara_approved_by?: string | null;
  ketua_approved_at?: string | null;
  ketua_approved_by?: string | null;
  ketua_catatan?: string | null;
  fund_type?: FundType;
  holder_role?: HolderRole;
}

export type JenisTransaksiKas = 'pengeluaran' | 'pemasukan_lain';

export type KategoriPengeluaran =
  | 'Honor & Lembur Keamanan'
  | 'Honorarium Keamanan / Satpam'
  | 'Lembur Petugas Keamanan'
  | 'Kebersihan & Pengangkutan Sampah'
  | 'Listrik PJU & Pos Keamanan'
  | 'Perbaikan Fasilitas Umum'
  | 'ATK & Administrasi Sekretariat'
  | 'Kegiatan Warga & Sosial'
  | 'Lain-lain';

export type JenisHonorPetugas = 'honor_rutin' | 'lembur';

export type TerminPengeluaran =
  | 'Termin Tgl 7'
  | 'Termin Tgl 18'
  | 'Bulanan'
  | 'Insidental';

export type KategoriPemasukanLain =
  | 'Dana Darurat / Setoran Parsial'
  | 'Sumbangan / Donasi Warga'
  | 'Saldo Kas Awal'
  | 'Pemasukan Lain-lain';

export interface TransaksiKas {
  id: string;
  no_bukti: string;
  jenis: JenisTransaksiKas;
  kategori: string;
  termin?: string | null;
  tanggal: string; // YYYY-MM-DD
  nominal: number;
  penerima_atau_sumber: string;
  keterangan?: string | null;
  bukti_url?: string | null;
  petugas_id?: string | null;
  jenis_honor?: JenisHonorPetugas | null;
  shift_override_id?: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_at?: string;
  status_verifikasi?: StatusVerifikasi;
  bendahara_approved_at?: string | null;
  bendahara_approved_by?: string | null;
  ketua_approved_at?: string | null;
  ketua_approved_by?: string | null;
  ketua_catatan?: string | null;
  catatan_verifikasi?: string | null;
  fund_type?: FundType;
  holder_role?: HolderRole;
}

export const KATEGORI_PENGELUARAN_LIST: KategoriPengeluaran[] = [
  'Honor & Lembur Keamanan',
  'Honorarium Keamanan / Satpam',
  'Lembur Petugas Keamanan',
  'Kebersihan & Pengangkutan Sampah',
  'Listrik PJU & Pos Keamanan',
  'Perbaikan Fasilitas Umum',
  'ATK & Administrasi Sekretariat',
  'Kegiatan Warga & Sosial',
  'Lain-lain',
];

export const TERMIN_PENGELUARAN_LIST: TerminPengeluaran[] = [
  'Termin Tgl 7',
  'Termin Tgl 18',
  'Bulanan',
  'Insidental',
];

export const KATEGORI_PEMASUKAN_LAIN_LIST: KategoriPemasukanLain[] = [
  'Dana Darurat / Setoran Parsial',
  'Sumbangan / Donasi Warga',
  'Saldo Kas Awal',
  'Pemasukan Lain-lain',
];

export const TRIWULAN_LIST = [
  { id: 1, label: 'Triwulan I', rentang: 'Januari – Maret', bulan: [1, 2, 3] as const },
  { id: 2, label: 'Triwulan II', rentang: 'April – Juni', bulan: [4, 5, 6] as const },
  { id: 3, label: 'Triwulan III', rentang: 'Juli – September', bulan: [7, 8, 9] as const },
  { id: 4, label: 'Triwulan IV', rentang: 'Oktober – Desember', bulan: [10, 11, 12] as const },
] as const;

export interface BotWaConfig {
  id: string;
  aktif: boolean;
  provider: BotProvider;
  api_endpoint: string;
  api_token: string;
  jadwal_tgl_1: boolean;
  jadwal_tgl_6: boolean;
  jadwal_tgl_7: boolean;
  jadwal_tgl_8_plus: boolean;
  template_pesan: string;
  updated_at: string;
}

export interface BotWaLog {
  id: string;
  created_at: string;
  blok_rumah: string;
  nama_warga: string;
  no_wa: string;
  jenis_pesan: string;
  status_kirim: 'Terkirim' | 'Gagal';
  respon_gateway: string;
  pesan: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor_role: 'admin' | 'warga' | 'petugas' | 'system';
  actor_id: string;
  actor_name: string;
  action: string;
  entity: string;
  entity_id?: string;
  summary: string;
  metadata?: Record<string, unknown>;
}

// =========================================================================
// Portal Petugas Keamanan, Titik Checkpoint RFID/NFC & Log Patroli
// =========================================================================

export type StatusKondisiPatroli = 'Aman' | 'Ada Catatan';
export type MetodeScanPatroli = 'NFC Tap' | 'Input Manual';

export interface PetugasKeamanan {
  id: string;
  nama: string;
  username: string;
  pin?: string;
  no_hp: string;
  shift: string;
  avatar_url?: string | null;
  aktif: boolean;
  created_at: string;
}

export interface PetugasKontakDarurat {
  id: string;
  nama: string;
  no_hp: string;
  shift: string;
  avatar_url?: string | null;
}

export interface TitikPatroli {
  id: string;
  nama_lokasi: string;
  rfid_uid: string;
  keterangan?: string | null;
  x_percent?: number | null;
  y_percent?: number | null;
  aktif: boolean;
  created_at: string;
}

export interface PatrolPinCoordinate {
  x_percent: number;
  y_percent: number;
}

export interface PatrolMapConfig {
  map_image_url: string | null;
  cycle_reset_at: string | null;
  pin_positions: Record<string, PatrolPinCoordinate>;
  updated_at?: string;
  updated_by?: string | null;
}

export interface LogPatroli {
  id: string;
  petugas_id: string;
  nama_petugas: string;
  titik_id?: string | null;
  nama_lokasi: string;
  waktu_scan: string;
  metode_scan: MetodeScanPatroli;
  status_kondisi: StatusKondisiPatroli;
  catatan?: string | null;
}

export interface PatrolGpsCalibration {
  pos_id: string;
  lat: number;
  lng: number;
  updated_at?: string;
  updated_by?: string | null;
}

export interface TrailPoint {
  x: number;
  y: number;
  time?: string;
}

export type PatrolSessionStatus = 'active' | 'completed';

export interface PatrolLiveSession {
  id: string;
  officer_id: string;
  officer_name: string;
  status: PatrolSessionStatus;
  current_x: number;
  current_y: number;
  current_lat?: number | null;
  current_lng?: number | null;
  accuracy?: number | null;
  trail_points: TrailPoint[];
  started_at: string;
  ended_at?: string | null;
  last_ping_at: string;
}

export interface CalibratedCheckpointPoint {
  pos_id: string;
  name?: string;
  x: number;
  y: number;
  lat: number;
  lng: number;
}

export type SecurityAttendanceStatus = 'on_duty' | 'completed';

export interface SecurityAttendanceRecord {
  id: string;
  officer_name: string;
  shift_date: string; // YYYY-MM-DD (tanggal mulai shift WIB)
  shift_name: string;
  clock_in_at: string;
  clock_out_at: string | null;
  status: SecurityAttendanceStatus;
  clock_in_photo_url: string | null;
  handover_notes: string | null;
  created_at: string;
}

export type OvertimePaymentStatus = 'unpaid' | 'paid';

export interface SecurityShiftOverride {
  id: string;
  shift_date: string; // YYYY-MM-DD (WIB)
  officer_name: string;
  shift_name: string;
  notes: string | null;
  overtime_amount: number;
  payment_status: OvertimePaymentStatus;
  paid_at: string | null;
  cash_transaction_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export const STANDARD_SECURITY_SHIFTS = [
  'Shift 1 (07:00-15:00)',
  'Shift 2 (15:00-23:00)',
  'Shift 3 (23:00-07:00)',
  'Lembur Minggu (19:00-07:00)',
] as const;

export const DEFAULT_SECURITY_OFFICER_NAMES = [
  'Pak Nurdenih',
  'Pak Warta',
  'Pak Sishantoyo',
] as const;

export const SHIFT_PETUGAS_OPTIONS = [
  'Shift 1 (07:00-15:00)',
  'Shift 2 (15:00-23:00)',
  'Shift 3 (23:00-07:00)',
  'Lembur Minggu (19:00-07:00)',
  'Shift Pagi (07.00 – 19.00)',
  'Shift Malam (19.00 – 07.00)',
  'Siaga 24 Jam / Cadangan',
] as const;

export const SEED_TITIK_PATROLI: TitikPatroli[] = [
  {
    id: 'titik-gerbang',
    nama_lokasi: 'Pos Utama',
    rfid_uid: 'NFC-GERBANG-01',
    keterangan: 'Pintu masuk utama & pos jaga depan',
    x_percent: 12.5,
    y_percent: 76.0,
    aktif: true,
    created_at: '2026-11-01T07:00:00.000Z',
  },
  {
    id: 'titik-bloka',
    nama_lokasi: 'Checkpoint 2 (Blok A)',
    rfid_uid: 'NFC-BLOKA-02',
    keterangan: 'Sudut jalan ujung Blok A & batas pagar barat',
    x_percent: 64.0,
    y_percent: 76.0,
    aktif: true,
    created_at: '2026-11-01T07:00:00.000Z',
  },
  {
    id: 'titik-blokb',
    nama_lokasi: 'Checkpoint 3 (Blok B Tengah)',
    rfid_uid: 'NFC-BLOKB-03',
    keterangan: 'Area persimpangan Blok B3–B7 & Sekretariat',
    x_percent: 62.5,
    y_percent: 45.5,
    aktif: true,
    created_at: '2026-11-01T07:00:00.000Z',
  },
  {
    id: 'titik-fasum',
    nama_lokasi: 'Checkpoint 4 (Fasum & Taman)',
    rfid_uid: 'NFC-FASUM-04',
    keterangan: 'Area fasilitas umum, taman, dan lapangan warga',
    x_percent: 62.0,
    y_percent: 29.0,
    aktif: true,
    created_at: '2026-11-01T07:00:00.000Z',
  },
  {
    id: 'titik-belakang',
    nama_lokasi: 'Checkpoint 5 (Blok Belakang)',
    rfid_uid: 'NFC-BELAKANG-05',
    keterangan: 'Batas pagar belakang & penerangan jalan utara',
    x_percent: 84.0,
    y_percent: 29.0,
    aktif: true,
    created_at: '2026-11-01T07:00:00.000Z',
  },
];

export const SEED_PETUGAS_KEAMANAN: PetugasKeamanan[] = [
  {
    id: 'petugas-seed-1',
    nama: 'Pak Asep',
    username: 'asep',
    pin: '112233',
    no_hp: '6281234567801',
    shift: 'Shift Pagi (07.00 – 19.00)',
    aktif: true,
    created_at: '2026-11-01T07:00:00.000Z',
  },
  {
    id: 'petugas-seed-2',
    nama: 'Pak Ujang',
    username: 'ujang',
    pin: '445566',
    no_hp: '6281234567802',
    shift: 'Shift Malam (19.00 – 07.00)',
    aktif: true,
    created_at: '2026-11-01T07:00:00.000Z',
  },
];

export type NotificationCategory =
  | 'Perawatan & Fasilitas'
  | 'Pengumuman Umum'
  | 'Keamanan'
  | 'Keuangan & IPL';

export type NotificationTargetScope = 'all_active' | 'all_units';

export interface SystemNotification {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  target_scope: NotificationTargetScope;
  recipient_count: number;
  recipient_blocks?: string[];
  sender_name: string;
  sender_jabatan: string;
  created_at: string;
}

export type ActivityNotificationCategory =
  | 'ipl'
  | 'finance'
  | 'patrol'
  | 'announcement'
  | 'system';

export interface ActivityNotification {
  id: string;
  user_id: string;
  actor_id?: string | null;
  actor_name?: string | null;
  actor_avatar_url?: string | null;
  category: ActivityNotificationCategory;
  title: string;
  message: string;
  is_read: boolean;
  target_url: string;
  dedup_key?: string | null;
  created_at: string;
}

export const BULK_NOTIFICATION_TEMPLATES: Array<{
  label: string;
  category: NotificationCategory;
  title: string;
  message: string;
}> = [
  {
    label: 'Jadwal Perawatan / Kerja Bakti',
    category: 'Perawatan & Fasilitas',
    title: 'Jadwal Perawatan Saluran & Kerja Bakti Lingkungan',
    message:
      'Diberitahukan kepada seluruh warga Perumahan Saung Kebun bahwa akan dilaksanakan perawatan saluran air dan kerja bakti lingkungan pada hari Minggu pukul 07.30 WIB. Mohon partisipasi warga dan pastikan kendaraan tidak menghalangi area saluran utama.',
  },
  {
    label: 'Pemeliharaan Air / Listrik',
    category: 'Perawatan & Fasilitas',
    title: 'Informasi Pemeliharaan Jaringan Air & Penerangan Jalan',
    message:
      'Akan dilakukan pengecekan dan perawatan instalasi penerangan jalan serta pompa lingkungan besok pukul 09.00–12.00 WIB. Mohon maaf atas ketidaknyamanan sementara selama proses pekerjaan berlangsung.',
  },
  {
    label: 'Rapat & Koordinasi Warga',
    category: 'Pengumuman Umum',
    title: 'Undangan Pertemuan Rutin Warga Perumahan Saung Kebun',
    message:
      'Mengundang seluruh kepala keluarga Perumahan Saung Kebun untuk menghadiri pertemuan rutin warga di area Sekretariat Blok B03/07 pada hari Sabtu pukul 19.30 WIB guna membahas program kebersihan dan keamanan lingkungan.',
  },
];

export const TAHUN_AKTIF = 2026;
export const NOMINAL_IPL_STANDAR = 100000;
export const TANGGAL_TERBIT_TAGIHAN = 1;
export const TANGGAL_JATUH_TEMPO = 7;

export const NAMA_APLIKASI = 'e-Card Verifikasi';
export const SUB_NAMA_APLIKASI = 'IPL Digital — Perumahan Saung Kebun';
export const APP_PORTAL_URL = 'https://e-card-ipl.vercel.app';
export const APP_ADMIN_PORTAL_URL = `${APP_PORTAL_URL}/admin`;
export const APP_PETUGAS_PORTAL_URL = `${APP_PORTAL_URL}/petugas`;
export const KOP_RESMI =
  'Pengurus Lingkungan Perumahan Saung Kebun — Desa Bengle, Kec. Majalaya, Kab. Karawang (Sekretariat: Blok B3/7)';
export const WA_PENGURUS = '6281234567890';

export const SUSUNAN_PENGURUS: PengurusItem[] = [
  { jabatan: 'Pembina', nama: 'Bp. Iwan', username: 'bpiwan', blokRumah: 'B8/5', permission: 'add_only' },
  { jabatan: 'Ketua', nama: 'Erlangga', username: 'erlangga', blokRumah: 'B3/7', permission: 'add_only' },
  { jabatan: 'Bendahara', nama: 'Andriansyah', username: 'andriansyah', blokRumah: 'B7/16', permission: 'full' },
  { jabatan: 'Humas', nama: 'Doni', username: 'doni', blokRumah: 'B5/21', permission: 'add_only' },
  { jabatan: 'Humas', nama: 'Wahyu', username: 'wahyu', blokRumah: 'B5/24', permission: 'add_only' },
  { jabatan: 'Seksi Olahraga', nama: 'Deny', username: 'deny', blokRumah: 'B8/6', permission: 'add_only' },
];

export const PETUGAS_PENERIMA: string[] = SUSUNAN_PENGURUS.map(
  (p) => `${p.nama} (${p.jabatan})`
);

export const REKENING_KAS: RekeningPembayaran[] = [
  {
    id: 'rek-blu-default',
    bank: 'Blu (BCA Digital)',
    nomor: '006424363822',
    atasNama: 'Andriansyah',
    tipe: 'Transfer Bank',
  },
];

export const DEFAULT_PAYMENT_CONFIG: PaymentConfig = {
  id: 'default-payment-config',
  qris_aktif: false,
  qris_image_url: null,
  qris_label: 'QRIS Kas Lingkungan Perumahan Saung Kebun',
  qris_catatan: 'Scan kode QRIS di atas via m-Banking atau E-Wallet, lalu unggah bukti bayar di bawah.',
  rekening_list: REKENING_KAS,
  nominal_ipl_bulanan: NOMINAL_IPL_STANDAR,
  updated_at: '2026-11-01T07:00:00.000Z',
  updated_by: 'andriansyah',
};

export const DEFAULT_BILLING_START_MONTH = 11;
export const DEFAULT_BILLING_START_YEAR = 2026;

export const DEFAULT_APP_BRAND_CONFIG: AppBrandConfig = {
  id: 'default-app-brand',
  app_name: NAMA_APLIKASI,
  app_subtitle: SUB_NAMA_APLIKASI,
  kop_resmi: KOP_RESMI,
  logo_url: null,
  stempel_url: null,
  wa_pengurus: WA_PENGURUS,
  wa_pengurus_label: 'Andriansyah (Bendahara)',
  wa_bot: '',
  pengurus_wa_map: {},
  billing_start_month: DEFAULT_BILLING_START_MONTH,
  billing_start_year: DEFAULT_BILLING_START_YEAR,
  updated_at: '2026-11-01T07:00:00.000Z',
  updated_by: 'andriansyah',
};

export const BULAN_LIST = [
  { angka: 1, nama: 'Januari', singkat: 'Jan' },
  { angka: 2, nama: 'Februari', singkat: 'Feb' },
  { angka: 3, nama: 'Maret', singkat: 'Mar' },
  { angka: 4, nama: 'April', singkat: 'Apr' },
  { angka: 5, nama: 'Mei', singkat: 'Mei' },
  { angka: 6, nama: 'Juni', singkat: 'Jun' },
  { angka: 7, nama: 'Juli', singkat: 'Jul' },
  { angka: 8, nama: 'Agustus', singkat: 'Agu' },
  { angka: 9, nama: 'September', singkat: 'Sep' },
  { angka: 10, nama: 'Oktober', singkat: 'Okt' },
  { angka: 11, nama: 'November', singkat: 'Nov' },
  { angka: 12, nama: 'Desember', singkat: 'Des' },
] as const;

export const TEMPLATE_VARIABLES = [
  '{nama_warga}',
  '{blok_rumah}',
  '{pin_akses}',
  '{bulan_tagihan}',
  '{nominal_tagihan}',
  '{link_aplikasi}',
  '{link_admin}',
] as const;

export const WA_TAGIHAN_TEMPLATE_DEFAULT = `Yth. Bapak/Ibu {nama_warga} (Blok {blok_rumah}),

Berikut pengingat Iuran Pemeliharaan Lingkungan (IPL) Perumahan Saung Kebun untuk bulan {bulan_tagihan} sebesar {nominal_tagihan}.

Mohon melakukan penyetoran sebelum tanggal 7 dan mengunggah bukti pembayaran melalui portal e-Card Digital:
{link_aplikasi}

Terima kasih atas partisipasi Anda.
Pengurus Lingkungan Perumahan Saung Kebun`;

export const WA_ACCESS_TEMPLATE_DEFAULT = `Yth. Bapak/Ibu {nama_warga} (Blok {blok_rumah}),

Berikut informasi akses akun resmi *Portal e-Card Verifikasi & IPL Digital Perumahan Saung Kebun*:

🌐 *Link Portal Warga:* {link_aplikasi}
🏠 *Username (Blok/No. Rumah):* {blok_rumah}
🔐 *PIN Akses (6 Digit):* {pin_akses}

*Cara Masuk:*
1. Buka halaman Portal Warga di {link_aplikasi}
2. Masukkan Username *{blok_rumah}* dan PIN *{pin_akses}*
3. Cek status e-Card bulanan, setor iuran (QRIS / Transfer / Titip Pengurus), dan unduh kwitansi digital.

Mohon simpan PIN ini dengan baik dan jangan dibagikan kepada pihak lain.
Terima kasih,
*Pengurus Lingkungan Perumahan Saung Kebun*`;

export const WA_PENGURUS_ACCESS_TEMPLATE_DEFAULT = `Yth. Bapak/Ibu {nama_pengurus} ({jabatan}),

Berikut informasi akses resmi *Portal Admin / Pengurus — {nama_aplikasi}*:

🔗 *Link Portal Pengurus (Khusus Admin):* {link_admin}
👤 *Username Pengurus:* {username_pengurus}
🔐 *PIN Akses (6 Digit):* {pin_pengurus}
🛡️ *Hak Akses:* {hak_akses}

*Cara Masuk Portal Pengurus:*
1. Buka link khusus pengurus: {link_admin}
2. Masukkan Username *{username_pengurus}* dan PIN 6 digit Anda
3. Gunakan portal ini untuk memantau setoran IPL warga, master data unit, dan rekap kas lingkungan.

⚠️ *Penting:* Link {link_admin} bersifat internal khusus Pengurus Lingkungan, mohon tidak dibagikan ke grup umum warga (untuk warga gunakan {link_aplikasi}).

Terima kasih atas kerja samanya,
*Pengurus Lingkungan Perumahan Saung Kebun*`;

export const WA_BOT_PRESET_TEMPLATES: Array<{
  id: 'tagihan' | 'akses_pin' | 'akses_pengurus';
  label: string;
  deskripsi: string;
  template: string;
}> = [
  {
    id: 'tagihan',
    label: 'Template Tagihan IPL',
    deskripsi: 'Pengingat tagihan bulanan & jatuh tempo tanggal 7',
    template: WA_TAGIHAN_TEMPLATE_DEFAULT,
  },
  {
    id: 'akses_pin',
    label: 'Template Akses Warga',
    deskripsi: 'Kirim link Portal Warga, Username Blok & PIN 6 digit warga',
    template: WA_ACCESS_TEMPLATE_DEFAULT,
  },
  {
    id: 'akses_pengurus',
    label: 'Template Link Pengurus (/admin)',
    deskripsi: 'Kirim link khusus Portal Pengurus (/admin), Username & PIN pengurus',
    template: WA_PENGURUS_ACCESS_TEMPLATE_DEFAULT,
  },
];

export const WA_PIN_WARGA_TEMPLATE_DEFAULT = `Yth. Bapak/Ibu {nama} (Blok {blok}),

Berikut informasi akses akun resmi *Portal e-Card IPL Digital Perumahan Saung Kebun*:

🌐 *Link Portal Warga:* {link}
🏠 *Username (Blok/No. Rumah):* {blok}
🔐 *PIN Akses (6 Digit):* {pin}

*Panduan Login Warga:*
1. Buka aplikasi atau kunjungi {link}
2. Pilih tab *Warga*, masukkan Blok/No. Rumah *{blok}*
3. Masukkan PIN *{pin}* untuk cek e-Card bulanan, setor IPL & unduh kwitansi digital.

Mohon simpan PIN ini dengan baik dan jangan dibagikan kepada pihak lain.
Terima kasih,
*Pengurus Lingkungan Perumahan Saung Kebun*`;

export const WA_PIN_PENGURUS_TEMPLATE_DEFAULT = `Yth. Bapak/Ibu {nama} ({jabatan}),

Berikut informasi akses resmi *Portal Pengurus / Admin — e-Card IPL Perumahan Saung Kebun*:

🔗 *Link Portal Pengurus:* {link}
👤 *Username / Nama Login:* {username}
🛡️ *Jabatan:* {jabatan}
🔐 *PIN Akses (6 Digit):* {pin}

*Panduan Login Pengurus:*
1. Buka {link}
2. Masuk menggunakan Username *{username}* dan PIN *{pin}*
3. Kelola verifikasi setoran IPL, buku kas, LPJ triwulan, dan koordinasi keamanan.

⚠️ Mohon jaga kerahasiaan akun pengurus dan jangan bagikan PIN ini ke pihak lain.
*Pengurus Lingkungan Perumahan Saung Kebun*`;

export const WA_PIN_KEAMANAN_TEMPLATE_DEFAULT = `Yth. Bapak {nama} ({jabatan}),

Berikut informasi akses resmi *Portal Anggota Keamanan — Perumahan Saung Kebun*:

🔗 *Link Portal Keamanan:* {link}
👮 *Username / Nama Petugas:* {username}
🔐 *PIN Akses (6 Digit):* {pin}

*Panduan Login Anggota Keamanan:*
1. Buka {link} (atau pilih mode *Keamanan* di aplikasi)
2. Masukkan Nama/Username *{username}* dan PIN *{pin}*
3. Gunakan portal untuk absensi shift, scan checkpoint NFC/RFID, dan pelaporan patroli.

Terima kasih atas dedikasi menjaga keamanan lingkungan Saung Kebun.
*Pengurus Lingkungan Perumahan Saung Kebun*`;

// =========================================================================
// Modul 1: Pengaturan Sistem Terpusat, Delegasi Bendahara & Eksklusivitas Akun
// =========================================================================

export type CentralSettingModuleKey =
  | 'settings.ipl_billing'
  | 'settings.security_patrol'
  | 'settings.residents_blocks'
  | 'settings.chat_moderation'
  | 'settings.reports_audit'
  | 'settings.system_integrations';

export type CentralSettingKey = CentralSettingModuleKey;

export type SettingPermissionStatus = 'granted' | 'revoked';

export type PermissionGrantStatus = SettingPermissionStatus;

export type WargaAccountStatus = 'active' | 'suspended_pengurus' | 'inactive';

export type LoginAuthErrorCode =
  | 'ACTIVE_PENGURUS_MUST_USE_ADMIN_PORTAL'
  | 'PENGURUS_REVOKED_WARGA_RESTORED';

export interface LoginAccountValidationStatus {
  identifier: string;
  portal: 'warga' | 'admin' | 'petugas';
  is_active_pengurus: boolean;
  is_active_warga: boolean;
  warga_account_status: string;
  pengurus_account_status: string;
  pengurus_username?: string | null;
  pengurus_nama?: string | null;
  pengurus_jabatan?: string | null;
  linked_blok_rumah?: string | null;
  allowed_portal?: 'admin' | 'warga' | 'petugas' | 'none' | null;
  can_login: boolean;
  reason_code:
    | 'OK'
    | 'ACTIVE_PENGURUS_BLOCKED_ON_WARGA'
    | 'PENGURUS_REVOKED_WARGA_RESTORED'
    | 'ACCOUNT_INACTIVE'
    | 'NOT_FOUND';
  message?: string | null;
  source: 'rpc' | 'local_fallback';
}

export interface CentralSettingModuleMeta {
  key: CentralSettingModuleKey;
  label: string;
  shortLabel: string;
  description: string;
  scopeNote: string;
  drawerTab:
    | 'pembayaran'
    | 'petugas_nfc'
    | 'identitas'
    | 'terpusat'
    | 'keamanan'
    | 'bot_wa'
    | 'arsip_drive';
}

export const CENTRAL_SETTING_MODULES: CentralSettingModuleMeta[] = [
  {
    key: 'settings.ipl_billing',
    label: 'Tagihan & Pembayaran IPL',
    shortLabel: 'Tagihan IPL',
    description:
      'Nominal standar IPL Rp 100.000/bulan, QRIS resmi kas lingkungan, rekening transfer/e-wallet, dan siklus jatuh tempo.',
    scopeNote: 'Tab Pembayaran',
    drawerTab: 'pembayaran',
  },
  {
    key: 'settings.security_patrol',
    label: 'Keamanan, Petugas & Patroli NFC',
    shortLabel: 'Patroli NFC',
    description:
      'Akun petugas keamanan, jadwal shift, titik checkpoint NFC/RFID, kalibrasi GPS, dan peta lingkungan Saung Kebun.',
    scopeNote: 'Tab Petugas & Peta',
    drawerTab: 'petugas_nfc',
  },
  {
    key: 'settings.residents_blocks',
    label: 'Identitas, Master Warga & Blok',
    shortLabel: 'Warga & Blok',
    description:
      'Identitas portal, logo & stempel resmi, alamat Sekretariat Blok B03/07, kontak WA pengurus, dan tata kelola Blok B3–B8.',
    scopeNote: 'Tab Identitas',
    drawerTab: 'identitas',
  },
  {
    key: 'settings.chat_moderation',
    label: 'Moderasi Chat & Komunikasi',
    shortLabel: 'Moderasi Chat',
    description:
      'Kebijakan ruang chat Pengurus, Pengurus & Keamanan, Pengurus & Warga, serta moderasi pesan dan lampiran.',
    scopeNote: 'Kontrol Moderasi',
    drawerTab: 'terpusat',
  },
  {
    key: 'settings.reports_audit',
    label: 'Laporan, Keamanan & Audit Log',
    shortLabel: 'Laporan & Audit',
    description:
      'Pemantauan rekam jejak audit_logs, keamanan akun pengurus, sinkronisasi status, dan tata kelola pembersihan log.',
    scopeNote: 'Tab PIN & Log',
    drawerTab: 'keamanan',
  },
  {
    key: 'settings.system_integrations',
    label: 'Integrasi Bot WA & Arsip Hybrid Drive',
    shortLabel: 'Integrasi Sistem',
    description:
      'Konfigurasi gateway Bot WhatsApp (Fonnte/Wablas), cadangan otomatis Google Drive Hybrid, dan integrasi notifikasi FCM.',
    scopeNote: 'Tab Bot WA & Arsip Drive',
    drawerTab: 'bot_wa',
  },
];

export type CentralSettingDefinition = CentralSettingModuleMeta;

export const CENTRAL_SETTING_DEFINITIONS: CentralSettingDefinition[] = CENTRAL_SETTING_MODULES;

export const CENTRAL_SETTING_KEYS: CentralSettingKey[] = CENTRAL_SETTING_MODULES.map(
  (m) => m.key
);

export interface PengurusSettingPermissionRecord {
  id?: string;
  pengurus_username: string;
  module_key: CentralSettingModuleKey;
  status: SettingPermissionStatus;
  granted_by?: string | null;
  updated_at?: string | null;
  notes?: string | null;
}

export interface PengurusSettingsPermissionRow {
  id?: string;
  pengurus_username: string;
  setting_key: CentralSettingKey;
  status: PermissionGrantStatus;
  granted_by?: string | null;
  granted_at?: string | null;
  revoked_by?: string | null;
  revoked_at?: string | null;
  notes?: string | null;
  updated_at?: string | null;
}

export interface PengurusWargaSyncStatus {
  pengurus_username: string;
  pengurus_nama: string;
  jabatan: AdminJabatan;
  linked_blok_rumah: string;
  is_active_pengurus: boolean;
  is_active_warga: boolean;
  warga_account_status: string;
  updated_at?: string | null;
}

export interface ChatModerationPolicy {
  allow_warga_attachments: boolean;
  pengurus_only_announcements: boolean;
  retention_days: number;
  updated_at: string;
  updated_by?: string | null;
}

