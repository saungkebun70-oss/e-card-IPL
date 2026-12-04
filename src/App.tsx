import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  CreditCard,
  ReceiptText,
  Building2,
  LayoutDashboard,
  Users,
  Plus,
  TableProperties,
  AlertCircle,
  RefreshCw,
  Shield,
} from 'lucide-react';
import {
  type LogPatroli,
  type PatrolMapConfig,
  type PaymentConfig,
  type PetugasKontakDarurat,
  type SessionUser,
  type StatusEcardBulanan,
  type SystemNotification,
  type TitikPatroli,
  type TransaksiIPL,
  type Warga,
} from './types';
import { computeVerificationQueue } from './lib/verificationQueue';
import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  clearStoredSession,
  fetchAdminSnapshot,
  fetchWargaOwnData,
  loadLastActiveSession,
  loadStoredSession,
  saveStoredSession,
  subscribeAdminRealtime,
  subscribePatroliRealtime,
  type AdminSnapshot,
} from './lib/dataService';
import { LoginPortalShell } from './components/LoginPortalShell';
import { PetugasPortalPage } from './components/petugas/PetugasPortalPage';
import { AppShell, type NavItem } from './components/AppShell';
import { ToastContainer, type ToastMessage } from './components/Toast';
import { WargaHomeSlide } from './components/warga/WargaHomeSlide';
import { WargaSetorSlide } from './components/warga/WargaSetorSlide';
import { WargaRiwayatSlide } from './components/warga/WargaRiwayatSlide';
import { ProfilLingkungan } from './components/warga/ProfilLingkungan';
import { WargaProfilSlide } from './components/warga/WargaProfilSlide';
import { AdminDashboardSlide } from './components/admin/AdminDashboardSlide';
import { AdminWargaSlide } from './components/admin/AdminWargaSlide';
import { AdminKeuanganSlide } from './components/admin/AdminKeuanganSlide';
import { AdminRekapSlide } from './components/admin/AdminRekapSlide';
import { AdminLpjSlide } from './components/admin/AdminLpjSlide';
import { AdminBugReportsSlide } from './components/admin/AdminBugReportsSlide';
import {
  AdminSettingsDrawer,
  type SettingsDrawerTab,
} from './components/admin/AdminSettingsDrawer';
import type { CentralSettingPermissionMap } from './lib/accessControl';
import { KeamananSlide } from './components/KeamananSlide';
import type { ChatRoomId } from './lib/chatService';
import {
  CHAT_QUICK_OPEN_STORAGE_KEY,
  CHAT_QUICK_ROOM_STORAGE_KEY,
  CHAT_QUICK_VIEW_STORAGE_KEY,
} from './lib/chat/attachmentUtils';
import { formatBlokRumah } from './lib/format';
import { ContentLoadingState, LoadingOverlay } from './components/LoadingSpinner';
import {
  initNativeNotificationsOnLaunch,
  initNotificationAudioUnlock,
  removeCurrentDevicePushToken,
  subscribeForegroundPushToast,
} from './lib/notificationAlertService';
import { useSimulation } from './lib/simulationContext';
import {
  isSimulationEnabled,
  loadSimulationSession,
} from './lib/simulationStore';
import { SimulationTopBar } from './components/SimulationTopBar';
import { SimulationRoleModal } from './components/SimulationRoleModal';

type PortalRoute = 'warga' | 'admin' | 'petugas';

interface WargaPortalData {
  profil: Warga;
  statusBulanan: StatusEcardBulanan[];
  riwayat: TransaksiIPL[];
  notifications: SystemNotification[];
  paymentConfig: PaymentConfig;
  petugasKontak: PetugasKontakDarurat[];
  patroliFeed: LogPatroli[];
  titikPatroli: TitikPatroli[];
  patrolMapConfig?: PatrolMapConfig;
}

const REALTIME_DEBOUNCE_MS = 450;
const REALTIME_THROTTLE_MS = 800;
const REALTIME_MAX_WAIT_MS = 2000;

/**
 * Menghasilkan sidik jari ringkas (O(n)) dari data Admin agar pembaruan state
 * hanya dipicu saat terdapat perubahan data yang signifikan.
 */
function computeAdminSnapshotFingerprint(data: AdminSnapshot): string {
  const wargaSig = `${data.wargaList.length}:${data.wargaList
    .map((w) => `${w.id}|${w.blok_rumah}|${w.aktif ? 1 : 0}|${w.nominal_iuran}|${w.status_hunian}|${w.avatar_url || ''}`)
    .join(',')}`;
  const trxSig = `${data.transaksiList.length}:${data.transaksiList
    .map(
      (t) =>
        `${t.id}|${t.status_verifikasi}|${t.nominal}|${t.bendahara_approved_at || ''}|${t.ketua_approved_at || ''}|${t.verified_at || ''}`
    )
    .join(',')}`;
  const kasSig = `${data.transaksiKasList.length}:${data.transaksiKasList
    .map(
      (k) =>
        `${k.id}|${k.status_verifikasi || ''}|${k.nominal}|${k.tanggal}|${k.bendahara_approved_at || ''}|${k.ketua_approved_at || ''}`
    )
    .join(',')}`;
  const statusSig = `${data.statusList.length}:${data.statusList
    .map((s) => `${s.blok_rumah}|${s.tahun}|${s.bulan}|${s.status}`)
    .join(',')}`;
  const patroliSig = `${data.patroliFeed.length}:${data.patroliFeed
    .slice(0, 60)
    .map((p) => `${p.id}|${p.waktu_scan}|${p.status_kondisi}|${p.catatan || ''}`)
    .join(',')}`;
  const titikSig = `${data.titikPatroliList.length}:${data.titikPatroliList
    .map((t) => `${t.id}|${t.aktif ? 1 : 0}|${t.x_percent ?? ''}|${t.y_percent ?? ''}|${t.nama_lokasi}`)
    .join(',')}`;
  const petugasSig = `${data.petugasList.length}:${data.petugasList
    .map((p) => `${p.id}|${p.aktif ? 1 : 0}|${p.shift}|${p.nama}|${p.avatar_url || ''}`)
    .join(',')}`;
  const pengurusSig = `${data.pengurusList.length}:${data.pengurusList
    .map((p) => `${p.id}|${p.nama}|${p.jabatan}|${p.blok_rumah || ''}|${p.no_wa}|${p.pin_akses}|${p.aktif ? 1 : 0}`)
    .join(',')}`;
  const notifSig = `${data.notifications.length}:${data.notifications
    .slice(0, 20)
    .map((n) => n.id)
    .join(',')}`;
  const botLogSig = `${data.botLogs.length}:${data.botLogs[0]?.id || ''}`;
  const mapSig = `${data.patrolMapConfig?.updated_at || ''}|${data.patrolMapConfig?.cycle_reset_at || ''}|${data.patrolMapConfig?.map_image_url?.length || 0}`;
  const paySig = `${data.paymentConfig.updated_at}|${data.paymentConfig.qris_aktif ? 1 : 0}|${data.paymentConfig.rekening_list.length}`;
  const botSig = `${data.botConfig.aktif ? 1 : 0}|${data.botConfig.updated_at}`;

  return [
    wargaSig,
    trxSig,
    kasSig,
    statusSig,
    patroliSig,
    titikSig,
    petugasSig,
    pengurusSig,
    notifSig,
    botLogSig,
    mapSig,
    paySig,
    botSig,
  ].join('#');
}

