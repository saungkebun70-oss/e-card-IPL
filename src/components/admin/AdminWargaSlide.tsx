import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Copy,
  Pencil,
  Trash2,
  X,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Bot,
  Loader2,
  AlertTriangle,
  ShieldCheck,
  Home,
  Building,
  ArrowLeftRight,
  KeyRound,
  MessageCircle,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  APP_ADMIN_PORTAL_URL,
  isBendaharaFullAccess,
  isBendaharaOnly,
  isSuperAdminRoleString,
  NOMINAL_IPL_STANDAR,
  resolveOccupancyStatus,
  SUSUNAN_PENGURUS,
  WA_PIN_PENGURUS_TEMPLATE_DEFAULT,
  type AdminPermission,
  type BotAccessRole,
  type BotWaConfig,
  type OccupancyStatus,
  type PengurusLingkunganRecord,
  type SessionUser,
  type StatusHunian,
  type Warga,
} from '../../types';
import {
  buildWargaAccessWaMessage,
  buildWargaBotActivationMessage,
  buildWhatsAppLink,
  canonicalizeBlokKey,
  compareBlokRumah,
  copyToClipboard,
  formatBlokRumah,
  formatPhoneDisplay,
  formatRupiah,
  generateRandomPin,
  isRealRegisteredPhone,
  matchesBlockSearch,
  normalizeBlockCode,
  normalizePhoneNumber,
} from '../../lib/format';
import {
  deletePengurusLingkunganAdmin,
  deleteWargaAdmin,
  importMasterWargaToDatabase,
  resetPinPengurusAdmin,
  resetPinWargaAdmin,
  savePengurusLingkunganAdmin,
  saveWargaAdmin,
  sendWargaBotActivationWaAdmin,
  toggleWargaOccupancyAdmin,
} from '../../lib/dataService';
import { SEED_WARGA } from '../../lib/seedData';
import { buildAvatarKey, useAvatarMap } from '../../lib/avatarService';
import { UserAvatar } from '../UserAvatar';
import { LoadingSpinner } from '../LoadingSpinner';

interface AdminWargaSlideProps {
  session: SessionUser;
  wargaList: Warga[];
  pengurusList?: PengurusLingkunganRecord[];
  botConfig?: BotWaConfig;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

interface WargaFormState {
  id?: string;
  blok_rumah: string;
  nama_warga: string;
  no_wa: string;
  secondary_whatsapp: string;
  bot_role: BotAccessRole;
  status_hunian: StatusHunian;
  nominal_iuran: number;
  pin_akses: string;
  aktif: boolean;
  is_exempt: boolean;
}

interface PengurusFormState {
  id?: string;
  nama: string;
  jabatan: string;
  username: string;
  blok_rumah: string;
  no_wa: string;
  pin_akses: string;
  permission: AdminPermission;
  aktif: boolean;
}

const EMPTY_FORM: WargaFormState = {
  blok_rumah: '',
  nama_warga: '',
  no_wa: '',
  secondary_whatsapp: '',
  bot_role: 'warga',
  status_hunian: 'Tetap',
  nominal_iuran: NOMINAL_IPL_STANDAR,
  pin_akses: '',
  aktif: true,
  is_exempt: false,
};

const EMPTY_PENGURUS_FORM: PengurusFormState = {
  nama: '',
  jabatan: 'Humas',
  username: '',
  blok_rumah: '',
  no_wa: '',
  pin_akses: '',
  permission: 'add_only',
  aktif: true,
};

const JABATAN_PENGURUS_OPTIONS = [
  'Pembina',
  'Ketua',
  'Bendahara',
  'Humas',
  'Seksi Olahraga',
  'Sekretaris',
  'Keamanan',
  'Warga',
] as const;

function isWargaJabatanOrPermission(jabatan?: string | null, permission?: AdminPermission): boolean {
  return String(jabatan || '').trim().toLowerCase() === 'warga' || permission === 'warga';
}

function isActiveFullAccessPengurus(p: Pick<PengurusLingkunganRecord, 'aktif' | 'jabatan' | 'permission'>): boolean {
  return Boolean(p.aktif) && !isWargaJabatanOrPermission(p.jabatan, p.permission) && p.permission === 'full';
}

function getPermissionLabelShort(p: Pick<PengurusLingkunganRecord, 'aktif' | 'jabatan' | 'permission'>): string {
  if (isWargaJabatanOrPermission(p.jabatan, p.permission)) {
    return 'Warga · Tanpa Akses Portal';
  }
  if (p.permission === 'full') {
    return 'Akses Penuh Keuangan & Master';
  }
  return 'Monitor & Pengesahan Ketua';
}

function buildPengurusPinWaMessage(p: PengurusLingkunganRecord): string {
  return WA_PIN_PENGURUS_TEMPLATE_DEFAULT
    .replaceAll('{nama}', p.nama)
    .replaceAll('{jabatan}', p.jabatan)
    .replaceAll('{link}', APP_ADMIN_PORTAL_URL)
    .replaceAll('{username}', p.username)
    .replaceAll('{pin}', p.pin_akses && !p.pin_akses.includes('•') ? p.pin_akses : '(Hubungi Pengurus Akses Penuh)');
}

export function AdminWargaSlide({
  session,
  wargaList,
  pengurusList,
  botConfig,
  onRefresh,
  onToast,
}: AdminWargaSlideProps) {
  const PAGE_SIZE = 20;
  const canManageFull = isBendaharaFullAccess(session);
  const canAccessBotWa = isBendaharaOnly(session);
  const hasGatewayToken = Boolean(botConfig?.api_token?.trim());
  const avatarMap = useAvatarMap();
  const [activeSubTab, setActiveSubTab] = useState<'warga' | 'pengurus'>('warga');
  const [search, setSearch] = useState('');
  const [pengurusSearch, setPengurusSearch] = useState('');
  const [occupancyFilter, setOccupancyFilter] = useState<'all' | OccupancyStatus>('all');
  const [optimisticStatusMap, setOptimisticStatusMap] = useState<
    Record<string, { status_hunian: StatusHunian; occupancy_status: OccupancyStatus; nominal_iuran?: number }>
  >({});
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<WargaFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Warga | null>(null);
  const [deletingWarga, setDeletingWarga] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importingMaster, setImportingMaster] = useState(false);
  const [syncExistingNames, setSyncExistingNames] = useState(false);

  // State khusus Tab Pengurus Lingkungan
  const [pengurusModalOpen, setPengurusModalOpen] = useState(false);
  const [pengurusForm, setPengurusForm] = useState<PengurusFormState>(EMPTY_PENGURUS_FORM);
  const [editingOriginalPengurus, setEditingOriginalPengurus] =
    useState<PengurusLingkunganRecord | null>(null);
  const [previousNonWargaJabatan, setPreviousNonWargaJabatan] = useState<string>('Humas');
  const [handoverMode, setHandoverMode] = useState<'transfer' | 'none'>('none');
  const [handoverSuccessorUsername, setHandoverSuccessorUsername] = useState<string>('');
  const [handoverTransferPermission, setHandoverTransferPermission] = useState<'full' | 'add_only'>('full');
  const [handoverNote, setHandoverNote] = useState<string>('');
  const [pengurusFormError, setPengurusFormError] = useState<string | null>(null);
  const [wargaDemotionConfirmOpen, setWargaDemotionConfirmOpen] = useState(false);
  const [savingPengurus, setSavingPengurus] = useState(false);
  const [deletePengurusTarget, setDeletePengurusTarget] = useState<PengurusLingkunganRecord | null>(null);
  const [deletingPengurus, setDeletingPengurus] = useState(false);
  const [copiedPengurusId, setCopiedPengurusId] = useState<string | null>(null);

  // Sinkronkan optimistic override setiap kali data utama dari parent/Supabase diperbarui
  useEffect(() => {
    setOptimisticStatusMap({});
  }, [wargaList]);

  const resolvedPengurusList = useMemo<PengurusLingkunganRecord[]>(() => {
    const rawList: PengurusLingkunganRecord[] =
      pengurusList && pengurusList.length > 0
        ? pengurusList
        : SUSUNAN_PENGURUS.map((p) => ({
            id: `default-${p.username}`,
            nama: p.nama,
            jabatan: p.jabatan,
            username: p.username,
            blok_rumah: p.blokRumah,
            no_wa: '',
            pin_akses: '••••••',
            permission: p.permission,
            aktif: true,
            is_default: true,
          }));

    // Isolasi total Superadmin: jangan pernah tampilkan role/akun Superadmin dalam struktur pengurus lingkungan
    return rawList.filter(
      (p) =>
        !isSuperAdminRoleString(p.jabatan) &&
        !isSuperAdminRoleString(p.username) &&
        !isSuperAdminRoleString(p.nama)
    );
  }, [pengurusList]);

  const activeFullAccessPengurusCount = useMemo(
    () => resolvedPengurusList.filter((p) => isActiveFullAccessPengurus(p)).length,
    [resolvedPengurusList]
  );

  // Kandidat pengurus aktif pengganti untuk Serah Terima / Alih Akses (di luar akun yang sedang diedit & tanpa Superadmin)
  const handoverSuccessorCandidates = useMemo(() => {
    const editingUname = pengurusForm.username.trim().toLowerCase();
    return resolvedPengurusList.filter(
      (p) =>
        p.aktif &&
        !isWargaJabatanOrPermission(p.jabatan, p.permission) &&
        p.username.trim().toLowerCase() !== editingUname
    );
  }, [resolvedPengurusList, pengurusForm.username]);

  const wasOriginalPengurusWithAccess = Boolean(
    editingOriginalPengurus &&
      !isWargaJabatanOrPermission(
        editingOriginalPengurus.jabatan,
        editingOriginalPengurus.permission
      ) &&
      (editingOriginalPengurus.permission === 'full' ||
        editingOriginalPengurus.permission === 'add_only')
  );

  const isSoleActiveFullAccessTarget = useMemo(() => {
    if (!editingOriginalPengurus || !isActiveFullAccessPengurus(editingOriginalPengurus)) {
      return false;
    }
    const targetUname = editingOriginalPengurus.username.trim().toLowerCase();
    const otherActiveFullCount = resolvedPengurusList.filter(
      (p) =>
        p.username.trim().toLowerCase() !== targetUname &&
        isActiveFullAccessPengurus(p)
    ).length;
    return otherActiveFullCount === 0;
  }, [editingOriginalPengurus, resolvedPengurusList]);

  const selectedHandoverSuccessor = useMemo(
    () =>
      handoverSuccessorCandidates.find(
        (p) => p.username.trim().toLowerCase() === handoverSuccessorUsername.trim().toLowerCase()
      ) || null,
    [handoverSuccessorCandidates, handoverSuccessorUsername]
  );

  const pengurusBlokKeySet = useMemo(() => {
    const keys = new Set<string>();
    for (const p of resolvedPengurusList) {
      if (p.aktif && !isWargaJabatanOrPermission(p.jabatan, p.permission) && p.blok_rumah) {
        const key = canonicalizeBlokKey(p.blok_rumah);
        if (key) keys.add(key);
      }
    }
    return keys;
  }, [resolvedPengurusList]);

  const filteredPengurus = useMemo(() => {
    const q = pengurusSearch.trim().toLowerCase();
    const qNormPhone = normalizePhoneNumber(pengurusSearch);
    return resolvedPengurusList.filter((p) => {
      if (!q) return true;
      return (
        p.nama.toLowerCase().includes(q) ||
        p.jabatan.toLowerCase().includes(q) ||
        p.username.toLowerCase().includes(q) ||
        (p.blok_rumah ? matchesBlockSearch(p.blok_rumah, pengurusSearch) : false) ||
        (p.no_wa || '').includes(q) ||
        (qNormPhone.length >= 4 && normalizePhoneNumber(p.no_wa).includes(qNormPhone))
      );
    });
  }, [resolvedPengurusList, pengurusSearch]);

  const effectiveWargaList = useMemo(() => {
    const base =
      Object.keys(optimisticStatusMap).length > 0
        ? wargaList.map((w) => {
            const ov = optimisticStatusMap[w.id];
            if (!ov) return w;
            return {
              ...w,
              status_hunian: ov.status_hunian,
              occupancy_status: ov.occupancy_status,
              nominal_iuran: ov.nominal_iuran ?? w.nominal_iuran,
            };
          })
        : wargaList;

    // Anti-Dobel: sembunyikan akun pengurus pada tab daftar Warga reguler
    // (tetap mempertahankan seluruh 109/117 unit di wargaList untuk Kas, Rekap, & LPJ)
    return base.filter((w) => {
      if (w.is_pengurus === true || w.is_active_pengurus === true) return false;
      if (w.bot_role === 'admin' || w.bot_role === 'bendahara') return false;
      const blokKey = canonicalizeBlokKey(w.blok_rumah);
      if (blokKey && pengurusBlokKeySet.has(blokKey)) return false;
      return true;
    });
  }, [wargaList, optimisticStatusMap, pengurusBlokKeySet]);

  const unitCounts = useMemo(() => {
    let aktif = 0;
    let kosong = 0;
    for (const w of effectiveWargaList) {
      if (resolveOccupancyStatus(w) === 'kosong') {
        kosong += 1;
      } else {
        aktif += 1;
      }
    }
    return {
      total: effectiveWargaList.length,
      aktif,
      kosong,
    };
  }, [effectiveWargaList]);

  const excludedPengurusUnitCount = Math.max(0, wargaList.length - effectiveWargaList.length);