/**
 * Menghasilkan sidik jari ringkas (O(n)) dari data Warga agar state tidak
 * diperbarui ulang apabila tidak ada perubahan signifikan pada data rumah/patroli.
 */
function computeWargaDataFingerprint(data: WargaPortalData): string {
  const profilSig = `${data.profil.id}|${data.profil.nama_warga}|${data.profil.blok_rumah}|${data.profil.aktif ? 1 : 0}|${data.profil.nominal_iuran}|${data.profil.status_hunian}|${data.profil.avatar_url || ''}`;
  const statusSig = `${data.statusBulanan.length}:${data.statusBulanan
    .map((s) => `${s.tahun}|${s.bulan}|${s.status}`)
    .join(',')}`;
  const riwayatSig = `${data.riwayat.length}:${data.riwayat
    .map((r) => `${r.id}|${r.status_verifikasi}|${r.nominal}|${r.verified_at || ''}`)
    .join(',')}`;
  const patroliSig = `${data.patroliFeed.length}:${data.patroliFeed
    .slice(0, 60)
    .map((p) => `${p.id}|${p.waktu_scan}|${p.status_kondisi}|${p.catatan || ''}`)
    .join(',')}`;
  const titikSig = `${data.titikPatroli.length}:${data.titikPatroli
    .map((t) => `${t.id}|${t.aktif ? 1 : 0}|${t.x_percent ?? ''}|${t.y_percent ?? ''}|${t.nama_lokasi}`)
    .join(',')}`;
  const notifSig = `${data.notifications.length}:${data.notifications
    .slice(0, 20)
    .map((n) => n.id)
    .join(',')}`;
  const mapSig = `${data.patrolMapConfig?.updated_at || ''}|${data.patrolMapConfig?.cycle_reset_at || ''}|${data.patrolMapConfig?.map_image_url?.length || 0}`;
  const kontakSig = `${data.petugasKontak.length}:${data.petugasKontak
    .map((k) => `${k.id}|${k.shift}|${k.no_hp}`)
    .join(',')}`;

  return [profilSig, statusSig, riwayatSig, patroliSig, titikSig, notifSig, mapSig, kontakSig].join(
    '#'
  );
}