  const rosterStats = useMemo(() => {
    const existingKeys = new Set(effectiveWargaList.map((w) => canonicalizeBlokKey(w.blok_rumah)));
    let alreadyRegistered = 0;
    let missingCount = 0;
    for (const seed of SEED_WARGA) {
      if (existingKeys.has(canonicalizeBlokKey(seed.blok_rumah))) {
        alreadyRegistered += 1;
      } else {
        missingCount += 1;
      }
    }
    const tetapCount = SEED_WARGA.filter((w) => w.status_hunian === 'Tetap').length;
    const kosongCount = SEED_WARGA.filter((w) => w.status_hunian === 'Kosong').length;
    return {
      total: SEED_WARGA.length,
      alreadyRegistered,
      missingCount,
      tetapCount,
      kosongCount,
    };
  }, [effectiveWargaList]);

  const filteredWarga = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qNormPhone = normalizePhoneNumber(search);
    return effectiveWargaList
      .filter((w) => {
        const occupancy = resolveOccupancyStatus(w);
        const matchOccupancy = occupancyFilter === 'all' || occupancy === occupancyFilter;
        const matchSearch =
          !q ||
          matchesBlockSearch(w.blok_rumah, search) ||
          w.nama_warga.toLowerCase().includes(q) ||
          w.no_wa.includes(q) ||
          (w.secondary_whatsapp || '').includes(q) ||
          (qNormPhone.length >= 4 &&
            (normalizePhoneNumber(w.no_wa).includes(qNormPhone) ||
              normalizePhoneNumber(w.secondary_whatsapp).includes(qNormPhone)));
        return matchOccupancy && matchSearch;
      })
      .sort((a, b) => compareBlokRumah(a.blok_rumah, b.blok_rumah));
  }, [effectiveWargaList, search, occupancyFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, occupancyFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredWarga.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedWarga = useMemo(
    () => filteredWarga.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredWarga, safePage]
  );

  // Validasi live duplikat nomor WA lintas unit & format nomor
  const waValidation = useMemo(() => {
    const normPrimary = normalizePhoneNumber(form.no_wa);
    const normSecondary = normalizePhoneNumber(form.secondary_whatsapp);

    if (form.no_wa.trim() && !isRealRegisteredPhone(normPrimary)) {
      return {
        error:
          'Format No. WhatsApp Utama belum valid. Masukkan nomor aktif (contoh: 0812xxxxxxxx / 62812xxxxxxxx).',
      };
    }

    if (form.secondary_whatsapp.trim() && !isRealRegisteredPhone(normSecondary)) {
      return {
        error:
          'Format No. WhatsApp Cadangan belum valid. Masukkan nomor aktif (contoh: 0857xxxxxxxx).',
      };
    }

    if (
      isRealRegisteredPhone(normPrimary) &&
      isRealRegisteredPhone(normSecondary) &&
      normPrimary === normSecondary
    ) {
      return {
        error: 'No. WhatsApp Utama dan No. WhatsApp Cadangan tidak boleh sama persis.',
      };
    }

    for (const w of wargaList) {
      if (form.id && w.id === form.id) continue;
      const otherPrimary = normalizePhoneNumber(w.no_wa);
      const otherSecondary = normalizePhoneNumber(w.secondary_whatsapp);

      if (
        isRealRegisteredPhone(normPrimary) &&
        ((isRealRegisteredPhone(otherPrimary) && otherPrimary === normPrimary) ||
          (isRealRegisteredPhone(otherSecondary) && otherSecondary === normPrimary))
      ) {
        return {
          error: `No. WA +${normPrimary} sudah terdaftar pada unit ${formatBlokRumah(w.blok_rumah) || w.blok_rumah} (${w.nama_warga}). Satu nomor WA tidak boleh dipakai untuk dua rumah berbeda.`,
        };
      }

      if (
        isRealRegisteredPhone(normSecondary) &&
        ((isRealRegisteredPhone(otherPrimary) && otherPrimary === normSecondary) ||
          (isRealRegisteredPhone(otherSecondary) && otherSecondary === normSecondary))
      ) {
        return {
          error: `No. WA Cadangan +${normSecondary} sudah terdaftar pada unit ${formatBlokRumah(w.blok_rumah) || w.blok_rumah} (${w.nama_warga}).`,
        };
      }
    }

    return { error: null };
  }, [form.id, form.no_wa, form.secondary_whatsapp, wargaList]);

  const openAddModal = () => {
    setForm({
      ...EMPTY_FORM,
      pin_akses: generateRandomPin(),
    });
    setModalOpen(true);
  };

  const openEditModal = (warga: Warga) => {
    setForm({
      id: warga.id,
      blok_rumah: normalizeBlockCode(warga.blok_rumah) || warga.blok_rumah,
      nama_warga: warga.nama_warga,
      no_wa: isRealRegisteredPhone(warga.no_wa) ? normalizePhoneNumber(warga.no_wa) : '',
      secondary_whatsapp: isRealRegisteredPhone(warga.secondary_whatsapp)
        ? normalizePhoneNumber(warga.secondary_whatsapp)
        : '',
      bot_role:
        warga.bot_role === 'admin' || warga.bot_role === 'bendahara' ? warga.bot_role : 'warga',
      status_hunian: warga.status_hunian,
      nominal_iuran: warga.nominal_iuran,
      pin_akses: warga.pin_akses,
      aktif: warga.aktif,
      is_exempt: Boolean(warga.is_exempt),
    });
    setModalOpen(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (waValidation.error) {
      onToast('error', waValidation.error);
      return;
    }

    const cleanBlok = normalizeBlockCode(form.blok_rumah) || form.blok_rumah.trim().toUpperCase();
    const fallbackKosongName =
      form.status_hunian === 'Kosong' && !form.nama_warga.trim()
        ? `UNIT KOSONG ${cleanBlok}`
        : form.nama_warga;

    const normalizedPayload: WargaFormState = {
      ...form,
      blok_rumah: cleanBlok,
      nama_warga: fallbackKosongName,
      no_wa: normalizePhoneNumber(form.no_wa),
      secondary_whatsapp: normalizePhoneNumber(form.secondary_whatsapp),
    };

    setSaving(true);
    try {
      const res = await saveWargaAdmin(session, normalizedPayload);
      if (res.error) {
        onToast('error', res.error);
      } else {
        onToast(
          'success',
          form.id
            ? `Data warga Blok ${formatBlokRumah(normalizedPayload.blok_rumah) || normalizedPayload.blok_rumah} berhasil diperbarui.`
            : `Warga baru Blok ${formatBlokRumah(normalizedPayload.blok_rumah) || normalizedPayload.blok_rumah} berhasil ditambahkan.`
        );
        setModalOpen(false);
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleQuickToggleOccupancy = async (warga: Warga) => {
    if (!canManageFull || togglingId) return;
    const currentOccupancy = resolveOccupancyStatus(warga);
    const nextOccupancy: OccupancyStatus = currentOccupancy === 'kosong' ? 'aktif' : 'kosong';
    const nextStatusHunian: StatusHunian =
      nextOccupancy === 'kosong'
        ? 'Kosong'
        : warga.status_hunian === 'Kontrak'
          ? 'Kontrak'
          : 'Tetap';

    setTogglingId(warga.id);
    setOptimisticStatusMap((prev) => ({
      ...prev,
      [warga.id]: {
        status_hunian: nextStatusHunian,
        occupancy_status: nextOccupancy,
        nominal_iuran:
          nextOccupancy === 'aktif' && (!warga.nominal_iuran || warga.nominal_iuran <= 0)
            ? NOMINAL_IPL_STANDAR
            : warga.nominal_iuran,
      },
    }));

    try {
      const res = await toggleWargaOccupancyAdmin(session, warga, nextOccupancy);
      if (res.error || !res.data) {
        setOptimisticStatusMap((prev) => {
          const copy = { ...prev };
          delete copy[warga.id];
          return copy;
        });
        onToast('error', res.error || 'Gagal memperbarui status hunian unit.');
      } else {
        const displayBlok = formatBlokRumah(warga.blok_rumah) || warga.blok_rumah;
        onToast(
          'success',
          nextOccupancy === 'kosong'
            ? `Unit ${displayBlok} ditandai Rumah Kosong (riwayat IPL tetap tersimpan).`
            : `Unit ${displayBlok} diaktifkan sebagai Dihuni / Aktif.`
        );
        await onRefresh();
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleResetPin = async (warga: Warga) => {
    const res = await resetPinWargaAdmin(session, warga);
    if (res.error || !res.data) {
      onToast('error', res.error || 'Gagal mereset PIN warga.');
    } else {
      onToast(
        'success',
        `PIN baru untuk ${formatBlokRumah(warga.blok_rumah) || warga.blok_rumah} (${warga.nama_warga}): ${res.data.pin_akses}`
      );
      await onRefresh();
    }
  };

  const handleCopyLoginInfo = async (warga: Warga) => {
    const message = buildWargaAccessWaMessage(warga);
    const ok = await copyToClipboard(message);
    if (ok) {
      setCopiedId(warga.id);
      onToast(
        'success',
        `Template WA akses & PIN Blok ${formatBlokRumah(warga.blok_rumah) || warga.blok_rumah} (e-card-ipl.vercel.app) berhasil disalin.`
      );
      setTimeout(() => setCopiedId(null), 2000);
    } else {
      onToast('error', 'Gagal menyalin info login.');
    }
  };

  const handleSendBotActivationGateway = async (warga: Warga) => {
    if (!botConfig) return;
    setActivatingId(warga.id);
    try {
      const res = await sendWargaBotActivationWaAdmin(session, botConfig, warga);
      if (res.error || !res.data) {
        onToast('error', res.error || 'Gagal mengirim info aktivasi Bot WA.');
      } else {
        onToast('success', res.data.message);
        await onRefresh();
      }
    } finally {
      setActivatingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingWarga) return;
    setDeletingWarga(true);
    try {
      const res = await deleteWargaAdmin(session, deleteTarget);
      if (res.error) {
        onToast('error', res.error);
      } else {
        onToast('info', `Data unit ${formatBlokRumah(deleteTarget.blok_rumah) || deleteTarget.blok_rumah} berhasil dihapus.`);
        setDeleteTarget(null);
        await onRefresh();
      }
    } finally {
      setDeletingWarga(false);
    }
  };

  const handleBulkImportMaster = async () => {
    setImportingMaster(true);
    try {
      const res = await importMasterWargaToDatabase(session, {
        syncExisting: canManageFull && syncExistingNames,
      });
      if (res.error || !res.data) {
        onToast('error', res.error || 'Gagal mengimpor data warga ke database.');
      } else {
        const { insertedCount, updatedCount, skippedCount } = res.data;
        if (insertedCount === 0 && updatedCount === 0) {
          onToast(
            'info',
            `Seluruh ${res.data.totalRoster} unit warga Saung Kebun sudah tersimpan di database.`
          );
        } else {
          onToast(
            'success',
            `Berhasil menyimpan ke database: ${insertedCount} unit baru ditambahkan` +
              (updatedCount > 0 ? `, ${updatedCount} unit diperbarui` : '') +
              (skippedCount > 0 ? `, ${skippedCount} sudah ada.` : '.')
          );
        }
        setImportModalOpen(false);
        await onRefresh();
      }
    } finally {
      setImportingMaster(false);
    }
  };

  const initializeHandoverDefaultsForWarga = (original: PengurusLingkunganRecord | null) => {
    setHandoverNote('');
    if (!original || isWargaJabatanOrPermission(original.jabatan, original.permission)) {
      setHandoverMode('none');
      setHandoverSuccessorUsername('');
      setHandoverTransferPermission('add_only');
      return;
    }
    const targetUname = original.username.trim().toLowerCase();
    const otherActiveFullCount = resolvedPengurusList.filter(
      (p) =>
        p.username.trim().toLowerCase() !== targetUname &&
        isActiveFullAccessPengurus(p)
    ).length;
    const isSoleFull = isActiveFullAccessPengurus(original) && otherActiveFullCount === 0;
    const candidates = resolvedPengurusList.filter(
      (p) =>
        p.aktif &&
        !isWargaJabatanOrPermission(p.jabatan, p.permission) &&
        p.username.trim().toLowerCase() !== targetUname
    );

    const defaultPerm: 'full' | 'add_only' =
      original.permission === 'full' ? 'full' : 'add_only';
    setHandoverTransferPermission(defaultPerm);

    if (isSoleFull) {
      setHandoverMode('transfer');
      setHandoverSuccessorUsername(candidates[0]?.username || '');
    } else {
      setHandoverMode('none');
      setHandoverSuccessorUsername(candidates[0]?.username || '');
    }
  };

  const openAddPengurusModal = () => {
    if (!canManageFull) {
      onToast('error', 'Hanya pengurus aktif dengan Akses Penuh Keuangan & Master yang dapat menambah pengurus.');
      return;
    }
    setEditingOriginalPengurus(null);
    setPengurusFormError(null);
    setWargaDemotionConfirmOpen(false);
    setHandoverMode('none');
    setHandoverSuccessorUsername('');
    setHandoverTransferPermission('add_only');
    setHandoverNote('');
    setPreviousNonWargaJabatan('Humas');
    setPengurusForm({
      ...EMPTY_PENGURUS_FORM,
      pin_akses: generateRandomPin(),
    });
    setPengurusModalOpen(true);
  };

  const openEditPengurusModal = (p: PengurusLingkunganRecord) => {
    if (!canManageFull) {
      onToast('error', 'Hanya pengurus aktif dengan Akses Penuh Keuangan & Master yang dapat mengubah data pengurus.');
      return;
    }
    const isWargaStatus = isWargaJabatanOrPermission(p.jabatan, p.permission);
    setEditingOriginalPengurus(p);
    setPengurusFormError(null);
    setWargaDemotionConfirmOpen(false);
    setHandoverMode('none');
    setHandoverSuccessorUsername('');
    setHandoverTransferPermission(p.permission === 'full' ? 'full' : 'add_only');
    setHandoverNote('');
    setPreviousNonWargaJabatan(isWargaStatus ? 'Humas' : p.jabatan || 'Humas');
    setPengurusForm({
      id: p.id,
      nama: p.nama,
      jabatan: isWargaStatus ? 'Warga' : p.jabatan,
      username: p.username,
      blok_rumah: p.blok_rumah || '',
      no_wa: isRealRegisteredPhone(p.no_wa) ? normalizePhoneNumber(p.no_wa) : '',
      pin_akses: /^\d{6}$/.test(p.pin_akses) ? p.pin_akses : generateRandomPin(),
      permission: isWargaStatus ? 'warga' : p.permission,
      aktif: isWargaStatus ? false : p.aktif,
    });
    setPengurusModalOpen(true);
  };

  const handleJabatanChange = (nextJabatan: string) => {
    setPengurusFormError(null);
    if (nextJabatan === 'Warga') {
      const wasAlreadyWarga = isWargaJabatanOrPermission(pengurusForm.jabatan, pengurusForm.permission);
      if (pengurusForm.jabatan && pengurusForm.jabatan !== 'Warga') {
        setPreviousNonWargaJabatan(pengurusForm.jabatan);
      }
      if (!wasAlreadyWarga) {
        initializeHandoverDefaultsForWarga(editingOriginalPengurus);
      }
      setPengurusForm((prev) => ({
        ...prev,
        jabatan: 'Warga',
        permission: 'warga',
        aktif: false,
      }));
      return;
    }

    setPreviousNonWargaJabatan(nextJabatan);
    setPengurusForm((prev) => {
      const wasWarga = isWargaJabatanOrPermission(prev.jabatan, prev.permission);
      return {
        ...prev,
        jabatan: nextJabatan,
        // Lepas ketergantungan Bendahara: pertahankan hak akses saat ini (atau kembali ke Monitor jika sebelumnya Warga)
        permission: wasWarga ? 'add_only' : prev.permission,
        aktif: wasWarga ? true : prev.aktif,
      };
    });
  };

  const handlePermissionChange = (nextPermission: AdminPermission) => {
    setPengurusFormError(null);
    if (nextPermission === 'warga') {
      const wasAlreadyWarga = isWargaJabatanOrPermission(pengurusForm.jabatan, pengurusForm.permission);
      if (pengurusForm.jabatan && pengurusForm.jabatan !== 'Warga') {
        setPreviousNonWargaJabatan(pengurusForm.jabatan);
      }
      if (!wasAlreadyWarga) {
        initializeHandoverDefaultsForWarga(editingOriginalPengurus);
      }
      setPengurusForm((prev) => ({
        ...prev,
        jabatan: 'Warga',
        permission: 'warga',
        aktif: false,
      }));
      return;
    }

    setPengurusForm((prev) => {
      const wasWarga = isWargaJabatanOrPermission(prev.jabatan, prev.permission);
      return {
        ...prev,
        jabatan: wasWarga ? previousNonWargaJabatan || 'Humas' : prev.jabatan,
        permission: nextPermission,
        aktif: wasWarga ? true : prev.aktif,
      };
    });
  };

  const validatePengurusBeforeSave = (): string | null => {
    if (!canManageFull) {
      return 'Hanya pengurus aktif dengan Akses Penuh Keuangan & Master yang dapat mengelola jabatan & hak akses.';
    }
    if (
      isSuperAdminRoleString(pengurusForm.jabatan) ||
      isSuperAdminRoleString(pengurusForm.username) ||
      isSuperAdminRoleString(pengurusForm.nama)
    ) {
      return 'Peran Superadmin berada di luar struktur kepengurusan lingkungan dan tidak dapat ditetapkan melalui menu ini.';
    }

    const isTargetWarga = isWargaJabatanOrPermission(pengurusForm.jabatan, pengurusForm.permission);
    const normalizedJabatan = isTargetWarga ? 'Warga' : pengurusForm.jabatan.trim();
    const normalizedPermission: AdminPermission = isTargetWarga ? 'warga' : pengurusForm.permission;
    const normalizedAktif = isTargetWarga ? false : Boolean(pengurusForm.aktif);
    const targetUsernameKey = pengurusForm.username.trim().toLowerCase();

    const shouldTransferHandover =
      isTargetWarga && wasOriginalPengurusWithAccess && handoverMode === 'transfer';

    if (isTargetWarga && isSoleActiveFullAccessTarget) {
      if (handoverSuccessorCandidates.length === 0) {
        return 'Akun ini adalah satu-satunya pemegang "Akses Penuh Keuangan & Master" dan belum ada pengurus aktif lain sebagai pengganti. Tambahkan atau aktifkan pengurus lain terlebih dahulu.';
      }
      if (!shouldTransferHandover || !selectedHandoverSuccessor) {
        return 'Akun ini adalah satu-satunya pemegang "Akses Penuh Keuangan & Master". Wajib pilih pengurus aktif pengganti pada bagian "Serah Terima / Alih Akses" sebelum mengubah status ke Warga.';
      }
    }

    if (shouldTransferHandover && !selectedHandoverSuccessor) {
      return 'Pilih pengurus aktif pengganti untuk menerima alih hak akses, atau pilih opsi tidak dialihkan langsung.';
    }

    const effectiveTransferPerm: 'full' | 'add_only' = isSoleActiveFullAccessTarget
      ? 'full'
      : handoverTransferPermission;

    const simulatedList = resolvedPengurusList.map((item) => {
      const isMatch =
        (pengurusForm.id && item.id === pengurusForm.id) ||
        item.username.toLowerCase() === targetUsernameKey;
      if (isMatch) {
        return {
          ...item,
          jabatan: normalizedJabatan,
          permission: normalizedPermission,
          aktif: normalizedAktif,
        };
      }
      if (
        shouldTransferHandover &&
        selectedHandoverSuccessor &&
        item.username.toLowerCase() === selectedHandoverSuccessor.username.toLowerCase()
      ) {
        return {
          ...item,
          permission: item.permission === 'full' ? 'full' : effectiveTransferPerm,
          aktif: true,
        };
      }
      return item;
    });

    const existsInList = resolvedPengurusList.some(
      (item) =>
        (pengurusForm.id && item.id === pengurusForm.id) ||
        item.username.toLowerCase() === targetUsernameKey
    );

    if (!existsInList) {
      simulatedList.push({
        id: pengurusForm.id || `new-${targetUsernameKey}`,
        nama: pengurusForm.nama.trim(),
        jabatan: normalizedJabatan,
        username: targetUsernameKey,
        blok_rumah: pengurusForm.blok_rumah.trim() || null,
        no_wa: pengurusForm.no_wa.trim(),
        pin_akses: pengurusForm.pin_akses,
        permission: normalizedPermission,
        aktif: normalizedAktif,
      });
    }

    const remainingActiveFullCount = simulatedList.filter((item) =>
      isActiveFullAccessPengurus(item)
    ).length;

    if (remainingActiveFullCount < 1) {
      return 'Minimal 1 pengurus aktif harus tetap memegang "Akses Penuh Keuangan & Master". Pilih pengurus pengganti pada Serah Terima / Alih Akses atau berikan Akses Penuh ke pengurus lain terlebih dahulu.';
    }

    return null;
  };

  const executeSavePengurus = async () => {
    if (savingPengurus) return;
    const validationError = validatePengurusBeforeSave();
    if (validationError) {
      setPengurusFormError(validationError);
      setWargaDemotionConfirmOpen(false);
      onToast('error', validationError);
      return;
    }

    const isTargetWarga = isWargaJabatanOrPermission(pengurusForm.jabatan, pengurusForm.permission);
    const shouldTransferHandover =
      isTargetWarga &&
      wasOriginalPengurusWithAccess &&
      handoverMode === 'transfer' &&
      Boolean(selectedHandoverSuccessor);
    const effectiveTransferPerm: 'full' | 'add_only' = isSoleActiveFullAccessTarget
      ? 'full'
      : handoverTransferPermission;

    setSavingPengurus(true);
    setPengurusFormError(null);
    try {
      const res = await savePengurusLingkunganAdmin(session, {
        id: pengurusForm.id,
        nama: pengurusForm.nama,
        jabatan: isTargetWarga ? 'Warga' : pengurusForm.jabatan,
        username: pengurusForm.username,
        blok_rumah: pengurusForm.blok_rumah.trim() || null,
        no_wa: pengurusForm.no_wa.trim() ? normalizePhoneNumber(pengurusForm.no_wa) : '',
        pin_akses: pengurusForm.pin_akses,
        permission: isTargetWarga ? 'warga' : pengurusForm.permission,
        aktif: isTargetWarga ? false : pengurusForm.aktif,
        handover:
          shouldTransferHandover && selectedHandoverSuccessor
            ? {
                successorUsername: selectedHandoverSuccessor.username,
                transferPermission: effectiveTransferPerm,
                note: handoverNote.trim() || undefined,
              }
            : undefined,
      });
      if (res.error || !res.data) {
        const errMsg = res.error || 'Gagal menyimpan data Pengurus Lingkungan.';
        setPengurusFormError(errMsg);
        setWargaDemotionConfirmOpen(false);
        onToast('error', errMsg);
      } else {
        const transferredLabel =
          effectiveTransferPerm === 'full'
            ? 'Akses Penuh Keuangan & Master'
            : 'Monitor & Pengesahan Ketua';
        onToast(
          'success',
          isTargetWarga
            ? shouldTransferHandover && selectedHandoverSuccessor
              ? `Serah terima selesai: ${transferredLabel} dialihkan ke ${selectedHandoverSuccessor.nama} (${selectedHandoverSuccessor.jabatan}), dan ${res.data.nama} diubah ke status Warga.`
              : `${res.data.nama} diubah ke status Warga. Akses Portal Pengurus dicabut dan data warga tetap aman.`
            : pengurusForm.id
              ? `Data pengurus ${res.data.nama} (${res.data.jabatan}) berhasil diperbarui.`
              : `Pengurus baru ${res.data.nama} (${res.data.jabatan}) berhasil ditambahkan.`
        );
        setWargaDemotionConfirmOpen(false);
        setPengurusModalOpen(false);
        await onRefresh();
      }
    } finally {
      setSavingPengurus(false);
    }
  };

  const handleSubmitPengurusForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPengurus) return;

    const validationError = validatePengurusBeforeSave();
    if (validationError) {
      setPengurusFormError(validationError);
      onToast('error', validationError);
      return;
    }

    const isTargetWarga = isWargaJabatanOrPermission(pengurusForm.jabatan, pengurusForm.permission);
    if (isTargetWarga && !wargaDemotionConfirmOpen) {
      setWargaDemotionConfirmOpen(true);
      return;
    }

    await executeSavePengurus();
  };

  const handleResetPinPengurus = async (p: PengurusLingkunganRecord) => {
    const res = await resetPinPengurusAdmin(session, p);
    if (res.error || !res.data) {
      onToast('error', res.error || 'Gagal mereset PIN pengurus.');
    } else {
      onToast(
        'success',
        `PIN baru untuk ${p.nama} (${p.jabatan}): ${res.data.pin_akses}`
      );
      await onRefresh();
    }
  };

  const handleCopyPengurusInfo = async (p: PengurusLingkunganRecord) => {
    const ok = await copyToClipboard(buildPengurusPinWaMessage(p));
    if (ok) {
      setCopiedPengurusId(p.id);
      onToast('success', `Info login & PIN pengurus ${p.nama} berhasil disalin.`);
      setTimeout(() => setCopiedPengurusId(null), 2000);
    } else {
      onToast('error', 'Gagal menyalin info login pengurus.');
    }
  };

  const handleConfirmDeletePengurus = async () => {
    if (!deletePengurusTarget || deletingPengurus) return;
    setDeletingPengurus(true);
    try {
      const res = await deletePengurusLingkunganAdmin(session, deletePengurusTarget);
      if (res.error) {
        onToast('error', res.error);
      } else {
        onToast('info', `Akun pengurus ${deletePengurusTarget.nama} telah dinonaktifkan/dihapus.`);
        setDeletePengurusTarget(null);
        await onRefresh();
      }
    } finally {
      setDeletingPengurus(false);
    }
  };

  return (
    <div className="w-full max-w-none min-w-0 flex flex-col gap-3 pb-28 md:pb-24 lg:pb-0 lg:flex-1 lg:min-h-0">
      {/* Segmented Tab Pemisahan Akun: Warga Reguler vs Pengurus Lingkungan (Anti-Dobel) */}
      <div className="shrink-0 glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-2xl sm:rounded-3xl p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 w-full max-w-none min-w-0">
        <div className="grid grid-cols-2 sm:inline-flex items-center gap-1.5 p-1 rounded-2xl bg-[#F6F3EA] border border-[#E6E2D6]">
          <button
            type="button"
            onClick={() => setActiveSubTab('warga')}
            className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'warga'
                ? 'bg-[#2B3F29] text-[#FFFDF8] shadow-sm'
                : 'text-[#4B5549] hover:text-[#1F2A1E]'
            }`}
          >
            <Home className="w-3.5 h-3.5 shrink-0" />
            <span>Warga</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums ${
                activeSubTab === 'warga'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#E5EEE3] text-[#243825]'
              }`}
            >
              {unitCounts.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('pengurus')}
            className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'pengurus'
                ? 'bg-[#2B3F29] text-[#FFFDF8] shadow-sm'
                : 'text-[#4B5549] hover:text-[#1F2A1E]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Pengurus</span>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums ${
                activeSubTab === 'pengurus'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#E5EEE3] text-[#243825]'
              }`}
            >
              {resolvedPengurusList.filter((p) => p.aktif && !isWargaJabatanOrPermission(p.jabatan, p.permission)).length}
            </span>
          </button>
        </div>

        <p className="text-[11px] text-[#5F665D] px-2 leading-snug">
          {activeSubTab === 'warga'
            ? excludedPengurusUnitCount > 0
              ? `${excludedPengurusUnitCount} akun unit Pengurus dipisahkan ke tab Pengurus (tetap terhitung dalam ${wargaList.length} total unit IPL).`
              : `Menampilkan akun warga reguler (total unit IPL tetap ${wargaList.length} unit).`
            : 'Kelola kepengurusan lingkungan secara mandiri (Pembina, Ketua, Bendahara, Sekretaris, Humas, Seksi Olahraga & Keamanan).'}
        </p>
      </div>

      {activeSubTab === 'warga' ? (
        <>
      {/* Toolbar Pencarian & Tombol Aksi */}
      <div className="shrink-0 relative z-10 glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-2xl sm:rounded-3xl p-3 lg:px-4 lg:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3 w-full max-w-none min-w-0">
        <div className="relative w-full lg:flex-1 lg:max-w-md min-w-0">
          <Search className="w-4 h-4 text-[#6B7168] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari blok, nama warga, atau WA..."
            className="w-full min-h-[40px] sm:min-h-[42px] rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/55 pl-10 pr-3.5 text-sm text-[#1F2A1E] placeholder:text-[#6B7168] focus:bg-[#FFFDF8] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/15"
          />
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              setSyncExistingNames(false);
              setImportModalOpen(true);
            }}
            className="min-h-[38px] sm:min-h-[40px] px-3 py-1.5 sm:px-4 rounded-full border border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d5e5d2] text-[#243825] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 sm:gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-xs min-w-0"
          >
            <Database className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">
              Import 109 Warga
              {rosterStats.missingCount > 0 ? ` (+${rosterStats.missingCount})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="min-h-[38px] sm:min-h-[40px] px-3 py-1.5 sm:px-4 rounded-full bg-[#2B3F29] hover:bg-[#243825] text-[#FFFDF8] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 sm:gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-sm min-w-0"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">Tambah Warga Baru</span>
          </button>
        </div>
      </div>

      {/* Bar Filter Status Hunian & Counter Unit Real-Time */}
      <div className="shrink-0 glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-2xl sm:rounded-3xl p-2.5 sm:p-3 space-y-2 w-full max-w-none min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOccupancyFilter('all')}
            className={`min-h-[34px] sm:min-h-[38px] px-3 py-1.5 sm:px-4 rounded-full border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
              occupancyFilter === 'all'
                ? 'bg-[#2B3F29] text-[#FFFDF8] border-[#2B3F29] shadow-sm'
                : 'bg-[#FFFDF8] text-[#4B5549] border-[#E6E2D6] hover:bg-[#F6F3EA]'
            }`}
          >
            <Home className="w-3.5 h-3.5 shrink-0" />
            <span>Semua Unit ({unitCounts.total})</span>
          </button>

          <button
            type="button"
            onClick={() => setOccupancyFilter('aktif')}
            className={`min-h-[34px] sm:min-h-[38px] px-3 py-1.5 sm:px-4 rounded-full border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
              occupancyFilter === 'aktif'
                ? 'bg-[#2B3F29] text-[#FFFDF8] border-[#2B3F29] shadow-sm'
                : 'bg-[#E5EEE3] text-[#243825] border-[#C6D2BF] hover:bg-[#d7e6d4]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${
                occupancyFilter === 'aktif' ? 'bg-[#FFFDF8]' : 'bg-[#2B3F29]'
              }`}
            />
            <span>Dihuni / Aktif ({unitCounts.aktif})</span>
          </button>

          <button
            type="button"
            onClick={() => setOccupancyFilter('kosong')}
            className={`min-h-[34px] sm:min-h-[38px] px-3 py-1.5 sm:px-4 rounded-full border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
              occupancyFilter === 'kosong'
                ? 'bg-[#9C6514] text-white border-[#9C6514] shadow-sm'
                : 'bg-[#F2D8A7]/80 text-[#3F2C0D] border-[#DFC089] hover:bg-[#F2D8A7]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${
                occupancyFilter === 'kosong' ? 'bg-white' : 'bg-[#9C6514]'
              }`}
            />
            <span>Rumah Kosong ({unitCounts.kosong})</span>
          </button>
        </div>

        {search.trim() !== '' && (
          <p className="text-[11px] text-[#6B7168] px-1 tabular-nums">
            Menampilkan <span className="font-semibold text-[#1F2A1E]">{filteredWarga.length}</span>{' '}
            unit yang cocok dengan pencarian &ldquo;{search.trim()}&rdquo; pada tab ini.
          </p>
        )}
      </div>

      {!canManageFull && (
        <div className="rounded-2xl bg-[#E5EEE3]/70 border border-[#C6D2BF] px-3.5 py-2.5 sm:px-4 sm:py-3 text-xs text-[#243825]">
          <span className="font-semibold text-[#243825]">
            Hak Akses {session.jabatan || 'Pengurus'}:
          </span>{' '}
          Anda dapat menambahkan data warga baru dan menyalin info login warga. Pengubahan data
          (Edit), Reset PIN, Hapus unit, ubah status hunian cepat, dan fitur Bot WA hanya tersedia
          untuk akun <span className="font-semibold">Bendahara</span>.
        </div>
      )}

      {/* Mobile Card List (< 768px) agar pas di layar HP tanpa overflow */}
      <div className="md:hidden space-y-3 w-full max-w-full min-w-0">
        {pagedWarga.length === 0 ? (
          <div className="glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-3xl p-6 text-center text-sm text-[#6B7168]">
            Tidak ada unit rumah yang cocok dengan filter pencarian.
          </div>
        ) : (
          pagedWarga.map((w) => {
            const occupancy = resolveOccupancyStatus(w);
            const isKosong = occupancy === 'kosong';
            const hasPrimaryWa = isRealRegisteredPhone(w.no_wa);
            const hasSecondaryWa = isRealRegisteredPhone(w.secondary_whatsapp);
            const hasAnyRealWa = hasPrimaryWa || hasSecondaryWa;
            const primaryLinkNumber = hasPrimaryWa
              ? normalizePhoneNumber(w.no_wa)
              : hasSecondaryWa
                ? normalizePhoneNumber(w.secondary_whatsapp)
                : '';
            const isPrivilegedBot = w.bot_role === 'admin' || w.bot_role === 'bendahara';

            return (
              <article
                key={w.id}
                className="glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-3xl p-3.5 w-full max-w-full min-w-0 space-y-2.5 overflow-hidden"
              >
                {/* Baris Atas: Kiri (Badge Blok + Nama Warga) | Kanan (Badge Status Hunian + Iuran Wajib) */}
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <UserAvatar
                      name={w.nama_warga}
                      src={
                        w.avatar_url ||
                        avatarMap[buildAvatarKey('warga', w.blok_rumah)] ||
                        null
                      }
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#E5EEE3] border border-[#C6D2BF] font-mono font-bold text-xs text-[#243825] whitespace-nowrap">
                          {formatBlokRumah(w.blok_rumah) || w.blok_rumah}
                        </span>
                        {isPrivilegedBot && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#243825] text-[#FFFDF8] text-[10px] font-semibold whitespace-nowrap">
                            <ShieldCheck className="w-2.5 h-2.5 text-[#E5EEE3] shrink-0" />
                            {w.bot_role === 'bendahara' ? 'Bendahara Bot' : 'Pengurus Bot'}
                          </span>
                        )}
                        {!w.aktif && (
                          <span className="text-[10px] font-semibold text-[#C87058] whitespace-nowrap">
                            Nonaktif
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-[#1F2A1E] leading-snug line-clamp-2 mt-1 break-words">
                        {w.nama_warga}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 flex flex-col items-end gap-1 text-right">
                    {isKosong ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F2D8A7]/75 border border-[#DFC089] text-[#3F2C0D] text-[11px] font-semibold whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#9C6514] shrink-0" />
                        Kosong
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E5EEE3] border border-[#C6D2BF] text-[#243825] text-[11px] font-semibold whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#2B3F29] shrink-0" />
                        Dihuni{w.status_hunian === 'Kontrak' ? ' · Kontrak' : ''}
                      </span>
                    )}
                    {w.is_exempt && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 border border-slate-300 text-slate-600 text-[10px] font-semibold whitespace-nowrap">
                        Bebas Iuran
                      </span>
                    )}
                    <p className="font-mono text-xs font-bold text-[#1F2A1E] tabular-nums whitespace-nowrap">
                      {formatRupiah(w.nominal_iuran)}
                    </p>
                  </div>
                </div>

                {/* Baris Tengah: 2 Kotak Hangat Sejajar (No. WhatsApp & PIN) */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-[#F6F3EA] border border-[#E6E2D6] px-2.5 py-2 min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#6B7168]">
                      No. WhatsApp
                    </p>
                    <p
                      className={`font-mono text-xs font-semibold truncate tabular-nums mt-0.5 ${
                        hasAnyRealWa ? 'text-[#1F2A1E]' : 'text-[#8E948A] font-sans font-medium'
                      }`}
                    >
                      {hasAnyRealWa ? formatPhoneDisplay(primaryLinkNumber) : 'Belum Ada WA'}
                    </p>
                    {hasSecondaryWa && hasPrimaryWa && (
                      <p className="font-mono text-[10px] text-[#6B7168] truncate tabular-nums">
                        +{formatPhoneDisplay(w.secondary_whatsapp)}
                      </p>
                    )}
                  </div>

                  <div className="rounded-xl bg-[#F6F3EA] border border-[#E6E2D6] px-2.5 py-2 min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#6B7168]">
                      PIN (6 Digit)
                    </p>
                    <p className="font-mono text-xs font-bold text-[#243825] tracking-wider tabular-nums mt-0.5">
                      {w.pin_akses}
                    </p>
                  </div>
                </div>

                {/* Baris Kelola Cepat (Toggle Status, Edit, Hapus sesuai hak akses) */}
                {canManageFull && (
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <button
                      type="button"
                      disabled={togglingId === w.id}
                      onClick={() => void handleQuickToggleOccupancy(w)}
                      className={`min-h-[30px] px-2.5 py-1 rounded-xl border font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                        isKosong
                          ? 'border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d7e6d4] text-[#243825]'
                          : 'border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F2D8A7]/50 hover:border-[#DFC089] text-[#4B5549] hover:text-[#3F2C0D]'
                      }`}
                    >
                      {togglingId === w.id ? (
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      ) : (
                        <ArrowLeftRight className="w-3 h-3 shrink-0" />
                      )}
                      <span>{isKosong ? 'Aktifkan Unit' : 'Tandai Kosong'}</span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(w)}
                        className="min-h-[30px] px-2.5 py-1 rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] font-semibold text-[#1F2A1E] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Pencil className="w-3 h-3 shrink-0" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(w)}
                        aria-label={`Hapus ${formatBlokRumah(w.blok_rumah) || w.blok_rumah}`}
                        className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded-xl border border-[#E5B8AC] bg-[#FFFDF8] hover:bg-[#FDF2EF] text-[#C87058] cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Baris Bawah: 4 Tombol Aksi (Grid 2 Kolom Kompak) */}
                <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-[#E6E2D6]">
                  {canManageFull && (
                    <button
                      type="button"
                      onClick={() => void handleResetPin(w)}
                      className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-xs font-semibold text-[#1F2A1E] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span>Reset PIN</span>
                    </button>
                  )}

                  {canAccessBotWa &&
                    (!hasAnyRealWa ? (
                      <button
                        type="button"
                        disabled
                        title="Daftarkan nomor WA warga terlebih dahulu untuk mengaktifkan Bot"
                        className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#E6E2D6] bg-[#F6F3EA] text-[#8E948A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-not-allowed whitespace-nowrap"
                      >
                        <Bot className="w-3.5 h-3.5 shrink-0" />
                        <span>Aktivasi Bot</span>
                      </button>
                    ) : hasGatewayToken ? (
                      <button
                        type="button"
                        disabled={activatingId === w.id}
                        onClick={() => void handleSendBotActivationGateway(w)}
                        className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d7e6d4] disabled:opacity-60 text-xs font-semibold text-[#243825] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {activatingId === w.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        ) : (
                          <Bot className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>Aktivasi Bot</span>
                      </button>
                    ) : (
                      <a
                        href={buildWhatsAppLink(
                          primaryLinkNumber,
                          buildWargaBotActivationMessage(w)
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d7e6d4] text-xs font-semibold text-[#243825] inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Bot className="w-3.5 h-3.5 shrink-0" />
                        <span>Aktivasi Bot</span>
                      </a>
                    ))}

                  {hasAnyRealWa ? (
                    <a
                      href={buildWhatsAppLink(primaryLinkNumber, buildWargaAccessWaMessage(w))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[34px] py-1.5 px-2.5 rounded-xl bg-[#2B3F29] hover:bg-[#243825] text-xs font-semibold text-[#FFFDF8] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Kirim WA</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCopyLoginInfo(w)}
                      className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-xs font-semibold text-[#4B5549] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Kirim WA</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCopyLoginInfo(w)}
                    className="min-h-[34px] py-1.5 px-2.5 rounded-xl bg-[#E5EEE3] hover:bg-[#d7e6d4] border border-[#C6D2BF] text-xs font-semibold text-[#243825] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {copiedId === w.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Daftar / Tabel Master Data Warga (Desktop & Tablet >= md) */}
      <section className="hidden md:flex md:flex-col flex-1 min-h-0 w-full min-w-0">
        <div className="saung-table-scroll flex-1 min-h-0 md:max-h-[calc(100vh-360px)] lg:max-h-none md:min-h-[300px] lg:min-h-[200px] w-full overflow-y-auto overflow-x-auto overscroll-contain rounded-2xl border border-[#E6E2D6] bg-[#FFFDF8] shadow-sm">
          <table className="w-full table-auto text-left border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-[#E5EEE3] text-[#243825] shadow-[0_1px_0_#C6D2BF]">
              <tr className="border-b border-[#C6D2BF] bg-[#E5EEE3] text-xs font-semibold text-[#243825]">
                <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap align-middle">
                  Blok
                </th>
                <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap align-middle">
                  Nama Warga
                </th>
                <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap align-middle">
                  No. WhatsApp
                </th>
                <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap align-middle">
                  Status Hunian
                </th>
                <th className="bg-[#E5EEE3] px-3 py-2.5 text-right whitespace-nowrap align-middle">
                  Iuran Wajib
                </th>
                <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap align-middle">
                  PIN
                </th>
                <th className="bg-[#E5EEE3] px-3 py-2.5 text-right whitespace-nowrap align-middle">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6E2D6] text-sm">
              {pagedWarga.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-[#6E786D]">
                    Tidak ada unit rumah yang cocok dengan filter pencarian.
                  </td>
                </tr>
              ) : (
                pagedWarga.map((w) => {
                  const occupancy = resolveOccupancyStatus(w);
                  const isKosong = occupancy === 'kosong';
                  const hasPrimaryWa = isRealRegisteredPhone(w.no_wa);
                  const hasSecondaryWa = isRealRegisteredPhone(w.secondary_whatsapp);
                  const hasAnyRealWa = hasPrimaryWa || hasSecondaryWa;
                  const primaryLinkNumber = hasPrimaryWa
                    ? normalizePhoneNumber(w.no_wa)
                    : hasSecondaryWa
                      ? normalizePhoneNumber(w.secondary_whatsapp)
                      : '';
                  const isPrivilegedBot = w.bot_role === 'admin' || w.bot_role === 'bendahara';

                  return (
                    <tr
                      key={w.id}
                      className="group bg-[#FFFDF8] hover:bg-[#F6F3EA]/80 transition-colors"
                    >
                      <td className="px-3 py-2.5 font-mono font-bold text-[#1B271B] whitespace-nowrap align-middle">
                        {formatBlokRumah(w.blok_rumah) || w.blok_rumah}
                      </td>
                      <td className="px-3 py-2.5 min-w-[140px] max-w-[220px] whitespace-normal align-middle">
                        <div className="flex items-center gap-2">
                          <UserAvatar
                            name={w.nama_warga}
                            src={
                              w.avatar_url ||
                              avatarMap[buildAvatarKey('warga', w.blok_rumah)] ||
                              null
                            }
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1">
                              <p className="font-semibold text-[#1B271B] leading-snug line-clamp-2">
                                {w.nama_warga}
                              </p>
                              {isPrivilegedBot && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#243825] text-[#FFFDF8] text-[10px] font-semibold whitespace-nowrap">
                                  <ShieldCheck className="w-3 h-3 text-[#E5EEE3] shrink-0" />
                                  {w.bot_role === 'bendahara' ? 'Bendahara Bot' : 'Pengurus Bot'}
                                </span>
                              )}
                            </div>
                            {!w.aktif && (
                              <span className="text-[11px] font-semibold text-[#C87058]">Nonaktif</span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap align-middle">
                        {hasAnyRealWa ? (
                          <div className="flex flex-col items-start gap-1">
                            {hasPrimaryWa && (
                              <span className="inline-flex items-center h-6 px-2 rounded-lg bg-[#E5EEE3] border border-[#C6D2BF] text-[#243825] font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                                {formatPhoneDisplay(w.no_wa)}
                              </span>
                            )}
                            {hasSecondaryWa && (
                              <span className="inline-flex items-center h-5 px-2 rounded-lg bg-[#F6F3EA] border border-[#E6E2D6] text-[#4A554A] font-mono text-[10.5px] tabular-nums whitespace-nowrap">
                                {formatPhoneDisplay(w.secondary_whatsapp)} (Cadangan)
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center h-6 px-2 rounded-lg bg-[#F6F3EA] border border-[#E6E2D6] text-[#6E786D] text-xs font-medium whitespace-nowrap">
                            Belum Ada WA
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex flex-wrap items-center gap-1">
                          {isKosong ? (
                            <span className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-[#F2D8A7]/70 border border-[#E2C285] text-[#4A3410] text-xs font-semibold leading-none whitespace-nowrap">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#8A5F16] shrink-0" />
                              Kosong
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-[#E5EEE3] border border-[#C6D2BF] text-[#243825] text-xs font-semibold leading-none whitespace-nowrap">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#2B3F29] shrink-0" />
                              Dihuni
                              {w.status_hunian === 'Kontrak' && (
                                <span className="text-[10px] font-medium text-[#384E35]">
                                  (Kontrak)
                                </span>
                              )}
                            </span>
                          )}

                          {canManageFull && (
                            <button
                              type="button"
                              disabled={togglingId === w.id}
                              onClick={() => void handleQuickToggleOccupancy(w)}
                              title={
                                isKosong
                                  ? 'Ubah cepat menjadi Dihuni / Aktif'
                                  : 'Ubah cepat menjadi Rumah Kosong'
                              }
                              className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-[11px] font-semibold text-[#4A554A] hover:text-[#1B271B] leading-none transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              {togglingId === w.id ? (
                                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                              ) : (
                                <ArrowLeftRight className="w-3 h-3 shrink-0" />
                              )}
                              <span>{isKosong ? 'Aktifkan' : 'Kosongkan'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#1B271B] tabular-nums whitespace-nowrap align-middle">
                        {formatRupiah(w.nominal_iuran)}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-bold text-[#243825] tracking-wider tabular-nums whitespace-nowrap align-middle">
                        {w.pin_akses}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex flex-wrap items-center gap-1.5 justify-end">
                          {canManageFull && (
                            <button
                              type="button"
                              onClick={() => void handleResetPin(w)}
                              title="Acak / Reset PIN 6 Digit"
                              className="px-2.5 py-1 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-xs font-semibold text-[#1B271B] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                            >
                              <KeyRound className="w-3 h-3 shrink-0" />
                              <span>Reset PIN</span>
                            </button>
                          )}

                          {/* Tombol Kirim Info Aktivasi Bot (Eksklusif Bendahara) */}
                          {canAccessBotWa &&
                            (!hasAnyRealWa ? (
                              <button
                                type="button"
                                disabled
                                title="Daftarkan nomor WA warga terlebih dahulu untuk mengaktifkan Bot"
                                className="px-2.5 py-1 rounded-full border border-[#E6E2D6] bg-[#F6F3EA] text-[#8E948A] text-xs font-semibold inline-flex items-center gap-1 cursor-not-allowed whitespace-nowrap shrink-0"
                              >
                                <Bot className="w-3 h-3 shrink-0" />
                                <span>Aktivasi Bot</span>
                              </button>
                            ) : hasGatewayToken ? (
                              <button
                                type="button"
                                disabled={activatingId === w.id}
                                onClick={() => void handleSendBotActivationGateway(w)}
                                title={`Kirim Info Aktivasi Bot WA (perintah CEK) via ${botConfig?.provider || 'Fonnte'}`}
                                className="px-2.5 py-1 rounded-full border border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d7e6d4] disabled:opacity-60 text-xs font-semibold text-[#243825] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                {activatingId === w.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                                ) : (
                                  <Bot className="w-3 h-3 shrink-0" />
                                )}
                                <span>Aktivasi Bot</span>
                              </button>
                            ) : (
                              <a
                                href={buildWhatsAppLink(
                                  primaryLinkNumber,
                                  buildWargaBotActivationMessage(w)
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Kirim Info Aktivasi Bot WA ke warga bahwa perintah CEK sudah aktif"
                                className="px-2.5 py-1 rounded-full border border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d7e6d4] text-xs font-semibold text-[#243825] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                              >
                                <Bot className="w-3 h-3 shrink-0" />
                                <span>Aktivasi Bot</span>
                              </a>
                            ))}

                          {hasAnyRealWa ? (
                            <a
                              href={buildWhatsAppLink(primaryLinkNumber, buildWargaAccessWaMessage(w))}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Kirim Template Akses Akun & PIN langsung ke WhatsApp warga"
                              className="px-2.5 py-1 rounded-full bg-[#2B3F29] hover:bg-[#243825] text-xs font-semibold text-[#FFFDF8] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                            >
                              <MessageCircle className="w-3 h-3 shrink-0" />
                              <span>Kirim WA</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleCopyLoginInfo(w)}
                              title="Belum ada nomor WA terdaftar — salin template untuk dikirim manual"
                              className="px-2.5 py-1 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-xs font-semibold text-[#4B5549] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <MessageCircle className="w-3 h-3 shrink-0" />
                              <span>Kirim WA</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleCopyLoginInfo(w)}
                            title="Salin Template WA Akses Akun & PIN (e-card-ipl.vercel.app)"
                            className="px-2.5 py-1 rounded-full bg-[#E5EEE3] hover:bg-[#d7e6d4] border border-[#C6D2BF] text-xs font-semibold text-[#243825] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {copiedId === w.id ? (
                              <>
                                <Check className="w-3 h-3 shrink-0" />
                                <span>Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3 shrink-0" />
                                <span>Salin</span>
                              </>
                            )}
                          </button>

                          {canManageFull && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(w)}
                                aria-label={`Edit ${formatBlokRumah(w.blok_rumah) || w.blok_rumah}`}
                                title={`Edit data ${formatBlokRumah(w.blok_rumah) || w.blok_rumah}`}
                                className="h-7 w-7 flex items-center justify-center rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-[#4B5549] cursor-pointer shrink-0 transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                onClick={() => setDeleteTarget(w)}
                                aria-label={`Hapus ${formatBlokRumah(w.blok_rumah) || w.blok_rumah}`}
                                title={`Hapus unit ${formatBlokRumah(w.blok_rumah) || w.blok_rumah}`}
                                className="h-7 w-7 flex items-center justify-center rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#FDF2EF] hover:border-[#E5B8AC] text-[#6B7168] hover:text-[#C87058] cursor-pointer shrink-0 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {filteredWarga.length > PAGE_SIZE && (
        <div className="shrink-0 glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-2xl sm:rounded-3xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-[#5F665D]">
            <span className="tabular-nums text-center sm:text-left">
              Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredWarga.length)} dari {filteredWarga.length} unit
            </span>
            <div className="flex items-center justify-center sm:justify-end gap-2 w-full sm:w-auto">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="flex-1 sm:flex-none min-h-[36px] px-3 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] disabled:opacity-40 inline-flex items-center justify-center gap-1 font-semibold cursor-pointer whitespace-nowrap"
              >
                <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                <span>Sebelumnya</span>
              </button>
              <span className="px-2 font-mono font-semibold tabular-nums text-[#2B3F29] whitespace-nowrap shrink-0">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="flex-1 sm:flex-none min-h-[36px] px-3 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] disabled:opacity-40 inline-flex items-center justify-center gap-1 font-semibold cursor-pointer whitespace-nowrap"
              >
                <span>Berikutnya</span>
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
          </div>
      )}
        </>
      ) : (
        <div className="flex flex-col gap-3 w-full max-w-none min-w-0 lg:flex-1 lg:min-h-0">
          {/* Toolbar Tab Pengurus Lingkungan */}
          <div className="shrink-0 glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-2xl sm:rounded-3xl p-3 lg:px-4 lg:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
            <div className="relative w-full lg:flex-1 lg:max-w-md min-w-0">
              <Search className="w-4 h-4 text-[#6B7168] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={pengurusSearch}
                onChange={(e) => setPengurusSearch(e.target.value)}
                placeholder="Cari nama pengurus, jabatan, username, atau blok..."
                className="w-full min-h-[40px] sm:min-h-[42px] rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/55 pl-10 pr-3.5 text-sm text-[#1F2A1E] placeholder:text-[#6B7168] focus:bg-[#FFFDF8] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/15"
              />
            </div>

            {canManageFull && (
              <button
                type="button"
                onClick={openAddPengurusModal}
                className="min-h-[40px] sm:min-h-[42px] px-4 rounded-full bg-[#2B3F29] hover:bg-[#243825] text-[#FFFDF8] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-sm shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Tambah Pengurus</span>
              </button>
            )}
          </div>

          {/* Mobile Card List Pengurus */}
          <div className="md:hidden space-y-3">
            {filteredPengurus.length === 0 ? (
              <div className="glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-3xl p-6 text-center text-sm text-[#6B7168]">
                Tidak ada data pengurus yang cocok dengan pencarian.
              </div>
            ) : (
              filteredPengurus.map((p) => {
                const hasRealWa = isRealRegisteredPhone(p.no_wa);
                const cleanWa = hasRealWa ? normalizePhoneNumber(p.no_wa) : '';
                const isWargaStatus = isWargaJabatanOrPermission(p.jabatan, p.permission);
                const isSelf = p.username.toLowerCase() === session.blok_rumah.toLowerCase();
                const isSoleFullAccess =
                  isActiveFullAccessPengurus(p) && activeFullAccessPengurusCount <= 1;
                const isProtected = isSelf || isSoleFullAccess;

                return (
                  <article
                    key={p.id}
                    className="glass-card bg-[#FFFDF8] border border-[#E6E2D6] rounded-3xl p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <UserAvatar
                          name={p.nama}
                          src={p.avatar_url || avatarMap[buildAvatarKey('admin', p.username)] || null}
                          size="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold whitespace-nowrap ${
                                isWargaStatus
                                  ? 'bg-[#F6F3EA] text-[#5F665D] border border-[#E6E2D6]'
                                  : 'bg-[#243825] text-[#FFFDF8]'
                              }`}
                            >
                              <ShieldCheck
                                className={`w-2.5 h-2.5 ${
                                  isWargaStatus ? 'text-[#6B7168]' : 'text-[#E5EEE3]'
                                }`}
                              />
                              {isWargaStatus ? 'Warga' : p.jabatan}
                            </span>
                            {p.blok_rumah && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#E5EEE3] border border-[#C6D2BF] font-mono font-bold text-[11px] text-[#243825] whitespace-nowrap">
                                Blok {formatBlokRumah(p.blok_rumah) || p.blok_rumah}
                              </span>
                            )}
                            {(!p.aktif || isWargaStatus) && (
                              <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-semibold">
                                Nonaktif
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-bold text-[#1F2A1E] mt-1">{p.nama}</p>
                          <p className="text-[11px] font-mono text-[#6B7168]">@{p.username}</p>
                          <p className="text-[11px] text-[#4B5549] mt-0.5">
                            {getPermissionLabelShort(p)}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-xl bg-[#F6F3EA] border border-[#E6E2D6] px-2.5 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-[#6B7168]">
                          No. WhatsApp
                        </p>
                        <p className="font-mono text-xs font-semibold text-[#1F2A1E] truncate mt-0.5">
                          {hasRealWa ? formatPhoneDisplay(cleanWa) : 'Belum Ada WA'}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#F6F3EA] border border-[#E6E2D6] px-2.5 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-[#6B7168]">
                          PIN 6 Digit
                        </p>
                        <p className="font-mono text-xs font-bold text-[#243825] tracking-wider mt-0.5">
                          {p.pin_akses}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-[#E6E2D6]">
                      {hasRealWa ? (
                        <a
                          href={buildWhatsAppLink(cleanWa, buildPengurusPinWaMessage(p))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] py-1.5 px-2.5 rounded-xl bg-[#2B3F29] hover:bg-[#243825] text-xs font-semibold text-[#FFFDF8] inline-flex items-center justify-center gap-1.5"
                        >
                          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Kirim WA</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleCopyPengurusInfo(p)}
                          className="min-h-[34px] py-1.5 px-2.5 rounded-xl bg-[#E5EEE3] border border-[#C6D2BF] text-xs font-semibold text-[#243825] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {copiedPengurusId === p.id ? (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{copiedPengurusId === p.id ? 'Tersalin' : 'Salin Akses'}</span>
                        </button>
                      )}

                      {canManageFull && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleResetPinPengurus(p)}
                            className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-xs font-semibold text-[#1F2A1E] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5 shrink-0" />
                            <span>Reset PIN</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditPengurusModal(p)}
                            className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-xs font-semibold text-[#1F2A1E] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 shrink-0" />
                            <span>Edit</span>
                          </button>

                          {!isProtected && (
                            <button
                              type="button"
                              onClick={() => setDeletePengurusTarget(p)}
                              className="min-h-[34px] py-1.5 px-2.5 rounded-xl border border-[#E5B8AC] bg-[#FFFDF8] hover:bg-[#FDF2EF] text-xs font-semibold text-[#C87058] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Hapus</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Desktop Table Pengurus Lingkungan */}
          <section className="hidden md:flex md:flex-col flex-1 min-h-0 w-full min-w-0">
            <div className="saung-table-scroll flex-1 min-h-0 md:max-h-[calc(100vh-360px)] lg:max-h-none md:min-h-[300px] lg:min-h-[200px] w-full overflow-y-auto overflow-x-auto overscroll-contain rounded-2xl border border-[#E6E2D6] bg-[#FFFDF8] shadow-sm">
              <table className="w-full table-auto text-left border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-[#E5EEE3] text-[#243825] shadow-[0_1px_0_#C6D2BF]">
                  <tr className="border-b border-[#C6D2BF] bg-[#E5EEE3] text-xs font-semibold text-[#243825]">
                    <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap">Pengurus &amp; Username</th>
                    <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap">Jabatan</th>
                    <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap">Blok</th>
                    <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap">No. WhatsApp</th>
                    <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap">PIN</th>
                    <th className="bg-[#E5EEE3] px-3 py-2.5 whitespace-nowrap">Status</th>
                    <th className="bg-[#E5EEE3] px-3 py-2.5 text-right whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6E2D6] text-sm">
                  {filteredPengurus.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-[#6E786D]">
                        Tidak ada pengurus yang cocok dengan pencarian.
                      </td>
                    </tr>
                  ) : (
                    filteredPengurus.map((p) => {
                      const hasRealWa = isRealRegisteredPhone(p.no_wa);
                      const cleanWa = hasRealWa ? normalizePhoneNumber(p.no_wa) : '';
                      const isWargaStatus = isWargaJabatanOrPermission(p.jabatan, p.permission);
                      const isSelf = p.username.toLowerCase() === session.blok_rumah.toLowerCase();
                      const isSoleFullAccess =
                        isActiveFullAccessPengurus(p) && activeFullAccessPengurusCount <= 1;
                      const isProtected = isSelf || isSoleFullAccess;

                      return (
                        <tr key={p.id} className="bg-[#FFFDF8] hover:bg-[#F6F3EA]/80 transition-colors">
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <UserAvatar
                                name={p.nama}
                                src={
                                  p.avatar_url || avatarMap[buildAvatarKey('admin', p.username)] || null
                                }
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-[#1B271B]">{p.nama}</p>
                                <p className="text-xs font-mono text-[#6B7168]">@{p.username}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex flex-col items-start gap-1">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                  isWargaStatus
                                    ? 'bg-[#F6F3EA] text-[#5F665D] border border-[#E6E2D6]'
                                    : 'bg-[#243825] text-[#FFFDF8]'
                                }`}
                              >
                                <ShieldCheck
                                  className={`w-3 h-3 ${
                                    isWargaStatus ? 'text-[#6B7168]' : 'text-[#E5EEE3]'
                                  }`}
                                />
                                {isWargaStatus ? 'Warga' : p.jabatan}
                              </span>
                              <span className="text-[11px] text-[#5F665D]">
                                {getPermissionLabelShort(p)}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {p.blok_rumah ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#E5EEE3] border border-[#C6D2BF] font-mono font-bold text-xs text-[#243825]">
                                {formatBlokRumah(p.blok_rumah) || p.blok_rumah}
                              </span>
                            ) : (
                              <span className="text-xs text-[#8E948A]">-</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {hasRealWa ? (
                              <span className="inline-flex items-center h-6 px-2 rounded-lg bg-[#E5EEE3] border border-[#C6D2BF] text-[#243825] font-mono text-xs font-semibold">
                                {formatPhoneDisplay(cleanWa)}
                              </span>
                            ) : (
                              <span className="text-xs text-[#6E786D]">Belum Ada WA</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono font-bold text-[#243825] tracking-wider whitespace-nowrap">
                            {p.pin_akses}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {p.aktif && !isWargaStatus ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E5EEE3] border border-[#C6D2BF] text-[#243825] text-xs font-semibold">
                                Aktif
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold">
                                Nonaktif
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5 justify-end">
                              {hasRealWa ? (
                                <a
                                  href={buildWhatsAppLink(cleanWa, buildPengurusPinWaMessage(p))}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1 rounded-full bg-[#2B3F29] hover:bg-[#243825] text-xs font-semibold text-[#FFFDF8] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <MessageCircle className="w-3 h-3 shrink-0" />
                                  <span>Kirim WA</span>
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleCopyPengurusInfo(p)}
                                  className="px-2.5 py-1 rounded-full bg-[#E5EEE3] hover:bg-[#d7e6d4] border border-[#C6D2BF] text-xs font-semibold text-[#243825] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  {copiedPengurusId === p.id ? (
                                    <Check className="w-3 h-3 shrink-0" />
                                  ) : (
                                    <Copy className="w-3 h-3 shrink-0" />
                                  )}
                                  <span>{copiedPengurusId === p.id ? 'Tersalin' : 'Salin'}</span>
                                </button>
                              )}

                              {canManageFull && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleResetPinPengurus(p)}
                                    className="px-2.5 py-1 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-xs font-semibold text-[#1B271B] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    <KeyRound className="w-3 h-3 shrink-0" />
                                    <span>Reset PIN</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => openEditPengurusModal(p)}
                                    aria-label={`Edit ${p.nama}`}
                                    className="h-7 w-7 flex items-center justify-center rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#F6F3EA] text-[#4B5549] cursor-pointer shrink-0"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>

                                  {!isProtected && (
                                    <button
                                      type="button"
                                      onClick={() => setDeletePengurusTarget(p)}
                                      aria-label={`Hapus ${p.nama}`}
                                      className="h-7 w-7 flex items-center justify-center rounded-full border border-[#E6E2D6] bg-[#FFFDF8] hover:bg-[#FDF2EF] hover:border-[#E5B8AC] text-[#6B7168] hover:text-[#C87058] cursor-pointer shrink-0"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Modal Tambah / Edit Warga */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-[#182419]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
          onClick={() => setModalOpen(false)}
        >
          <form
            onSubmit={handleSubmitForm}
            className="bg-[#FFFDF8] rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[90dvh] flex flex-col border border-[#E6E2D6] shadow-2xl overflow-hidden animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-4 sm:px-5 py-4 border-b border-[#E6E2D6] bg-[#F6F3EA]/70 flex items-center justify-between gap-2">
              <h3 className="text-sm sm:text-base font-bold text-[#1F2A1E] truncate">
                {form.id ? `Edit Data Warga — ${formatBlokRumah(form.blok_rumah) || form.blok_rumah}` : 'Tambah Unit Warga Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Tutup modal"
                className="p-1.5 rounded-full text-[#6B7168] hover:text-[#1F2A1E] hover:bg-[#E5EEE3] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                    Blok &amp; No. Rumah (Username)
                  </label>
                  <input
                    type="text"
                    required
                    value={form.blok_rumah}
                    onChange={(e) => setForm({ ...form, blok_rumah: e.target.value })}
                    onBlur={() =>
                      setForm((prev) => ({
                        ...prev,
                        blok_rumah: normalizeBlockCode(prev.blok_rumah) || prev.blok_rumah.trim().toUpperCase(),
                      }))
                    }
                    placeholder="Contoh: B07/12"
                    className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm font-mono uppercase text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                    Kategori Hunian
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#F6F3EA] border border-[#E6E2D6]">
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          status_hunian: prev.status_hunian === 'Kontrak' ? 'Kontrak' : 'Tetap',
                          nominal_iuran:
                            prev.nominal_iuran <= 0 ? NOMINAL_IPL_STANDAR : prev.nominal_iuran,
                        }))
                      }
                      className={`min-h-[36px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        form.status_hunian !== 'Kosong'
                          ? 'bg-[#2B3F29] text-[#FFFDF8] shadow-xs'
                          : 'text-[#4A554A] hover:text-[#1B271B]'
                      }`}
                    >
                      <Home className="w-3.5 h-3.5" />
                      <span>Dihuni / Aktif</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          status_hunian: 'Kosong',
                        }))
                      }
                      className={`min-h-[36px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        form.status_hunian === 'Kosong'
                          ? 'bg-[#9C6514] text-white shadow-xs'
                          : 'text-[#4A554A] hover:text-[#1B271B]'
                      }`}
                    >
                      <Building className="w-3.5 h-3.5" />
                      <span>Rumah Kosong</span>
                    </button>
                  </div>
                </div>
              </div>

              {form.status_hunian !== 'Kosong' && (
                <div>
                  <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                    Tipe Penghuni Aktif
                  </label>
                  <select
                    value={form.status_hunian}
                    onChange={(e) =>
                      setForm({ ...form, status_hunian: e.target.value as StatusHunian })
                    }
                    className="w-full min-h-[42px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                  >
                    <option value="Tetap">Penghuni Tetap (Dihuni / Aktif)</option>
                    <option value="Kontrak">Kontrak / Sewa (Dihuni / Aktif)</option>
                  </select>
                </div>
              )}

              {form.id && (
                <p className="text-[11px] text-[#6E786D] -mt-1">
                  Perubahan status hunian tetap mempertahankan seluruh riwayat transaksi IPL unit
                  ini.
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                  Nama Kepala Keluarga / Penghuni{' '}
                  {form.status_hunian === 'Kosong' && (
                    <span className="font-normal text-[#8E948A]">(opsional untuk rumah kosong)</span>
                  )}
                </label>
                <input
                  type="text"
                  required={form.status_hunian !== 'Kosong'}
                  value={form.nama_warga}
                  onChange={(e) => setForm({ ...form, nama_warga: e.target.value })}
                  placeholder={
                    form.status_hunian === 'Kosong'
                      ? 'Kosongkan atau isi UNIT KOSONG'
                      : 'Nama lengkap warga'
                  }
                  className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                    No. WhatsApp Utama
                  </label>
                  <input
                    type="tel"
                    value={form.no_wa}
                    onChange={(e) => setForm({ ...form, no_wa: e.target.value })}
                    onBlur={() =>
                      setForm((prev) => ({
                        ...prev,
                        no_wa: normalizePhoneNumber(prev.no_wa),
                      }))
                    }
                    placeholder="Contoh: 0812xxxxxxxx"
                    className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm font-mono text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                  />
                  <p className="text-[11px] text-[#6E786D] mt-1">
                    Otomatis dikonversi ke format 628xxx saat disimpan.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                    No. WhatsApp Cadangan / Pasangan
                  </label>
                  <input
                    type="tel"
                    value={form.secondary_whatsapp}
                    onChange={(e) => setForm({ ...form, secondary_whatsapp: e.target.value })}
                    onBlur={() =>
                      setForm((prev) => ({
                        ...prev,
                        secondary_whatsapp: normalizePhoneNumber(prev.secondary_whatsapp),
                      }))
                    }
                    placeholder="Contoh: 0857xxxxxxxx (opsional)"
                    className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm font-mono text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                  />
                  <p className="text-[11px] text-[#6E786D] mt-1">
                    Opsional (misal nomor pasangan dalam 1 unit yang sama).
                  </p>
                </div>
              </div>

              {waValidation.error && (
                <div
                  role="alert"
                  className="rounded-2xl bg-[#C87058]/10 border border-[#E2A898] px-3.5 py-2.5 text-xs text-[#7A311E] flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-[#C87058] shrink-0 mt-0.5" />
                  <span>{waValidation.error}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                    Hak Akses Bot WhatsApp
                  </label>
                  <select
                    value={form.bot_role}
                    onChange={(e) =>
                      setForm({ ...form, bot_role: e.target.value as BotAccessRole })
                    }
                    className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                  >
                    <option value="warga">Warga (Hanya Blok Sendiri)</option>
                    <option value="admin">Pengurus (Akses Semua Blok)</option>
                    <option value="bendahara">Bendahara (Akses Semua Blok)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                    Nominal Iuran Wajib (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    required
                    value={form.nominal_iuran}
                    onChange={(e) =>
                      setForm({ ...form, nominal_iuran: Number(e.target.value) || 0 })
                    }
                    className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm font-mono tabular-nums text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  PIN Akses (6 Digit Angka)
                </label>
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={form.pin_akses}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        pin_akses: e.target.value.replace(/\D/g, '').slice(0, 6),
                      })
                    }
                    className="flex-1 min-w-0 w-full min-h-[44px] rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] px-3.5 text-sm font-mono tracking-[0.2em] font-bold focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, pin_akses: generateRandomPin() })}
                    className="shrink-0 min-h-[44px] px-3 sm:px-3.5 rounded-xl border border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d7e6d4] text-xs font-semibold text-[#243825] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                    <span>Acak PIN</span>
                  </button>
                </div>
              </div>

              {form.id && (
                <label className="flex items-center gap-2.5 text-sm text-[#4B5549] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={form.aktif}
                    onChange={(e) => setForm({ ...form, aktif: e.target.checked })}
                    className="w-4 h-4 rounded accent-[#2B3F29] shrink-0"
                  />
                  <span>Akun rumah ini aktif dan dapat login ke Portal Warga</span>
                </label>
              )}

              <label className="flex items-center gap-2.5 text-sm text-[#4B5549] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_exempt}
                  onChange={(e) => setForm({ ...form, is_exempt: e.target.checked })}
                  className="w-4 h-4 rounded accent-[#2B3F29] shrink-0"
                />
                <span>Bebaskan dari tagihan bulanan IPL (unit pengecualian / tidak ditagih)</span>
              </label>
            </div>

            <div className="shrink-0 px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-[#F6F3EA]/70 border-t border-[#E6E2D6] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[42px] px-4 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] text-sm font-semibold text-[#4B5549] hover:bg-[#F6F3EA] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving || Boolean(waValidation.error)}
                aria-busy={saving}
                className="min-h-[42px] px-5 rounded-full bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-50 disabled:cursor-not-allowed text-[#FFFDF8] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all duration-200 active:scale-[0.97] cursor-pointer"
              >
                {saving && <LoadingSpinner size="xs" tone="white" />}
                <span>{saving ? 'Menyimpan...' : 'Simpan Data'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Konfirmasi Import 109 Warga Master Saung Kebun */}
      {importModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-[#182419]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
          onClick={() => !importingMaster && setImportModalOpen(false)}
        >
          <div
            className="bg-[#FFFDF8] rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[90dvh] flex flex-col border border-[#E6E2D6] shadow-2xl overflow-hidden animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-4 sm:px-5 py-4 border-b border-[#E6E2D6] bg-[#F6F3EA]/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Database className="w-4 h-4 text-[#2B3F29] shrink-0" />
                <h3 className="text-sm sm:text-base font-bold text-[#1F2A1E] truncate">
                  Import 109 Data Warga ke Database
                </h3>
              </div>
              <button
                type="button"
                disabled={importingMaster}
                onClick={() => setImportModalOpen(false)}
                aria-label="Tutup modal"
                className="p-1.5 rounded-full text-[#6B7168] hover:text-[#1F2A1E] hover:bg-[#E5EEE3] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
              <p className="text-sm text-[#4B5549] leading-relaxed">
                Sistem akan memasukkan daftar lengkap{' '}
                <span className="font-bold text-[#1F2A1E]">{rosterStats.total} unit rumah</span>{' '}
                Perumahan Saung Kebun (Blok B3, B5, B6, B7, dan B8) langsung ke database Supabase.
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="rounded-xl bg-[#F6F3EA] border border-[#E6E2D6] p-3">
                  <p className="text-[11px] font-semibold text-[#6B7168]">Total Daftar</p>
                  <p className="text-lg font-bold text-[#1F2A1E] tabular-nums">
                    {rosterStats.total}
                  </p>
                </div>
                <div className="rounded-xl bg-[#E5EEE3] border border-[#C6D2BF] p-3">
                  <p className="text-[11px] font-semibold text-[#243825]">Siap Ditambah</p>
                  <p className="text-lg font-bold text-[#243825] tabular-nums">
                    +{rosterStats.missingCount}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F6F3EA] border border-[#E6E2D6] p-3">
                  <p className="text-[11px] font-semibold text-[#6B7168]">Sudah Ada</p>
                  <p className="text-lg font-bold text-[#1F2A1E] tabular-nums">
                    {rosterStats.alreadyRegistered}
                  </p>
                </div>
                <div className="rounded-xl bg-[#F6F3EA] border border-[#E6E2D6] p-3">
                  <p className="text-[11px] font-semibold text-[#6B7168]">Tetap / Kosong</p>
                  <p className="text-sm font-bold text-[#1F2A1E] tabular-nums mt-1">
                    {rosterStats.tetapCount} / {rosterStats.kosongCount}
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-[#E5EEE3]/70 border border-[#C6D2BF] px-3.5 py-2.5 text-xs text-[#243825] leading-relaxed">
                <span className="font-semibold">Aman untuk data yang sudah ada:</span> Nomor
                WhatsApp, PIN akses, dan blok dengan format nol depan (misal{' '}
                <span className="font-mono font-semibold">B05/02</span>) yang sudah Anda input
                sebelumnya tidak akan digandakan atau tertimpa.
              </div>

              {canManageFull && rosterStats.alreadyRegistered > 0 && (
                <label className="flex items-start gap-2.5 text-xs text-[#4B5549] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={syncExistingNames}
                    onChange={(e) => setSyncExistingNames(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded accent-[#2B3F29]"
                  />
                  <span>
                    Perbarui juga nama warga, status hunian (Tetap/Kosong), dan nominal iuran untuk{' '}
                    <span className="font-semibold">{rosterStats.alreadyRegistered} unit</span> yang
                    sudah terdaftar (No. WA &amp; PIN tetap dipertahankan).
                  </span>
                </label>
              )}
            </div>

            <div className="shrink-0 px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-[#F6F3EA]/70 border-t border-[#E6E2D6] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={importingMaster}
                onClick={() => setImportModalOpen(false)}
                className="min-h-[42px] px-4 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] text-sm font-semibold text-[#4B5549] hover:bg-[#F6F3EA] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={importingMaster}
                aria-busy={importingMaster}
                onClick={() => void handleBulkImportMaster()}
                className="min-h-[42px] px-5 rounded-full bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all duration-200 active:scale-[0.97] cursor-pointer"
              >
                {importingMaster ? (
                  <LoadingSpinner size="xs" tone="white" />
                ) : (
                  <Database className="w-4 h-4" />
                )}
                <span>
                  {importingMaster ? 'Menyimpan ke Database...' : 'Masukkan ke Database'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-[#182419]/65 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop"
          onClick={() => !deletingWarga && setDeleteTarget(null)}
        >
          <div
            className="bg-[#FFFDF8] rounded-3xl max-w-md w-full border border-[#E6E2D6] shadow-2xl overflow-hidden animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5">
              <h3 className="text-base font-bold text-[#1F2A1E]">Hapus Data Unit Rumah?</h3>
              <p className="text-sm text-[#5F665D] mt-2 leading-relaxed">
                Anda akan menghapus unit{' '}
                <span className="font-mono font-bold text-[#1F2A1E]">
                  {formatBlokRumah(deleteTarget.blok_rumah) || deleteTarget.blok_rumah}
                </span>{' '}
                atas nama <span className="font-semibold">{deleteTarget.nama_warga}</span>. Tindakan
                ini akan mencabut akses login e-Card rumah tersebut.
              </p>
            </div>
            <div className="px-5 py-4 bg-[#F6F3EA]/70 border-t border-[#E6E2D6] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingWarga}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[42px] px-4 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] text-sm font-semibold text-[#4B5549] disabled:opacity-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingWarga}
                aria-busy={deletingWarga}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[42px] px-5 rounded-full bg-[#C87058] hover:bg-[#b55e47] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all duration-200 active:scale-[0.97] cursor-pointer"
              >
                {deletingWarga && <LoadingSpinner size="xs" tone="white" />}
                <span>{deletingWarga ? 'Menghapus...' : 'Ya, Hapus Unit'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tambah / Edit Pengurus Lingkungan */}
      {pengurusModalOpen && (() => {
        const isWargaStatus = isWargaJabatanOrPermission(pengurusForm.jabatan, pengurusForm.permission);

        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[70] bg-[#182419]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
            onClick={() => {
              if (!savingPengurus && !wargaDemotionConfirmOpen) {
                setPengurusFormError(null);
                setPengurusModalOpen(false);
              }
            }}
          >
            <form
              onSubmit={handleSubmitPengurusForm}
              className="bg-[#FFFDF8] rounded-t-3xl sm:rounded-3xl max-w-lg w-full max-h-[90dvh] flex flex-col border border-[#E6E2D6] shadow-2xl overflow-hidden animate-modal-pop"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="shrink-0 px-4 sm:px-5 py-4 border-b border-[#E6E2D6] bg-[#F6F3EA]/70 flex items-center justify-between gap-2">
                <h3 className="text-sm sm:text-base font-bold text-[#1F2A1E] truncate">
                  {pengurusForm.id ? `Edit Pengurus — ${pengurusForm.nama}` : 'Tambah Pengurus Lingkungan'}
                </h3>
                <button
                  type="button"
                  disabled={savingPengurus}
                  onClick={() => {
                    setPengurusFormError(null);
                    setPengurusModalOpen(false);
                  }}
                  aria-label="Tutup modal"
                  className="p-1.5 rounded-full text-[#6B7168] hover:text-[#1F2A1E] hover:bg-[#E5EEE3] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
                {pengurusFormError && (
                  <div className="rounded-2xl border border-[#E5B8AC] bg-[#FDF2EF] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#9C422B] leading-relaxed">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#C87058]" />
                    <span>{pengurusFormError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                      Nama Lengkap Pengurus
                    </label>
                    <input
                      type="text"
                      required
                      value={pengurusForm.nama}
                      onChange={(e) => {
                        setPengurusFormError(null);
                        setPengurusForm({ ...pengurusForm, nama: e.target.value });
                      }}
                      placeholder="Contoh: Erlangga"
                      className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                      Jabatan Lingkungan
                    </label>
                    <select
                      value={pengurusForm.jabatan}
                      onChange={(e) => handleJabatanChange(e.target.value)}
                      className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                    >
                      {JABATAN_PENGURUS_OPTIONS.map((j) => (
                        <option key={j} value={j}>
                          {j === 'Warga' ? 'Warga (Warga Biasa / Non-Pengurus)' : j}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                      Username Login Pengurus
                    </label>
                    <input
                      type="text"
                      required
                      disabled={Boolean(pengurusForm.id)}
                      value={pengurusForm.username}
                      onChange={(e) => {
                        setPengurusFormError(null);
                        setPengurusForm({
                          ...pengurusForm,
                          username: e.target.value.toLowerCase().replace(/\s+/g, ''),
                        });
                      }}
                      placeholder="Contoh: erlangga"
                      className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] disabled:bg-[#F6F3EA] px-3.5 text-sm font-mono text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                      Blok / Unit Rumah (Opsional)
                    </label>
                    <input
                      type="text"
                      value={pengurusForm.blok_rumah}
                      onChange={(e) =>
                        setPengurusForm({ ...pengurusForm, blok_rumah: e.target.value.toUpperCase() })
                      }
                      placeholder="Contoh: B3/7"
                      className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm font-mono uppercase text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                      No. WhatsApp Pengurus
                    </label>
                    <input
                      type="tel"
                      value={pengurusForm.no_wa}
                      onChange={(e) => setPengurusForm({ ...pengurusForm, no_wa: e.target.value })}
                      placeholder="Contoh: 0812xxxxxxxx"
                      className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm font-mono text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1B271B] mb-1">
                      Hak Akses Portal Admin
                    </label>
                    <select
                      value={pengurusForm.permission}
                      onChange={(e) => handlePermissionChange(e.target.value as AdminPermission)}
                      className="w-full min-h-[44px] rounded-2xl border border-[#C6D2BF] bg-[#FFFDF8] px-3.5 text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                    >
                      <option value="full">Akses Penuh Keuangan &amp; Master</option>
                      <option value="add_only">Monitor &amp; Pengesahan Ketua</option>
                      <option value="warga">Warga (Non-Aktif / Tanpa Akses Portal)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                    PIN Akses Pengurus (6 Digit)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={pengurusForm.pin_akses}
                      onChange={(e) =>
                        setPengurusForm({
                          ...pengurusForm,
                          pin_akses: e.target.value.replace(/\D/g, '').slice(0, 6),
                        })
                      }
                      className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#E6E2D6] bg-[#FFFDF8] px-3.5 text-sm font-mono tracking-[0.2em] font-bold focus:border-[#2B3F29] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPengurusForm({ ...pengurusForm, pin_akses: generateRandomPin() })
                      }
                      className="shrink-0 min-h-[44px] px-3.5 rounded-xl border border-[#C6D2BF] bg-[#E5EEE3] hover:bg-[#d7e6d4] text-xs font-semibold text-[#243825] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Acak PIN</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    className={`flex items-center gap-2.5 text-sm ${
                      isWargaStatus ? 'text-[#8E948A] cursor-not-allowed' : 'text-[#4B5549] cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isWargaStatus ? false : pengurusForm.aktif}
                      disabled={isWargaStatus}
                      onChange={(e) => {
                        setPengurusFormError(null);
                        setPengurusForm({ ...pengurusForm, aktif: e.target.checked });
                      }}
                      className="w-4 h-4 rounded accent-[#2B3F29] shrink-0 disabled:opacity-60"
                    />
                    <span>Akun pengurus aktif &amp; dapat masuk Portal Pengurus</span>
                  </label>

                  {isWargaStatus && (
                    <div className="rounded-2xl border border-[#E6D9B8] bg-[#FBF6E9] px-3.5 py-2.5 text-xs text-[#6B5420] leading-relaxed">
                      Status <span className="font-semibold">Warga</span> otomatis menonaktifkan akses
                      login Portal Pengurus tanpa menghapus data unit warga dari database warga.
                    </div>
                  )}
                </div>

                {/* Bagian Serah Terima / Alih Akses dalam Satu Langkah saat Mengubah Pengurus ke Warga */}
                {isWargaStatus && wasOriginalPengurusWithAccess && (
                  <div className="rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/45 p-3.5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <ArrowLeftRight className="w-4 h-4 text-[#243825] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <h4 className="text-xs font-bold text-[#1F2A1E]">
                            Serah Terima / Alih Akses
                          </h4>
                          <p className="text-[11px] text-[#4B5549] mt-0.5 leading-relaxed">
                            {isSoleActiveFullAccessTarget
                              ? 'Akun ini satu-satunya pemegang Akses Penuh Keuangan & Master. Pilih pengurus aktif pengganti agar akses langsung dialihkan saat disimpan.'
                              : `Alihkan hak akses (${
                                  editingOriginalPengurus?.permission === 'full'
                                    ? 'Akses Penuh Keuangan & Master'
                                    : 'Monitor & Pengesahan Ketua'
                                }) ke pengurus aktif lain dalam satu langkah, atau lewati jika sudah dialihkan sebelumnya.`}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${
                          isSoleActiveFullAccessTarget
                            ? 'bg-[#2B3F29] text-[#FFFDF8]'
                            : 'bg-[#FFFDF8] text-[#243825] border border-[#C6D2BF]'
                        }`}
                      >
                        {isSoleActiveFullAccessTarget ? 'Wajib' : 'Opsional'}
                      </span>
                    </div>

                    <div className="space-y-2">
                      <label className="flex items-start gap-2.5 text-xs text-[#1F2A1E] cursor-pointer">
                        <input
                          type="radio"
                          name="pengurus-handover-mode"
                          checked={handoverMode === 'transfer'}
                          onChange={() => {
                            setPengurusFormError(null);
                            setHandoverMode('transfer');
                            if (!handoverSuccessorUsername && handoverSuccessorCandidates[0]) {
                              setHandoverSuccessorUsername(handoverSuccessorCandidates[0].username);
                            }
                          }}
                          className="w-3.5 h-3.5 mt-0.5 accent-[#2B3F29] shrink-0"
                        />
                        <span className="font-semibold">
                          Alihkan hak akses ke pengurus aktif pengganti
                        </span>
                      </label>

                      <label
                        className={`flex items-start gap-2.5 text-xs ${
                          isSoleActiveFullAccessTarget
                            ? 'text-[#8E948A] cursor-not-allowed'
                            : 'text-[#4B5549] cursor-pointer'
                        }`}
                      >
                        <input
                          type="radio"
                          name="pengurus-handover-mode"
                          checked={handoverMode === 'none'}
                          disabled={isSoleActiveFullAccessTarget}
                          onChange={() => {
                            setPengurusFormError(null);
                            setHandoverMode('none');
                          }}
                          className="w-3.5 h-3.5 mt-0.5 accent-[#2B3F29] shrink-0 disabled:opacity-50"
                        />
                        <span>
                          Tidak dialihkan langsung (akses sudah dialihkan sebelumnya)
                          {isSoleActiveFullAccessTarget && (
                            <span className="block text-[11px] text-[#9C422B] mt-0.5">
                              Tidak tersedia karena akun ini satu-satunya pemegang Akses Penuh aktif.
                            </span>
                          )}
                        </span>
                      </label>
                    </div>

                    {handoverMode === 'transfer' && (
                      <div className="space-y-2.5 pt-2 border-t border-[#C6D2BF]/70">
                        {handoverSuccessorCandidates.length === 0 ? (
                          <p className="text-xs text-[#9C422B] bg-[#FDF2EF] border border-[#E5B8AC] rounded-xl px-3 py-2 leading-relaxed">
                            Belum ada pengurus aktif lain yang dapat ditunjuk sebagai pengganti.
                            Tambahkan atau aktifkan pengurus lain terlebih dahulu.
                          </p>
                        ) : (
                          <>
                            <div>
                              <label className="block text-[11px] font-semibold text-[#1B271B] mb-1">
                                Pengurus Aktif Pengganti
                              </label>
                              <select
                                value={handoverSuccessorUsername}
                                onChange={(e) => {
                                  setPengurusFormError(null);
                                  setHandoverSuccessorUsername(e.target.value);
                                }}
                                className="w-full min-h-[42px] rounded-xl border border-[#C6D2BF] bg-[#FFFDF8] px-3 text-xs sm:text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                              >
                                <option value="">-- Pilih Pengurus Pengganti --</option>
                                {handoverSuccessorCandidates.map((cand) => (
                                  <option key={cand.id} value={cand.username}>
                                    {cand.nama} — {cand.jabatan} (@{cand.username}) ·{' '}
                                    {cand.permission === 'full' ? 'Akses Penuh' : 'Monitor'}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label className="block text-[11px] font-semibold text-[#1B271B] mb-1">
                                Level Hak Akses yang Dialihkan
                              </label>
                              <select
                                value={
                                  isSoleActiveFullAccessTarget ? 'full' : handoverTransferPermission
                                }
                                disabled={isSoleActiveFullAccessTarget}
                                onChange={(e) => {
                                  setPengurusFormError(null);
                                  setHandoverTransferPermission(
                                    e.target.value === 'full' ? 'full' : 'add_only'
                                  );
                                }}
                                className="w-full min-h-[42px] rounded-xl border border-[#C6D2BF] bg-[#FFFDF8] disabled:bg-[#F6F3EA] px-3 text-xs sm:text-sm text-[#1B271B] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                              >
                                <option value="full">Akses Penuh Keuangan &amp; Master</option>
                                <option value="add_only">Monitor &amp; Pengesahan Ketua</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-[11px] font-semibold text-[#1B271B] mb-1">
                                Catatan Serah Terima (Opsional)
                              </label>
                              <input
                                type="text"
                                maxLength={140}
                                value={handoverNote}
                                onChange={(e) => setHandoverNote(e.target.value)}
                                placeholder="Contoh: Pergantian kepengurusan periode 2026–2028"
                                className="w-full min-h-[40px] rounded-xl border border-[#C6D2BF] bg-[#FFFDF8] px-3 text-xs text-[#1B271B] placeholder:text-[#8E948A] focus:border-[#2B3F29] focus:outline-none focus:ring-2 focus:ring-[#2B3F29]/20"
                              />
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="shrink-0 px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-[#F6F3EA]/70 border-t border-[#E6E2D6] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingPengurus}
                  onClick={() => {
                    setPengurusFormError(null);
                    setPengurusModalOpen(false);
                  }}
                  className="min-h-[42px] px-4 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] text-sm font-semibold text-[#4B5549] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingPengurus}
                  className="min-h-[42px] px-5 rounded-full bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-50 text-[#FFFDF8] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  {savingPengurus && <LoadingSpinner size="xs" tone="white" />}
                  <span>{savingPengurus ? 'Menyimpan...' : 'Simpan Pengurus'}</span>
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Dialog Konfirmasi Penurunan Status Pengurus ke Warga & Serah Terima */}
      {wargaDemotionConfirmOpen && (() => {
        const willTransfer =
          wasOriginalPengurusWithAccess &&
          handoverMode === 'transfer' &&
          Boolean(selectedHandoverSuccessor);
        const transferredPermLabel =
          (isSoleActiveFullAccessTarget ? 'full' : handoverTransferPermission) === 'full'
            ? 'Akses Penuh Keuangan & Master'
            : 'Monitor & Pengesahan Ketua';

        return (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[75] bg-[#182419]/70 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop"
            onClick={() => !savingPengurus && setWargaDemotionConfirmOpen(false)}
          >
            <div
              className="bg-[#FFFDF8] rounded-3xl max-w-md w-full border border-[#E6E2D6] shadow-2xl overflow-hidden animate-modal-pop"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-[#FBF6E9] border border-[#E6D9B8] flex items-center justify-center shrink-0">
                    {willTransfer ? (
                      <ArrowLeftRight className="w-5 h-5 text-[#243825]" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-[#9C6B1E]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-[#1F2A1E]">
                      {willTransfer ? 'Konfirmasi Serah Terima & Ubah ke Warga' : 'Ubah Status ke Warga?'}
                    </h3>
                    <p className="text-sm text-[#5F665D] mt-1.5 leading-relaxed">
                      Mengubah status{' '}
                      <span className="font-semibold text-[#1F2A1E]">
                        {pengurusForm.nama || pengurusForm.username}
                      </span>{' '}
                      ke <span className="font-semibold text-[#1F2A1E]">Warga</span> akan otomatis
                      mencabut akses masuk ke Portal Pengurus. Data warga tetap tersimpan aman di
                      database warga.
                    </p>
                  </div>
                </div>

                {willTransfer && selectedHandoverSuccessor && (
                  <div className="rounded-2xl border border-[#C6D2BF] bg-[#E5EEE3]/50 p-3 text-xs text-[#243825] space-y-1.5">
                    <p className="font-bold text-[#1F2A1E]">Ringkasan Serah Terima Akses:</p>
                    <p>
                      • Pengganti:{' '}
                      <span className="font-semibold">
                        {selectedHandoverSuccessor.nama} ({selectedHandoverSuccessor.jabatan})
                      </span>
                    </p>
                    <p>
                      • Hak Akses Baru:{' '}
                      <span className="font-semibold">{transferredPermLabel}</span>
                    </p>
                    {handoverNote.trim() && (
                      <p>
                        • Catatan: <span className="italic">{handoverNote.trim()}</span>
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div className="px-5 py-4 bg-[#F6F3EA]/70 border-t border-[#E6E2D6] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={savingPengurus}
                  onClick={() => setWargaDemotionConfirmOpen(false)}
                  className="min-h-[42px] px-4 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] text-sm font-semibold text-[#4B5549] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={savingPengurus}
                  onClick={() => void executeSavePengurus()}
                  className="min-h-[42px] px-5 rounded-full bg-[#2B3F29] hover:bg-[#243825] disabled:opacity-60 text-[#FFFDF8] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  {savingPengurus && <LoadingSpinner size="xs" tone="white" />}
                  <span>
                    {savingPengurus
                      ? 'Menyimpan...'
                      : willTransfer
                        ? 'Ya, Alihkan & Ubah ke Warga'
                        : 'Ya, Ubah ke Warga'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Konfirmasi Hapus Pengurus */}
      {deletePengurusTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] bg-[#182419]/65 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop"
          onClick={() => !deletingPengurus && setDeletePengurusTarget(null)}
        >
          <div
            className="bg-[#FFFDF8] rounded-3xl max-w-md w-full border border-[#E6E2D6] shadow-2xl overflow-hidden animate-modal-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5">
              <h3 className="text-base font-bold text-[#1F2A1E]">Hapus Akun Pengurus?</h3>
              <p className="text-sm text-[#5F665D] mt-2 leading-relaxed">
                Anda akan menghapus akun pengurus{' '}
                <span className="font-semibold text-[#1F2A1E]">{deletePengurusTarget.nama}</span> (
                {deletePengurusTarget.jabatan}). Unit rumah warga (jika ada) tetap aman dan tidak
                terhapus dari data IPL.
              </p>
            </div>
            <div className="px-5 py-4 bg-[#F6F3EA]/70 border-t border-[#E6E2D6] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingPengurus}
                onClick={() => setDeletePengurusTarget(null)}
                className="min-h-[42px] px-4 rounded-full border border-[#E6E2D6] bg-[#FFFDF8] text-sm font-semibold text-[#4B5549] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingPengurus}
                onClick={() => void handleConfirmDeletePengurus()}
                className="min-h-[42px] px-5 rounded-full bg-[#C87058] hover:bg-[#b55e47] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                {deletingPengurus && <LoadingSpinner size="xs" tone="white" />}
                <span>{deletingPengurus ? 'Menghapus...' : 'Ya, Hapus Pengurus'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