interface CapacitorAppBridge {
  addListener(
    eventName: 'backButton',
    listenerFunc: (event: { canGoBack: boolean }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  minimizeApp?: () => Promise<void>;
}

const NativeAppPlugin = registerPlugin<CapacitorAppBridge>('App');
const BACK_OVERLAY_EVENT = 'ecard-handle-back-overlay';

function getPathForPortalRoute(route: PortalRoute): string {
  if (route === 'admin') return '/admin';
  if (route === 'petugas') return '/petugas';
  return '/';
}

function resolvePortalRouteFromPath(pathname: string): PortalRoute {
  const clean = pathname.trim().toLowerCase();
  if (clean === '/admin' || clean.startsWith('/admin/')) return 'admin';
  if (
    clean === '/petugas' ||
    clean.startsWith('/petugas/') ||
    clean === '/keamanan' ||
    clean.startsWith('/keamanan/')
  ) {
    return 'petugas';
  }
  return 'warga';
}

function resolveInitialPortalAndSession(): { route: PortalRoute; session: SessionUser | null } {
  if (typeof window === 'undefined') {
    return { route: 'warga', session: null };
  }
  try {
    if (isSimulationEnabled()) {
      const simSession = loadSimulationSession();
      if (simSession) {
        return { route: simSession.role, session: simSession };
      }
    }

    const pathname = window.location.pathname || '/';
    const pathRoute = resolvePortalRouteFromPath(pathname);
    const directSession = loadStoredSession(pathRoute);
    if (directSession) {
      return { route: pathRoute, session: directSession };
    }

    // Saat membuka ulang aplikasi / APK atau kembali ke URL utama (/),
    // pulihkan otomatis sesi akun terakhir yang masih aktif (Warga / Pengurus / Petugas)
    // agar tidak langsung keluar login sebelum tombol Keluar ditekan.
    const isRootEntry = pathname === '/' || pathname === '' || pathname === '/index.html';
    if (isRootEntry) {
      const lastActive = loadLastActiveSession();
      if (lastActive) {
        const targetPath = getPathForPortalRoute(lastActive.role);
        if (window.location.pathname !== targetPath) {
          try {
            window.history.replaceState({ ecardSessionGuard: true, route: lastActive.role }, '', targetPath);
          } catch {
            // Abaikan bila history.replaceState dibatasi WebView
          }
        }
        return { route: lastActive.role, session: lastActive };
      }
    }

    return { route: pathRoute, session: null };
  } catch {
    return { route: 'warga', session: null };
  }
}

export default function App() {
  const initialAuthRef = useRef<{ route: PortalRoute; session: SessionUser | null } | null>(null);
  if (initialAuthRef.current === null) {
    initialAuthRef.current = resolveInitialPortalAndSession();
  }

  const [portalRoute, setPortalRoute] = useState<PortalRoute>(initialAuthRef.current.route);
  const [session, setSession] = useState<SessionUser | null>(initialAuthRef.current.session);
  const [activeTab, setActiveTab] = useState<string>(() =>
    initialAuthRef.current?.session?.role === 'admin' ? 'dashboard' : 'beranda'
  );
  const [chatModalOpen, setChatModalOpen] = useState<boolean>(() => {
    try {
      if (
        typeof window !== 'undefined' &&
        initialAuthRef.current?.session &&
        initialAuthRef.current.session.role !== 'petugas'
      ) {
        return window.sessionStorage.getItem(CHAT_QUICK_OPEN_STORAGE_KEY) === 'true';
      }
    } catch {
      // Abaikan
    }
    return false;
  });
  const [initialChatRoomId, setInitialChatRoomId] = useState<ChatRoomId | null>(() => {
    try {
      if (
        typeof window !== 'undefined' &&
        initialAuthRef.current?.session &&
        initialAuthRef.current.session.role !== 'petugas' &&
        window.sessionStorage.getItem(CHAT_QUICK_OPEN_STORAGE_KEY) === 'true'
      ) {
        return (window.sessionStorage.getItem(CHAT_QUICK_ROOM_STORAGE_KEY) as ChatRoomId | null) || null;
      }
    } catch {
      // Abaikan
    }
    return null;
  });
  const isPickingAttachmentRef = useRef<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsDrawerTab>('terpusat');
  const settingsOpenRef = useRef(false);
  const sessionRef = useRef<SessionUser | null>(session);
  const portalRouteRef = useRef<PortalRoute>(portalRoute);
  const activeTabRef = useRef<string>(activeTab);
  const lastHomeBackNoticeRef = useRef<number>(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const { simVersion, resetSimData, wipeAndDisableSim } = useSimulation();
  const [simRoleModalOpen, setSimRoleModalOpen] = useState(false);
  const lastHandledSimVersionRef = useRef<number>(simVersion);

  const handleAttachmentPickingChange = useCallback((picking: boolean) => {
    isPickingAttachmentRef.current = picking;
  }, []);

  const updateChatModalOpen = useCallback((nextOpen: boolean) => {
    if (!nextOpen && isPickingAttachmentRef.current) {
      return;
    }
    setChatModalOpen(nextOpen);
    try {
      if (typeof window !== 'undefined') {
        if (nextOpen) {
          window.sessionStorage.setItem(CHAT_QUICK_OPEN_STORAGE_KEY, 'true');
        } else {
          window.sessionStorage.removeItem(CHAT_QUICK_OPEN_STORAGE_KEY);
        }
      }
    } catch {
      // Abaikan
    }
  }, []);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    portalRouteRef.current = portalRoute;
  }, [portalRoute]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  // State Portal Warga (terisolasi 1 rumah)
  const [wargaData, setWargaData] = useState<WargaPortalData | null>(null);
  const [preselectedMonth, setPreselectedMonth] = useState<number | null>(null);
  const [preselectedPetugas, setPreselectedPetugas] = useState<string | null>(null);

  // State Portal Admin
  const [adminData, setAdminData] = useState<AdminSnapshot | null>(null);

  // Sidik jari snapshot terakhir untuk menghindari pembaruan state yang tidak signifikan
  const lastAdminFingerprintRef = useRef<string | null>(null);
  const lastWargaFingerprintRef = useRef<string | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const pendingResyncRef = useRef<boolean>(false);

  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const pushToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleOptimisticAdminMutate = useCallback(
    (updater: (prev: AdminSnapshot) => AdminSnapshot) => {
      setAdminData((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        lastAdminFingerprintRef.current = computeAdminSnapshotFingerprint(next);
        return next;
      });
    },
    []
  );

  const loadPortalData = useCallback(
    async (activeSession: SessionUser, options?: { silent?: boolean; force?: boolean }) => {
      const silent = Boolean(options?.silent);
      const force = Boolean(options?.force);

      // Jika sinkronisasi sebelumnya masih berjalan, tandai untuk langsung diulang sekali setelah selesai
      // agar event realtime / pindah tab tidak pernah hilang (anti stale badge).
      if (silent && syncInFlightRef.current) {
        pendingResyncRef.current = true;
        return;
      }

      if (!silent) {
        setLoadingData(true);
        setDataError(null);
      }

      syncInFlightRef.current = true;
      try {
        if (activeSession.role === 'petugas') {
          return;
        }
        if (activeSession.role === 'warga') {
          const res = await fetchWargaOwnData(activeSession);
          if (res.error || !res.data) {
            if (!silent) setDataError(res.error || 'Gagal memuat data rumah Anda.');
          } else {
            const nextFingerprint = computeWargaDataFingerprint(res.data);
            if (force || !silent || nextFingerprint !== lastWargaFingerprintRef.current) {
              lastWargaFingerprintRef.current = nextFingerprint;
              setWargaData(res.data);
            }
            setDataError(null);
          }
        } else {
          const res = await fetchAdminSnapshot(activeSession);
          if (res.error || !res.data) {
            if (!silent) setDataError(res.error || 'Gagal memuat data Pengurus.');
          } else {
            const nextFingerprint = computeAdminSnapshotFingerprint(res.data);
            if (force || !silent || nextFingerprint !== lastAdminFingerprintRef.current) {
              lastAdminFingerprintRef.current = nextFingerprint;
              setAdminData(res.data);
            }
            setDataError(null);
          }
        }
      } finally {
        syncInFlightRef.current = false;
        if (!silent) setLoadingData(false);
        if (pendingResyncRef.current) {
          pendingResyncRef.current = false;
          const latestSession = sessionRef.current;
          if (
            latestSession &&
            latestSession.role === portalRouteRef.current &&
            latestSession.role !== 'petugas'
          ) {
            void loadPortalData(latestSession, { silent: true, force: true });
          }
        }
      }
    },
    []
  );

  const handleInAppBackAction = useCallback(
    (source: 'popstate' | 'native') => {
      const currentSession = sessionRef.current;
      const currentRoute = portalRouteRef.current;

      // Jika belum login, biarkan navigasi standar antar halaman login berjalan
      if (!currentSession || currentSession.role !== currentRoute) {
        if (source === 'popstate' && typeof window !== 'undefined') {
          const nextRoute = resolvePortalRouteFromPath(window.location.pathname);
          setPortalRoute(nextRoute);
          setSession(loadStoredSession(nextRoute));
          setSettingsOpen(false);
          lastAdminFingerprintRef.current = null;
          lastWargaFingerprintRef.current = null;
          setWargaData(null);
          setAdminData(null);
          setDataError(null);
        }
        return;
      }

      // Saat sedang login: JANGAN PERNAH keluar dari login atau berpindah ke halaman login!
      // Jika dipicu oleh tombol Back browser/WebView (popstate), pasang ulang entri guard history.
      if (source === 'popstate' && typeof window !== 'undefined') {
        const activePath = getPathForPortalRoute(currentRoute);
        window.history.pushState(
          { ecardSessionGuard: true, route: currentRoute },
          '',
          activePath
        );
      }

      // Jangan tutup modal/overlay saat pengguna sedang memilih lampiran atau memakai kamera perangkat
      if (isPickingAttachmentRef.current) {
        return;
      }

      // 1. Tutup drawer Pengaturan Admin jika sedang terbuka
      if (settingsOpenRef.current) {
        setSettingsOpen(false);
        return;
      }

      // 2. Tutup panel/drawer/modal/sub-tab aktif di AppShell, NotificationBell, atau PetugasPortalPage
      if (typeof window !== 'undefined') {
        const overlayDetail = { handled: false };
        window.dispatchEvent(new CustomEvent(BACK_OVERLAY_EVENT, { detail: overlayDetail }));
        if (overlayDetail.handled) {
          return;
        }
      }

      // 3. Jika berada di sub-tab (bukan menu utama), kembali ke menu utama portal (tetap login)
      if (currentSession.role === 'warga' && activeTabRef.current !== 'beranda') {
        setActiveTab('beranda');
        return;
      }
      if (currentSession.role === 'admin' && activeTabRef.current !== 'dashboard') {
        setActiveTab('dashboard');
        return;
      }

      // 4. Sudah berada di Menu Utama: JANGAN logout!
      // Di APK Android: tekan Back 2x cepat hanya me-minimize app ke background (login tetap tersimpan).
      // Di Browser/Web: tetap di menu utama dan beri tahu cara keluar lewat tombol Keluar / Logout.
      const now = Date.now();
      const isNativeAndroid =
        Capacitor &&
        typeof Capacitor.isNativePlatform === 'function' &&
        Capacitor.isNativePlatform() &&
        Capacitor.getPlatform() === 'android';

      if (isNativeAndroid && source === 'native' && now - lastHomeBackNoticeRef.current < 2500) {
        lastHomeBackNoticeRef.current = 0;
        if (typeof NativeAppPlugin.minimizeApp === 'function') {
          void NativeAppPlugin.minimizeApp().catch(() => {});
        }
        return;
      }

      if (now - lastHomeBackNoticeRef.current > 1800) {
        lastHomeBackNoticeRef.current = now;
        pushToast(
          'info',
          isNativeAndroid
            ? 'Sesi login tetap aktif. Tekan kembali lagi untuk ke layar HP, atau tekan tombol Keluar untuk logout.'
            : 'Anda sudah di menu utama. Untuk keluar dari akun, silakan tekan tombol Keluar / Logout.'
        );
      } else {
        lastHomeBackNoticeRef.current = now;
      }
    },
    [pushToast]
  );

  // Pasang entri guard history setiap kali sesi login aktif agar tombol Back HP/Browser tidak keluar login
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!session || session.role !== portalRoute) return;
    const activePath = getPathForPortalRoute(portalRoute);
    const currentState = window.history.state as { ecardSessionGuard?: boolean; route?: string } | null;
    if (!currentState?.ecardSessionGuard || currentState.route !== portalRoute || window.location.pathname !== activePath) {
      window.history.pushState({ ecardSessionGuard: true, route: portalRoute }, '', activePath);
    }
  }, [session, portalRoute]);

  // Tangkap tombol Back Browser / WebView (popstate)
  useEffect(() => {
    const handlePopState = () => {
      handleInAppBackAction('popstate');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [handleInAppBackAction]);

  // Tangkap tombol Back fisik/gestur Android pada APK Capacitor (@capacitor/app)
  useEffect(() => {
    let isNative = false;
    try {
      isNative = Boolean(
        Capacitor && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform()
      );
    } catch {
      isNative = false;
    }
    if (!isNative) return;

    let removed = false;
    let removeHandle: (() => Promise<void>) | null = null;

    void (async () => {
      try {
        const handle = await NativeAppPlugin.addListener('backButton', () => {
          handleInAppBackAction('native');
        });
        if (removed) {
          await handle.remove();
        } else {
          removeHandle = () => handle.remove();
        }
      } catch {
        // Abaikan jika plugin App tidak tersedia
      }
    })();

    return () => {
      removed = true;
      if (removeHandle) {
        void removeHandle().catch(() => {});
      }
    };
  }, [handleInAppBackAction]);

  // Inisialisasi audio unlock, Android Notification Channel, Service Worker Web Push & sinkronisasi FCM/APNs
  useEffect(() => {
    initNotificationAudioUnlock();
    if (!session?.is_simulation) {
      void initNativeNotificationsOnLaunch(session);
    }
  }, [session]);

  // Pastikan scroll body selalu aktif saat modal simulasi ditutup atau berpindah sesi
  useEffect(() => {
    if (typeof document !== 'undefined' && !simRoleModalOpen) {
      document.body.style.overflow = 'auto';
      document.documentElement.style.overflow = 'auto';
    }
  }, [simRoleModalOpen, session]);

  // Tampilkan toast in-app setiap kali push notification tiba saat aplikasi sedang dibuka (foreground)
  useEffect(() => {
    return subscribeForegroundPushToast((payload) => {
      const text = payload.body
        ? `${payload.title} — ${payload.body}`
        : payload.title;
      pushToast('info', text);
    });
  }, [pushToast]);

  useEffect(() => {
    if (!session || session.role !== portalRoute || session.role === 'petugas') return;
    lastAdminFingerprintRef.current = null;
    lastWargaFingerprintRef.current = null;
    setActiveTab(session.role === 'admin' ? 'dashboard' : 'beranda');
    void loadPortalData(session, { force: true });
  }, [session, portalRoute, loadPortalData]);

  useEffect(() => {
    if (!session?.is_simulation || session.role !== portalRoute || session.role === 'petugas') {
      lastHandledSimVersionRef.current = simVersion;
      return;
    }
    if (simVersion === 0 || simVersion === lastHandledSimVersionRef.current) {
      return;
    }
    lastHandledSimVersionRef.current = simVersion;
    void loadPortalData(session, { silent: true, force: true });
  }, [simVersion, session, portalRoute, loadPortalData]);

  // Sinkronisasi realtime dengan debouncing (2 detik), throttling, dan deteksi perubahan signifikan
  // Mode Simulasi sepenuhnya mem-bypass channel Supabase, polling interval, dan listener jaringan
  useEffect(() => {
    if (!session || session.is_simulation || session.role !== portalRoute || session.role === 'petugas') {
      return;
    }

    let debounceTimer: number | null = null;
    let throttleTimer: number | null = null;
    let maxWaitTimer: number | null = null;
    let lastSyncExecutedAt = 0;
    let disposed = false;

    const clearSyncTimers = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (throttleTimer !== null) {
        window.clearTimeout(throttleTimer);
        throttleTimer = null;
      }
      if (maxWaitTimer !== null) {
        window.clearTimeout(maxWaitTimer);
        maxWaitTimer = null;
      }
    };

    const runThrottledSync = () => {
      if (disposed) return;
      clearSyncTimers();

      if (document.visibilityState !== 'visible') return;
      if (isPickingAttachmentRef.current) return;
      if (session.role === 'admin' && settingsOpenRef.current) return;

      const now = Date.now();
      const elapsed = now - lastSyncExecutedAt;

      if (lastSyncExecutedAt > 0 && elapsed < REALTIME_THROTTLE_MS) {
        const remaining = REALTIME_THROTTLE_MS - elapsed;
        throttleTimer = window.setTimeout(() => {
          throttleTimer = null;
          runThrottledSync();
        }, remaining);
        return;
      }

      lastSyncExecutedAt = now;
      void loadPortalData(session, { silent: true });
    };

    const scheduleDebouncedSync = () => {
      if (disposed) return;
      if (document.visibilityState !== 'visible') return;
      if (session.role === 'admin' && settingsOpenRef.current) return;

      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        runThrottledSync();
      }, REALTIME_DEBOUNCE_MS);

      if (maxWaitTimer === null) {
        maxWaitTimer = window.setTimeout(() => {
          maxWaitTimer = null;
          runThrottledSync();
        }, REALTIME_MAX_WAIT_MS);
      }
    };

    const handleFocus = () => runThrottledSync();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        runThrottledSync();
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    let unsubscribeRealtime = () => {};
    let intervalId: number | null = null;

    // Jeda debounce & throttle dikoordinasikan terpusat di App.tsx
    // agar event realtime, focus, dan visibility digabung tanpa double-delay.
    const passthroughOptions = {
      debounceMs: 0,
      minIntervalMs: 0,
      maxWaitMs: 0,
    };

    if (session.role === 'admin') {
      unsubscribeRealtime = subscribeAdminRealtime(
        session,
        () => {
          if (!settingsOpenRef.current) {
            scheduleDebouncedSync();
          }
        },
        passthroughOptions
      );
      intervalId = window.setInterval(() => {
        if (document.visibilityState === 'visible' && !settingsOpenRef.current) {
          runThrottledSync();
        }
      }, 20000);
    } else if (session.role === 'warga') {
      unsubscribeRealtime = subscribePatroliRealtime(
        session,
        () => {
          scheduleDebouncedSync();
        },
        passthroughOptions
      );
    }

    return () => {
      disposed = true;
      clearSyncTimers();
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      unsubscribeRealtime();
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [session, portalRoute, loadPortalData]);

  const handleTabChange = useCallback(
    (nextTab: string) => {
      setActiveTab(nextTab);
      if (session && session.role === portalRoute && session.role !== 'petugas') {
        void loadPortalData(session, { silent: true, force: true });
      }
    },
    [session, portalRoute, loadPortalData]
  );

  // Single Source of Truth — perhitungan badge menu "Verifikasi" 100% identik dengan AdminDashboardSlide
  const verificationQueue = useMemo(
    () =>
      computeVerificationQueue(
        session,
        adminData?.wargaList,
        adminData?.transaksiList,
        adminData?.transaksiKasList
      ),
    [session, adminData?.wargaList, adminData?.transaksiList, adminData?.transaksiKasList]
  );
  const pendingCount = verificationQueue.actionableBadgeCount;

  const handleAvatarUpdated = useCallback(
    (nextAvatarUrl: string | null) => {
      setSession((prev) => {
        if (!prev) return prev;
        const updated: SessionUser = { ...prev, avatar_url: nextAvatarUrl };
        saveStoredSession(updated);
        return updated;
      });
      setWargaData((prev) =>
        prev
          ? {
              ...prev,
              profil: { ...prev.profil, avatar_url: nextAvatarUrl },
            }
          : prev
      );
      setAdminData((prev) =>
        prev && session?.role === 'admin'
          ? {
              ...prev,
              pengurusAccounts: prev.pengurusAccounts.map((acc) =>
                acc.username.toLowerCase() === session.blok_rumah.toLowerCase()
                  ? { ...acc, avatar_url: nextAvatarUrl }
                  : acc
              ),
            }
          : prev
      );
    },
    [session?.role, session?.blok_rumah]
  );

  const handleNavigateNotificationTarget = useCallback(
    (targetUrl: string) => {
      if (!targetUrl || !session) return;
      if (targetUrl.startsWith('settings:') && session.role === 'admin') {
        const sub = targetUrl.replace('settings:', '') as SettingsDrawerTab;
        const validSettingsTabs: SettingsDrawerTab[] = [
          'terpusat',
          'profil',
          'delegasi',
          'identitas',
          'pembayaran',
          'bot_wa',
          'arsip_drive',
          'petugas_nfc',
          'keamanan',
          'lisensi',
        ];
        setSettingsTab(validSettingsTabs.includes(sub) ? sub : 'terpusat');
        setSettingsOpen(true);
        return;
      }
      if (targetUrl.startsWith('chat:')) {
        const roomId = targetUrl.slice('chat:'.length) as ChatRoomId;
        setSettingsOpen(false);
        if (roomId) setInitialChatRoomId(roomId);
        updateChatModalOpen(true);
        return;
      }
      if (targetUrl.startsWith('tab:')) {
        const tabId = targetUrl.replace('tab:', '');
        setSettingsOpen(false);
        if (tabId === 'chat') {
          updateChatModalOpen(true);
          return;
        }
        const wargaValid = ['beranda', 'setor', 'riwayat', 'keamanan', 'lingkungan', 'profil'];
        const adminValid = ['dashboard', 'warga', 'keuangan', 'rekap', 'keamanan', 'lpj', 'laporan_bug'];
        if (session.role === 'warga' && wargaValid.includes(tabId)) {
          handleTabChange(tabId);
        } else if (session.role === 'admin' && adminValid.includes(tabId)) {
          handleTabChange(tabId);
        }
      }
    },
    [session, handleTabChange]
  );

  const handleCentralPermissionsUpdated = useCallback(
    (nextMap: CentralSettingPermissionMap) => {
      setSession((prev) => {
        if (!prev || prev.role !== 'admin') return prev;
        const current = prev.central_settings_permissions || {};
        const prevKeys = Object.keys(current);
        const nextKeys = Object.keys(nextMap);
        const unchanged =
          prevKeys.length === nextKeys.length &&
          nextKeys.every(
            (key) =>
              current[key as keyof CentralSettingPermissionMap] ===
              nextMap[key as keyof CentralSettingPermissionMap]
          );
        if (unchanged) return prev;
        const updated: SessionUser = {
          ...prev,
          central_settings_permissions: nextMap,
        };
        saveStoredSession(updated);
        return updated;
      });
    },
    []
  );

  const handleSimulationLogin = useCallback(
    (simSession: SessionUser) => {
      const nextRoute = simSession.role;
      saveStoredSession(simSession);
      lastAdminFingerprintRef.current = null;
      lastWargaFingerprintRef.current = null;
      setWargaData(null);
      setAdminData(null);
      setDataError(null);
      setSettingsOpen(false);
      setChatModalOpen(false);
      setInitialChatRoomId(null);
      setPortalRoute(nextRoute);
      setSession(simSession);
      setActiveTab(nextRoute === 'admin' ? 'dashboard' : 'beranda');
      if (typeof window !== 'undefined') {
        const activePath = getPathForPortalRoute(nextRoute);
        try {
          window.history.pushState({ ecardSessionGuard: true, route: nextRoute }, '', activePath);
        } catch {
          // Abaikan bila dibatasi WebView
        }
      }
      pushToast(
        'info',
        `Mode Simulasi aktif sebagai ${simSession.nama_warga} (${
          nextRoute === 'petugas'
            ? 'Petugas Patroli'
            : nextRoute === 'admin'
              ? simSession.jabatan || 'Pengurus'
              : simSession.blok_rumah
        }).`
      );
    },
    [pushToast]
  );

  const handleResetSimulationData = useCallback(() => {
    resetSimData();
    lastAdminFingerprintRef.current = null;
    lastWargaFingerprintRef.current = null;
    if (session && session.role !== 'petugas') {
      void loadPortalData(session, { force: true });
    }
    pushToast('info', 'Data simulasi telah direset ke kondisi awal demo.');
  }, [resetSimData, session, loadPortalData, pushToast]);

  const handleWipeAndDisableSimulation = useCallback(() => {
    wipeAndDisableSim();
    setSimRoleModalOpen(false);
    setSession(null);
    isPickingAttachmentRef.current = false;
    setChatModalOpen(false);
    setInitialChatRoomId(null);
    setSettingsOpen(false);
    lastAdminFingerprintRef.current = null;
    lastWargaFingerprintRef.current = null;
    setWargaData(null);
    setAdminData(null);
    setDataError(null);
    setPortalRoute('warga');
    if (typeof window !== 'undefined') {
      try {
        window.history.replaceState({}, '', '/');
      } catch {
        // Abaikan
      }
    }
    pushToast('success', 'Seluruh data simulasi dihapus dan tombol simulasi di login dinonaktifkan.');
  }, [wipeAndDisableSim, pushToast]);

  const handleLoginSuccess = (newSession: SessionUser) => {
    if (newSession.role !== portalRoute) return;
    saveStoredSession(newSession);
    setSession(newSession);
    if (typeof window !== 'undefined') {
      const activePath = getPathForPortalRoute(portalRoute);
      window.history.pushState({ ecardSessionGuard: true, route: portalRoute }, '', activePath);
    }
    pushToast(
      'success',
      newSession.role === 'admin'
        ? `Selamat datang, ${newSession.nama_warga} (${newSession.jabatan || 'Pengurus'} — ${
            newSession.admin_permission === 'full' ? 'Akses Penuh' : 'Akses Tambah Data'
          }).`
        : newSession.role === 'petugas'
          ? `Selamat bertugas, ${newSession.nama_warga} (${newSession.shift || 'Petugas Keamanan'}).`
          : `Selamat datang, ${newSession.nama_warga} (Blok ${
              formatBlokRumah(newSession.blok_rumah) || newSession.blok_rumah
            }).`
    );
  };

  const handleLogout = () => {
    const wasSimulation = Boolean(session?.is_simulation);
    // Hapus HANYA token perangkat ini dari user_push_tokens agar perangkat lain milik akun ini tetap aktif
    if (!wasSimulation) {
      void removeCurrentDevicePushToken(session);
    }
    clearStoredSession(session, portalRoute);
    setSession(null);
    isPickingAttachmentRef.current = false;
    setChatModalOpen(false);
    setInitialChatRoomId(null);
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(CHAT_QUICK_OPEN_STORAGE_KEY);
        window.sessionStorage.removeItem(CHAT_QUICK_ROOM_STORAGE_KEY);
        window.sessionStorage.removeItem(CHAT_QUICK_VIEW_STORAGE_KEY);
      }
    } catch {
      // Abaikan
    }
    setSettingsOpen(false);
    lastAdminFingerprintRef.current = null;
    lastWargaFingerprintRef.current = null;
    setWargaData(null);
    setAdminData(null);
    setDataError(null);
    if (typeof window !== 'undefined') {
      const loginPath = getPathForPortalRoute(portalRoute);
      window.history.replaceState({}, '', loginPath);
    }
    pushToast(
      'info',
      wasSimulation
        ? 'Anda keluar dari Mode Simulasi. Data asli Anda tetap aman.'
        : 'Anda telah keluar dari sesi portal.'
    );
  };

  const navigatePortalRoute = useCallback((nextRoute: PortalRoute) => {
    const targetPath = getPathForPortalRoute(nextRoute);
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.replaceState({}, '', targetPath);
    }
    setPortalRoute(nextRoute);
    setSession(loadStoredSession(nextRoute));
    isPickingAttachmentRef.current = false;
    setChatModalOpen(false);
    setInitialChatRoomId(null);
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(CHAT_QUICK_OPEN_STORAGE_KEY);
        window.sessionStorage.removeItem(CHAT_QUICK_ROOM_STORAGE_KEY);
        window.sessionStorage.removeItem(CHAT_QUICK_VIEW_STORAGE_KEY);
      }
    } catch {
      // Abaikan
    }
    setSettingsOpen(false);
    lastAdminFingerprintRef.current = null;
    lastWargaFingerprintRef.current = null;
    setWargaData(null);
    setAdminData(null);
    setDataError(null);
    if (typeof window !== 'undefined' && window.scrollY > 8) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  if (!session || session.role !== portalRoute) {
    return (
      <>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <LoginPortalShell
          portalRoute={portalRoute}
          onLoginSuccess={handleLoginSuccess}
          onSimulationLogin={handleSimulationLogin}
          onSwitchPortal={navigatePortalRoute}
        />
      </>
    );
  }

  // Isolasi Mutlak Portal Petugas Keamanan — Tanpa AppShell Admin/Warga sama sekali
  if (session.role === 'petugas') {
    return (
      <>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        {session.is_simulation && (
          <SimulationTopBar
            session={session}
            onOpenRolePicker={() => setSimRoleModalOpen(true)}
            onExitDemo={handleLogout}
            onResetSimData={handleResetSimulationData}
            onWipeAndDisable={handleWipeAndDisableSimulation}
          />
        )}
        <div key="portal-petugas" className="animate-page-enter">
          <PetugasPortalPage
            session={session}
            onAvatarUpdated={handleAvatarUpdated}
            onLogout={handleLogout}
            onToast={pushToast}
          />
        </div>
        <SimulationRoleModal
          open={simRoleModalOpen}
          onClose={() => setSimRoleModalOpen(false)}
          currentSession={session}
          onSelectSession={handleSimulationLogin}
        />
      </>
    );
  }

  // Konfigurasi Navigasi 5 Ikon Simetris (Dual-Ring Floating Orb Dock — Profil & menu tambahan di Glass Sidebar)
  const navItems: NavItem[] =
    session.role === 'warga'
      ? [
          { id: 'beranda', label: 'Beranda & e-Card', shortLabel: 'E-Card', icon: CreditCard, icon3d: 'ecard' },
          { id: 'riwayat', label: 'Riwayat & Kwitansi', shortLabel: 'Riwayat', icon: ReceiptText, icon3d: 'riwayat' },
          {
            id: 'setor',
            label: 'Setor Iuran IPL',
            shortLabel: 'Setor',
            icon: ArrowUpCircle,
            icon3d: 'setor',
            isCenterFab: true,
          },
          { id: 'keamanan', label: 'Keamanan & Patroli', shortLabel: 'Keamanan', icon: Shield, icon3d: 'keamanan' },
          { id: 'lingkungan', label: 'Info Lingkungan & Kas RT', shortLabel: 'Info', icon: Building2, icon3d: 'info' },
        ]
      : [
          {
            id: 'dashboard',
            label: 'Dashboard & Verifikasi',
            shortLabel: 'Dasbor',
            icon: LayoutDashboard,
            icon3d: 'dasbor',
            badgeCount: pendingCount > 0 ? pendingCount : undefined,
          },
          { id: 'warga', label: 'Master Warga & PIN', shortLabel: 'Warga', icon: Users, icon3d: 'warga' },
          {
            id: 'keuangan',
            label: 'Verifikasi & Catat Kas',
            shortLabel: 'Kas',
            icon: Plus,
            icon3d: 'plus_kas',
            isCenterFab: true,
          },
          { id: 'rekap', label: 'Rekapitulasi Bulanan', shortLabel: 'Rekap', icon: TableProperties, icon3d: 'rekap' },
          { id: 'keamanan', label: 'Keamanan & Patroli', shortLabel: 'Keamanan', icon: Shield, icon3d: 'keamanan' },
        ];

  const renderContent = () => {
    if (dataError && !wargaData && !adminData) {
      return (
        <section className="glass-card border-[#E2A898] bg-[#FFFDF8] rounded-3xl p-4 sm:p-8 text-center max-w-lg mx-auto">
          <AlertCircle className="w-10 h-10 text-[#C87058] mx-auto" />
          <h2 className="text-base font-bold text-[#1B271B] mt-3">Gagal Memuat Data</h2>
          <p className="text-sm text-[#4A554A] mt-1">{dataError}</p>
          <button
            type="button"
            onClick={() => void loadPortalData(session)}
            className="mt-5 min-h-[44px] px-5 rounded-full bg-[#2B3F29] hover:bg-[#243825] text-[#FFFDF8] text-sm font-semibold inline-flex items-center gap-2 cursor-pointer shadow-sm"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Coba Muat Ulang</span>
          </button>
        </section>
      );
    }

    if ((loadingData || (!wargaData && !adminData)) && !dataError) {
      return (
        <ContentLoadingState
          message={
            session.role === 'admin'
              ? 'Memuat Dashboard Pengurus...'
              : `Memuat Data Rumah Blok ${formatBlokRumah(session.blok_rumah) || session.blok_rumah}...`
          }
          subMessage="Mengambil status e-Card, kas, dan aktivitas terbaru dari Supabase"
        />
      );
    }

    if (session.role === 'warga' && wargaData) {
      switch (activeTab) {
        case 'beranda':
          return (
            <WargaHomeSlide
              session={session}
              profil={wargaData.profil}
              statusBulanan={wargaData.statusBulanan}
              riwayat={wargaData.riwayat}
              notifications={wargaData.notifications}
              onQuickPayMonth={(bulan) => {
                setPreselectedMonth(bulan);
                setActiveTab('setor');
              }}
              onToast={pushToast}
            />
          );
        case 'setor':
          return (
            <WargaSetorSlide
              session={session}
              profil={wargaData.profil}
              statusBulanan={wargaData.statusBulanan}
              riwayat={wargaData.riwayat}
              paymentConfig={wargaData.paymentConfig}
              preselectedMonth={preselectedMonth}
              onClearPreselected={() => setPreselectedMonth(null)}
              preselectedPetugas={preselectedPetugas}
              onClearPreselectedPetugas={() => setPreselectedPetugas(null)}
              onSuccessSubmit={async () => {
                await loadPortalData(session);
                setActiveTab('riwayat');
              }}
              onToast={pushToast}
            />
          );
        case 'riwayat':
          return (
            <WargaRiwayatSlide
              profil={wargaData.profil}
              riwayat={wargaData.riwayat}
              onGoToSetor={() => setActiveTab('setor')}
            />
          );
        case 'keamanan':
          return (
            <KeamananSlide
              role="warga"
              session={session}
              senderName={wargaData.profil.nama_warga}
              senderBlok={wargaData.profil.blok_rumah}
              petugasKontak={wargaData.petugasKontak}
              patroliFeed={wargaData.patroliFeed}
              titikPatroliList={wargaData.titikPatroli}
              patrolMapConfig={wargaData.patrolMapConfig}
              notifications={wargaData.notifications}
              isRefreshing={loadingData}
              onRefresh={() => loadPortalData(session)}
              onToast={pushToast}
            />
          );
        case 'lingkungan':
          return (
            <ProfilLingkungan
              profil={wargaData.profil}
              onSelectTitipPengurus={(petugasLabel) => {
                setPreselectedPetugas(petugasLabel);
                setActiveTab('setor');
                pushToast('info', `Metode Titip Pengurus diarahkan ke ${petugasLabel}.`);
              }}
              onToast={pushToast}
            />
          );
        case 'profil':
          return (
            <WargaProfilSlide
              session={session}
              profil={wargaData.profil}
              onAvatarUpdated={handleAvatarUpdated}
              onGoToBeranda={() => setActiveTab('beranda')}
              onOpenLingkungan={() => setActiveTab('lingkungan')}
              onGoToSetor={() => setActiveTab('setor')}
              onGoToRiwayat={() => setActiveTab('riwayat')}
              onToast={pushToast}
              onLogout={handleLogout}
            />
          );
        default:
          return null;
      }
    }

    if (session.role === 'admin' && adminData) {
      switch (activeTab) {
        case 'dashboard':
          return (
            <AdminDashboardSlide
              session={session}
              wargaList={adminData.wargaList}
              transaksiList={adminData.transaksiList}
              transaksiKasList={adminData.transaksiKasList}
              statusList={adminData.statusList}
              notifications={adminData.notifications}
              isRefreshing={loadingData}
              onRefresh={() => loadPortalData(session, { force: true })}
              onOptimisticMutate={handleOptimisticAdminMutate}
              onToast={pushToast}
              onOpenDriveSettings={() => {
                setSettingsTab('arsip_drive');
                setSettingsOpen(true);
              }}
            />
          );
        case 'warga':
          return (
            <AdminWargaSlide
              session={session}
              wargaList={adminData.wargaList}
              pengurusList={adminData.pengurusList}
              botConfig={adminData.botConfig}
              onRefresh={() => loadPortalData(session, { force: true })}
              onToast={pushToast}
            />
          );
        case 'keuangan':
          return (
            <AdminKeuanganSlide
              session={session}
              transaksiList={adminData.transaksiList}
              transaksiKasList={adminData.transaksiKasList}
              petugasList={adminData.petugasList}
              onRefresh={() => loadPortalData(session, { force: true })}
              onOptimisticMutate={handleOptimisticAdminMutate}
              onToast={pushToast}
            />
          );
        case 'rekap':
          return (
            <AdminRekapSlide
              session={session}
              wargaList={adminData.wargaList}
              statusList={adminData.statusList}
              transaksiList={adminData.transaksiList}
              transaksiKasList={adminData.transaksiKasList}
              onRefresh={() => loadPortalData(session)}
              onToast={pushToast}
            />
          );
        case 'lpj':
          return (
            <AdminLpjSlide
              isSimulation={Boolean(session.is_simulation)}
              wargaList={adminData.wargaList}
              pengurusList={adminData.pengurusList}
              statusList={adminData.statusList}
              transaksiList={adminData.transaksiList}
              transaksiKasList={adminData.transaksiKasList}
              onToast={pushToast}
            />
          );
        case 'laporan_bug':
          return (
            <AdminBugReportsSlide
              session={session}
              onToast={pushToast}
            />
          );
        case 'keamanan':
          return (
            <KeamananSlide
              role="admin"
              session={session}
              senderName={session.nama_warga}
              senderJabatan={session.jabatan || 'Pengurus'}
              petugasKontak={adminData.petugasList
                .filter((p) => p.aktif)
                .map(({ id, nama, no_hp, shift, avatar_url }) => ({
                  id,
                  nama,
                  no_hp,
                  shift,
                  avatar_url,
                }))}
              patroliFeed={adminData.patroliFeed}
              titikPatroliList={adminData.titikPatroliList}
              patrolMapConfig={adminData.patrolMapConfig}
              notifications={adminData.notifications}
              isRefreshing={loadingData}
              onRefresh={() => loadPortalData(session, { silent: true })}
              onOpenPetugasSettings={() => {
                setSettingsTab('petugas_nfc');
                setSettingsOpen(true);
              }}
              onToast={pushToast}
            />
          );
        default:
          return null;
      }
    }

    return null;
  };

  return (
    <>
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      {session.is_simulation && (
        <SimulationTopBar
          session={session}
          onOpenRolePicker={() => setSimRoleModalOpen(true)}
          onExitDemo={handleLogout}
          onResetSimData={handleResetSimulationData}
          onWipeAndDisable={handleWipeAndDisableSimulation}
        />
      )}
      <LoadingOverlay
        visible={loadingData && Boolean(wargaData || adminData)}
        message="Menyinkronkan data..."
        subMessage={
          session.is_simulation
            ? 'Memperbarui data simulasi lokal'
            : 'Memperbarui informasi terbaru dari server'
        }
      />
      <AppShell
        session={session}
        navItems={navItems}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        avatarUrl={
          session.role === 'warga'
            ? wargaData?.profil.avatar_url ?? session.avatar_url ?? null
            : session.avatar_url ?? null
        }
        onOpenProfile={() => {
          if (session.role === 'warga') {
            handleTabChange('profil');
          } else {
            setSettingsTab('profil');
            setSettingsOpen(true);
          }
        }}
        onNavigateTarget={handleNavigateNotificationTarget}
        chatOpen={chatModalOpen}
        onChatOpenChange={updateChatModalOpen}
        chatInitialRoomId={initialChatRoomId}
        isPickingAttachmentRef={isPickingAttachmentRef}
        onAttachmentPickingChange={handleAttachmentPickingChange}
        onToast={pushToast}
        onOpenSettings={
          session.role === 'admin'
            ? () => {
                setSettingsTab('terpusat');
                setSettingsOpen(true);
              }
            : undefined
        }
        onOpenStorageInfo={
          session.role === 'admin'
            ? () => {
                setSettingsTab('info_penyimpanan');
                setSettingsOpen(true);
              }
            : undefined
        }
        onLogout={handleLogout}
      >
        {dataError && (wargaData || adminData) && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800"
          >
            <span>{dataError}</span>
            <button
              type="button"
              onClick={() => void loadPortalData(session)}
              className="font-semibold underline shrink-0 cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        )}
        {renderContent()}
      </AppShell>

      <SimulationRoleModal
        open={simRoleModalOpen}
        onClose={() => setSimRoleModalOpen(false)}
        currentSession={session}
        onSelectSession={handleSimulationLogin}
      />

      {/* Drawer Pengaturan Terpusat Admin (Profil Saya, Identitas, Pembayaran, Bot WA, Petugas, Keamanan) */}
      {session.role === 'admin' && adminData && (
        <AdminSettingsDrawer
          open={settingsOpen}
          initialTab={settingsTab}
          session={session}
          paymentConfig={adminData.paymentConfig}
          botConfig={adminData.botConfig}
          botLogs={adminData.botLogs}
          wargaList={adminData.wargaList}
          pengurusAccounts={adminData.pengurusAccounts}
          statusList={adminData.statusList}
          petugasList={adminData.petugasList}
          titikPatroliList={adminData.titikPatroliList}
          patrolMapConfig={adminData.patrolMapConfig}
          onAvatarUpdated={handleAvatarUpdated}
          onCentralPermissionsUpdated={handleCentralPermissionsUpdated}
          onClose={() => setSettingsOpen(false)}
          onRefresh={() => loadPortalData(session, { silent: true })}
          onWipeAndDisableSimulation={handleWipeAndDisableSimulation}
          onToast={pushToast}
        />
      )}
    </>
  );
}
