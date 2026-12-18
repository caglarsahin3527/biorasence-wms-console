'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Scan,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  ClipboardCheck,
  ClipboardList,
  UserCheck,
  History,
  AlertTriangle,
  Clock,
  Package,
  ArrowRight,
  Lock,
  Settings,
  MapPin,
  CheckCircle2,
  Home,
  PackagePlus,
  BellRing,
  ShieldAlert,
  WifiOff,
  RefreshCw,
  X,
} from 'lucide-react';
import { Header } from '@/components/Header';
import { LoginScreen } from '@/components/LoginScreen';
import { OperationStepView, ActiveOperationMode } from '@/components/OperationStepView';
import { AuditTrail } from '@/components/AuditTrail';
import { AdminPanel } from '@/components/AdminPanel';
import { InventoryModal } from '@/components/InventoryModal';
import { ProductEntryPanel } from '@/components/ProductEntryPanel';
import { ApprovalRequestsPanel } from '@/components/ApprovalRequestsPanel';
import { QuarantineListPanel } from '@/components/QuarantineListPanel';
import { WorkOrdersPanel } from '@/components/WorkOrdersPanel';
import {
  Product,
  Transaction,
  ShelfLocation,
  WarehouseUser,
  SystemRules,
  UserRole,
  OperationRequest,
  WorkOrder,
  WorkOrderType,
  WorkOrderPriority,
  QuarantineBatchItem,
  DEFAULT_SYSTEM_RULES,
  DEFAULT_SHELVES,
  WAREHOUSE_QUARANTINE_SHELVES,
  WAREHOUSE_ZONES,
  SHELF_CAPACITY_CARTONS,
  isQuarantineShelf,
  resolveShelfZone,
  getShelfRemainingCapacity,
  isProductCriticalStock,
  getTotalStockInCartons,
  getProductDisposalDays,
  getWarehouseReferenceDate,
  getServingLabel,
  buildQuarantineList,
  canUserViewTransaction,
} from '@/data/mockData';
import {
  getSupabaseClient,
  getAuthenticatedWarehouseUser,
  fetchAllWarehouseData,
  adminCreateStaffAccount,
  adminResetStaffPassword,
  adminDeleteStaff,
  fetchOperationRequests,
  insertOperationRequest,
  updateOperationRequestStatus,
  fetchWorkOrders,
  insertWorkOrder,
  updateWorkOrderStatus,
  insertTransactionToSupabase,
  syncStockOperationAtomic,
  pingSupabaseHealth,
} from '@/lib/supabase';
import {
  NetworkSimulationMode,
  OutboxItem,
  DurableOperationPayload,
  BatchSyncPayload,
  generateClientRequestId,
  loadOutboxFromStorage,
  saveOutboxForUser,
  withNetworkTimeout,
  classifySyncError,
  computeNextRetryTimestamp,
} from '@/lib/networkSync';

type ScreenState =
  | 'HOME'
  | ActiveOperationMode
  | 'AUDIT_LOG'
  | 'ADMIN_PANEL'
  | 'PRODUCT_ENTRY'
  | 'APPROVALS'
  | 'WORK_ORDERS'
  | 'QUARANTINE';

const SCREEN_TO_SLUG: Record<ScreenState, string> = {
  HOME: '',
  SORGULAMA: 'sorgulama',
  STOK_GİRİŞİ: 'stok-girisi',
  STOK_ÇIKIŞI: 'stok-cikisi',
  TRANSFER: 'transfer',
  SAYIM_DÜZELTME: 'sayim-duzeltme',
  APPROVALS: 'onay-talepleri',
  WORK_ORDERS: 'is-emirleri',
  AUDIT_LOG: 'denetim-kaydi',
  ADMIN_PANEL: 'admin',
  PRODUCT_ENTRY: 'yeni-urun',
  QUARANTINE: 'karantina',
};

const SLUG_TO_SCREEN: Record<string, ScreenState> = {
  '': 'HOME',
  home: 'HOME',
  sorgulama: 'SORGULAMA',
  'stok-girisi': 'STOK_GİRİŞİ',
  stok_girisi: 'STOK_GİRİŞİ',
  'stok-cikisi': 'STOK_ÇIKIŞI',
  stok_cikisi: 'STOK_ÇIKIŞI',
  transfer: 'TRANSFER',
  'sayim-duzeltme': 'SAYIM_DÜZELTME',
  sayim_duzeltme: 'SAYIM_DÜZELTME',
  'onay-talepleri': 'APPROVALS',
  onay_talepleri: 'APPROVALS',
  approvals: 'APPROVALS',
  onaylar: 'APPROVALS',
  'is-emirleri': 'WORK_ORDERS',
  is_emirleri: 'WORK_ORDERS',
  'work-orders': 'WORK_ORDERS',
  work_orders: 'WORK_ORDERS',
  'denetim-kaydi': 'AUDIT_LOG',
  denetim_kaydi: 'AUDIT_LOG',
  'audit-log': 'AUDIT_LOG',
  audit_log: 'AUDIT_LOG',
  admin: 'ADMIN_PANEL',
  'admin-panel': 'ADMIN_PANEL',
  admin_panel: 'ADMIN_PANEL',
  'yeni-urun': 'PRODUCT_ENTRY',
  yeni_urun: 'PRODUCT_ENTRY',
  'product-entry': 'PRODUCT_ENTRY',
  product_entry: 'PRODUCT_ENTRY',
  karantina: 'QUARANTINE',
  'karantina-listesi': 'QUARANTINE',
  quarantine: 'QUARANTINE',
};

const SCREEN_TITLES: Record<ScreenState, string> = {
  HOME: 'Biorasence WMS • Mobil Depo ve Stok Takip Sistemi',
  SORGULAMA: 'Barkod & Stok Konum Sorgulama • Biorasence WMS',
  STOK_GİRİŞİ: 'Stok Girişi (Mal Kabul) • Biorasence WMS',
  STOK_ÇIKIŞI: 'Stok Çıkışı • Biorasence WMS',
  TRANSFER: 'Depo & Raf Transferi • Biorasence WMS',
  SAYIM_DÜZELTME: 'Sayım & Stok Düzeltme • Biorasence WMS',
  APPROVALS: 'Onay Bekleyen Talepler • Biorasence WMS',
  WORK_ORDERS: 'İş Emirleri & Saha Görev Yönetimi • Biorasence WMS',
  AUDIT_LOG: 'İşlem Denetim Kaydı • Biorasence WMS',
  ADMIN_PANEL: 'Admin Yönetim Paneli • Biorasence WMS',
  PRODUCT_ENTRY: 'Yeni Ürün Kartı Tanımlama • Biorasence WMS',
  QUARANTINE: 'Karantinaya Alınanlar Listesi (Admin) • Biorasence WMS',
};

function getScreenUrl(screen: ScreenState, modalOpen: boolean = false): string {
  if (typeof window === 'undefined') return '/';
  const slug = SCREEN_TO_SLUG[screen];
  const url = new URL(window.location.href);
  if (slug) {
    url.searchParams.set('screen', slug);
  } else {
    url.searchParams.delete('screen');
  }
  if (modalOpen) {
    url.searchParams.set('modal', 'katalog');
  } else {
    url.searchParams.delete('modal');
  }
  const search = url.searchParams.toString();
  return url.pathname + (search ? `?${search}` : '') + url.hash;
}

export default function WmsDashboard() {
  const [products, setProducts] = useState<Product[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [shelves, setShelves] = useState<ShelfLocation[]>([]);
  const [users, setUsers] = useState<WarehouseUser[]>([]);
  const [systemRules, setSystemRules] = useState<SystemRules>(DEFAULT_SYSTEM_RULES);
  const [operationRequests, setOperationRequests] = useState<OperationRequest[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);

  const [currentUser, setCurrentUser] = useState<WarehouseUser | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [preselectedLot, setPreselectedLot] = useState<string | null>(null);
  const [preselectedWorkOrderType, setPreselectedWorkOrderType] =
    useState<WorkOrderType | null>(null);
  const currentRole: UserRole = currentUser?.role || 'Depo Çalışanı';
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [simulationMode, setSimulationMode] = useState<NetworkSimulationMode>('NORMAL');
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);
  const [isSyncingOutbox, setIsSyncingOutbox] = useState<boolean>(false);
  const [isSlowNetwork, setIsSlowNetwork] = useState<boolean>(false);
  const [networkNotice, setNetworkNotice] = useState<string | null>(null);
  const [networkNoticeTone, setNetworkNoticeTone] = useState<
    'info' | 'warning' | 'success' | 'error'
  >('warning');
  const [networkPopup, setNetworkPopup] = useState<{
    kind: 'OFFLINE_QUEUED' | 'DROP_OR_TIMEOUT' | 'SLOW_SERVER' | 'CONFLICT';
    title: string;
    message: string;
    operationLabel?: string;
    detail?: string;
  } | null>(null);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);

  const outboxSyncLockRef = useRef<boolean>(false);
  const outboxItemsRef = useRef<OutboxItem[]>([]);
  const isOnlineRef = useRef<boolean>(true);
  const simulationModeRef = useRef<NetworkSimulationMode>('NORMAL');
  const currentUserRef = useRef<WarehouseUser | null>(null);

  useEffect(() => {
    outboxItemsRef.current = outboxItems;
  }, [outboxItems]);

  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  useEffect(() => {
    simulationModeRef.current = simulationMode;
  }, [simulationMode]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    if (!networkPopup) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNetworkPopup(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [networkPopup]);

  const [activeScreen, setActiveScreen] = useState<ScreenState>('HOME');
  const [isInventoryModalOpen, setIsInventoryModalOpen] = useState<boolean>(false);
  const [focusedRequestId, setFocusedRequestId] = useState<string | null>(null);
  const [focusedWorkOrderId, setFocusedWorkOrderId] = useState<string | null>(null);

  // Sayfalar ve modlar arası tarayıcı geçmişi (Browser History / Geri ve İleri Tuşları) senkronizasyonu
  const navigateToScreen = (targetScreen: ScreenState, replace: boolean = false) => {
    if (targetScreen === activeScreen) return;

    // RBAC Güvenlik Kontrolü
    if (targetScreen === 'ADMIN_PANEL' && currentRole !== 'Admin') return;
    if (targetScreen === 'QUARANTINE' && currentRole !== 'Admin') return;
    if (targetScreen === 'SAYIM_DÜZELTME' && currentRole === 'Depo Çalışanı') return;
    if (targetScreen === 'PRODUCT_ENTRY' && currentRole === 'Depo Çalışanı') return;
    // Admin operasyonel saha işlemlerine (barkod okuma, stok girişi/çıkışı, transfer, sayım düzeltme) doğrudan girmez
    if (
      currentRole === 'Admin' &&
      (targetScreen === 'SORGULAMA' ||
        targetScreen === 'STOK_GİRİŞİ' ||
        targetScreen === 'STOK_ÇIKIŞI' ||
        targetScreen === 'TRANSFER' ||
        targetScreen === 'SAYIM_DÜZELTME' ||
        targetScreen === 'PRODUCT_ENTRY')
    ) {
      return;
    }

    if (typeof window !== 'undefined') {
      const nextUrl = getScreenUrl(targetScreen, isInventoryModalOpen);
      const prevDepth =
        window.history.state && typeof window.history.state.depth === 'number'
          ? window.history.state.depth
          : 0;
      const nextDepth = replace ? prevDepth : prevDepth + 1;

      const stateObj = {
        screen: targetScreen,
        modal: isInventoryModalOpen ? 'katalog' : null,
        depth: nextDepth,
      };

      if (replace) {
        window.history.replaceState(stateObj, '', nextUrl);
      } else {
        window.history.pushState(stateObj, '', nextUrl);
      }
    }

    setActiveScreen(targetScreen);
  };

  // Proje içi geri / Ana Ekran butonları ile tarayıcı geri butonunu entegre çalıştırma
  const handleGoHome = () => {
    setSelectedProduct(null);
    if (activeScreen === 'HOME') return;

    if (typeof window !== 'undefined') {
      const currentDepth =
        window.history.state && typeof window.history.state.depth === 'number'
          ? window.history.state.depth
          : 0;

      // Uygulama içi geçmiş derinliği varsa tarayıcının geri tuşunu tetikleyerek temiz adımla dön
      if (currentDepth > 0) {
        window.history.back();
        return;
      }
    }

    navigateToScreen('HOME');
  };

  const handleOpenInventoryModal = () => {
    setIsInventoryModalOpen(true);
    if (typeof window !== 'undefined') {
      const prevDepth =
        window.history.state && typeof window.history.state.depth === 'number'
          ? window.history.state.depth
          : 0;
      const nextUrl = getScreenUrl(activeScreen, true);
      window.history.pushState(
        { screen: activeScreen, modal: 'katalog', depth: prevDepth + 1 },
        '',
        nextUrl
      );
    }
  };

  const handleCloseInventoryModal = () => {
    if (!isInventoryModalOpen) return;
    if (typeof window !== 'undefined' && window.history.state?.modal === 'katalog') {
      window.history.back();
      return;
    }
    setIsInventoryModalOpen(false);
    if (typeof window !== 'undefined') {
      const nextUrl = getScreenUrl(activeScreen, false);
      window.history.replaceState(
        { ...(window.history.state || {}), modal: null },
        '',
        nextUrl
      );
    }
  };

  // Dinamik sayfa başlığı senkronizasyonu
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = SCREEN_TITLES[activeScreen] || 'Biorasence WMS';
    }
  }, [activeScreen]);

  // Tarayıcı Geri/İleri (PopState) ve ilk URL parametresi okuma dinleyicisi
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const screenParam = params.get('screen')?.toLowerCase();
    const modalParam = params.get('modal')?.toLowerCase();

    let initialScreen: ScreenState = 'HOME';
    if (screenParam && SLUG_TO_SCREEN[screenParam]) {
      initialScreen = SLUG_TO_SCREEN[screenParam];
    }

    const initialModalOpen = modalParam === 'katalog';

    setActiveScreen(initialScreen);
    setIsInventoryModalOpen(initialModalOpen);

    // İlk sayfa yüklenişinde tarayıcı geçmiş kaydını derinlik 0 ile başlat
    window.history.replaceState(
      { screen: initialScreen, modal: initialModalOpen ? 'katalog' : null, depth: 0 },
      '',
      getScreenUrl(initialScreen, initialModalOpen)
    );

    const handlePopState = (event: PopStateEvent) => {
      const curParams = new URLSearchParams(window.location.search);
      const curScreenSlug = curParams.get('screen')?.toLowerCase();
      const curModal = curParams.get('modal')?.toLowerCase();

      let targetScreen: ScreenState = 'HOME';
      if (
        event.state?.screen &&
        Object.values(SCREEN_TO_SLUG).includes(SCREEN_TO_SLUG[event.state.screen as ScreenState])
      ) {
        targetScreen = event.state.screen as ScreenState;
      } else if (curScreenSlug && SLUG_TO_SCREEN[curScreenSlug]) {
        targetScreen = SLUG_TO_SCREEN[curScreenSlug];
      }

      const isModal = curModal === 'katalog' || event.state?.modal === 'katalog';

      setActiveScreen(targetScreen);
      setIsInventoryModalOpen(isModal);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // RBAC Access Guard: Ensure users cannot view or navigate to panels not permitted for their role
  useEffect(() => {
    if (activeScreen === 'ADMIN_PANEL' && currentRole !== 'Admin') {
      navigateToScreen('HOME', true);
    }
    if (activeScreen === 'QUARANTINE' && currentRole !== 'Admin') {
      navigateToScreen('HOME', true);
    }
    if (activeScreen === 'SAYIM_DÜZELTME' && currentRole === 'Depo Çalışanı') {
      navigateToScreen('HOME', true);
    }
    if (activeScreen === 'PRODUCT_ENTRY' && currentRole === 'Depo Çalışanı') {
      navigateToScreen('HOME', true);
    }
    if (
      currentRole === 'Admin' &&
      (activeScreen === 'SORGULAMA' ||
        activeScreen === 'STOK_GİRİŞİ' ||
        activeScreen === 'STOK_ÇIKIŞI' ||
        activeScreen === 'TRANSFER' ||
        activeScreen === 'SAYIM_DÜZELTME' ||
        activeScreen === 'PRODUCT_ENTRY')
    ) {
      navigateToScreen('HOME', true);
    }
  }, [activeScreen, currentRole]);

  const clearLocalWarehouseCache = () => {
    try {
      sessionStorage.removeItem('careup_quick_session');
      localStorage.removeItem('careup_auth_user');
      localStorage.removeItem('careup_products_v4');
      localStorage.removeItem('careup_transactions_v4');
      localStorage.removeItem('careup_shelves_v4');
      localStorage.removeItem('careup_users_v4');
      localStorage.removeItem('careup_rules_v4');
      localStorage.removeItem('careup_operation_requests_v4');
      localStorage.removeItem('careup_work_orders_v4');
    } catch {}
  };

  // Verify real Supabase Auth JWT session first; NEVER load data or trust localStorage before auth
  useEffect(() => {
    let isMounted = true;

    // Eski güvensiz localStorage oturum anahtarını temizle
    try {
      localStorage.removeItem('careup_auth_user');
      localStorage.removeItem('careup_users_v4');
    } catch {}

    async function loadWarehouseDataForUser(authenticatedUser: WarehouseUser) {
      setIsLoadingData(true);
      try {
        const remote = await fetchAllWarehouseData(
          authenticatedUser.role,
          authenticatedUser.id
        );
        if (!isMounted) return;

        let resolvedShelves = remote.shelves;
        if (resolvedShelves.length === 0) {
          if (authenticatedUser.role === 'Admin') {
            try {
              const sb = getSupabaseClient();
              const { error: seedErr } = await sb.from('shelf_locations').upsert(
                DEFAULT_SHELVES.map((s) => ({
                  id: s.id,
                  code: s.code,
                  zone: s.zone,
                  label: s.label,
                  temperature_rule: s.temperatureRule,
                  is_active: s.isActive,
                })),
                { onConflict: 'id', ignoreDuplicates: true }
              );
              if (!seedErr) {
                resolvedShelves = DEFAULT_SHELVES;
              }
            } catch {
              resolvedShelves = DEFAULT_SHELVES;
            }
          } else {
            resolvedShelves = DEFAULT_SHELVES;
          }
        } else {
          const missingZoneQuarantines = WAREHOUSE_QUARANTINE_SHELVES.filter(
            (qs) =>
              !resolvedShelves.some(
                (existing) =>
                  existing.zone === qs.zone && isQuarantineShelf(existing)
              )
          );
          if (missingZoneQuarantines.length > 0) {
            if (authenticatedUser.role === 'Admin') {
              try {
                const sb = getSupabaseClient();
                await sb.from('shelf_locations').upsert(
                  missingZoneQuarantines.map((s) => ({
                    id: s.id,
                    code: s.code,
                    zone: s.zone,
                    label: s.label,
                    temperature_rule: s.temperatureRule,
                    is_active: s.isActive,
                  })),
                  { onConflict: 'id', ignoreDuplicates: true }
                );
              } catch {}
            }
            resolvedShelves = [...resolvedShelves, ...missingZoneQuarantines];
          }
        }

        setUsers(remote.users);
        setShelves(resolvedShelves);
        setProducts(remote.products);
        setSelectedProduct((prev) =>
          prev ? remote.products.find((p) => p.id === prev.id) || null : null
        );
        setTransactions(remote.transactions);
        if (remote.systemRules) setSystemRules(remote.systemRules);
        if (remote.operationRequests !== null) {
          setOperationRequests(remote.operationRequests);
          try {
            localStorage.setItem(
              'careup_operation_requests_v4',
              JSON.stringify(remote.operationRequests)
            );
          } catch {}
        }
        if (remote.workOrders !== null) {
          setWorkOrders(remote.workOrders);
          try {
            localStorage.setItem(
              'careup_work_orders_v4',
              JSON.stringify(remote.workOrders)
            );
          } catch {}
        }

        const freshUser = remote.users.find(
          (u) => u.id === authenticatedUser.id || u.authUserId === authenticatedUser.authUserId
        );
        if (freshUser) {
          if (!freshUser.isActive) {
            await getSupabaseClient().auth.signOut();
            clearLocalWarehouseCache();
            setCurrentUser(null);
            setIsLoadingData(false);
            return;
          }
          setCurrentUser(freshUser);
        }

        setIsLoadingData(false);
        return;
      } catch (err) {
        console.warn('Supabase verileri yüklenirken bağlantı hatası:', err);
      }

      // Yalnızca oturumu doğrulanmış kullanıcı için çevrimdışı önbellek yedeği (PII/kullanıcı listesi hariç)
      try {
        const savedProducts = localStorage.getItem('careup_products_v4');
        const savedTransactions = localStorage.getItem('careup_transactions_v4');
        const savedShelves = localStorage.getItem('careup_shelves_v4');
        const savedRules = localStorage.getItem('careup_rules_v4');
        const savedRequests = localStorage.getItem('careup_operation_requests_v4');
        const savedWorkOrders = localStorage.getItem('careup_work_orders_v4');

        if (savedProducts) {
          const parsedP = JSON.parse(savedProducts);
          setProducts(parsedP);
          setSelectedProduct((prev) =>
            prev ? parsedP.find((p: Product) => p.id === prev.id) || null : null
          );
        }
        if (savedTransactions) setTransactions(JSON.parse(savedTransactions));
        if (savedShelves) {
          const parsedS: ShelfLocation[] = JSON.parse(savedShelves);
          if (parsedS.length > 0) {
            const missingZoneQuarantines = WAREHOUSE_QUARANTINE_SHELVES.filter(
              (qs) =>
                !parsedS.some(
                  (existing) => existing.zone === qs.zone && isQuarantineShelf(existing)
                )
            );
            setShelves([...parsedS, ...missingZoneQuarantines]);
          } else {
            setShelves(DEFAULT_SHELVES);
          }
        } else {
          setShelves(DEFAULT_SHELVES);
        }
        if (savedRules) setSystemRules(JSON.parse(savedRules));
        if (savedRequests) setOperationRequests(JSON.parse(savedRequests));
        if (savedWorkOrders) setWorkOrders(JSON.parse(savedWorkOrders));
      } catch {
        // Önbellek okunamazsa temiz başla
      } finally {
        if (isMounted) setIsLoadingData(false);
      }
    }

    async function initializeSecureSession() {
      setIsCheckingAuth(true);
      try {
        const { user: verifiedUser } = await getAuthenticatedWarehouseUser();
        if (!isMounted) return;

        const activeSessionUser = verifiedUser;

        if (!activeSessionUser) {
          clearLocalWarehouseCache();
          setCurrentUser(null);
          setProducts([]);
          setTransactions([]);
          setShelves([]);
          setUsers([]);
          setOperationRequests([]);
          setWorkOrders([]);
          setSelectedProduct(null);
          setIsCheckingAuth(false);
          setIsLoadingData(false);
          return;
        }

        setCurrentUser(activeSessionUser);
        setIsCheckingAuth(false);
        await loadWarehouseDataForUser(activeSessionUser);
      } catch {
        if (isMounted) {
          clearLocalWarehouseCache();
          setCurrentUser(null);
          setIsCheckingAuth(false);
          setIsLoadingData(false);
        }
      }
    }

    initializeSecureSession();

    let unsubscribeAuth: (() => void) | null = null;
    try {
      const sb = getSupabaseClient();
      const { data: authListener } = sb.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT' && isMounted) {
          clearLocalWarehouseCache();
          setCurrentUser(null);
          setProducts([]);
          setTransactions([]);
          setShelves([]);
          setUsers([]);
          setOperationRequests([]);
          setWorkOrders([]);
          setSelectedProduct(null);
        }
      });
      unsubscribeAuth = () => authListener.subscription.unsubscribe();
    } catch {}

    return () => {
      isMounted = false;
      if (unsubscribeAuth) unsubscribeAuth();
    };
  }, []);

  // Canlı Onay Talebi & Ürün Kilidi Senkronizasyonu:
  // Farklı cihaz/tarayıcıda oturum açmış Depo Sorumlusu ve Depo Çalışanlarının
  // yeni talepleri ve ürün kilitlerini otomatik görmesi için periyodik + odak senkronizasyonu.
  useEffect(() => {
    if (!currentUser || !isOnline) return;
    let isCancelled = false;

    const syncRequests = async () => {
      const hasPendingRequestWrites = outboxItemsRef.current.some(
        (x) =>
          x.type === 'OPERATION_REQUEST_CREATE' ||
          x.type === 'OPERATION_REQUEST_UPDATE'
      );
      const hasPendingWorkOrderWrites = outboxItemsRef.current.some(
        (x) => x.type === 'WORK_ORDER_CREATE' || x.type === 'WORK_ORDER_UPDATE'
      );

      const [latestReqs, latestOrders] = await Promise.all([
        fetchOperationRequests(currentRole),
        fetchWorkOrders(),
      ]);
      if (!isCancelled && latestReqs !== null && !hasPendingRequestWrites) {
        persistOperationRequests(latestReqs);
      }
      if (!isCancelled && latestOrders !== null && !hasPendingWorkOrderWrites) {
        persistWorkOrders(latestOrders);
      }
    };

    syncRequests();

    const intervalId = window.setInterval(syncRequests, 5000);
    const handleFocus = () => {
      syncRequests();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'careup_operation_requests_v4' && event.newValue) {
        try {
          const parsed: OperationRequest[] = JSON.parse(event.newValue);
          if (!isCancelled) {
            setOperationRequests(parsed);
          }
        } catch {}
      }
      if (event.key === 'careup_work_orders_v4' && event.newValue) {
        try {
          const parsedOrders: WorkOrder[] = JSON.parse(event.newValue);
          if (!isCancelled) {
            setWorkOrders(parsedOrders);
          }
        } catch {}
      }
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('storage', handleStorage);

    return () => {
      isCancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('storage', handleStorage);
    };
  }, [currentUser?.id, currentRole, isOnline, activeScreen]);

  const handleRefreshNotifications = async () => {
    if (!currentUser || !isOnline) return;
    const [latest, latestOrders] = await Promise.all([
      fetchOperationRequests(currentRole),
      fetchWorkOrders(),
    ]);
    if (latest !== null) {
      persistOperationRequests(latest);
    }
    if (latestOrders !== null) {
      persistWorkOrders(latestOrders);
    }
  };

  const handleNotificationClick = (requestId?: string) => {
    if (requestId) {
      setFocusedRequestId(requestId);
    } else {
      setFocusedRequestId(null);
    }
    navigateToScreen('APPROVALS');
  };

  const handleWorkOrderNotificationClick = (workOrderId?: string) => {
    if (workOrderId) {
      setFocusedWorkOrderId(workOrderId);
    } else {
      setFocusedWorkOrderId(null);
    }
    navigateToScreen('WORK_ORDERS');
  };

  const handleLogout = async () => {
    setCurrentUser(null);
    setProducts([]);
    setTransactions([]);
    setShelves([]);
    setUsers([]);
    setOperationRequests([]);
    setOutboxItems([]);
    setNetworkPopup(null);
    setSelectedProduct(null);
    clearLocalWarehouseCache();
    navigateToScreen('HOME', true);
    try {
      const sb = getSupabaseClient();
      await sb.auth.signOut();
    } catch {}
  };

  const persistData = (
    nextProducts: Product[],
    nextTransactions: Transaction[],
    nextShelves = shelves,
    nextUsers = users,
    nextRules = systemRules
  ) => {
    setProducts(nextProducts);
    setTransactions(nextTransactions);
    setShelves(nextShelves);
    setUsers(nextUsers);
    setSystemRules(nextRules);
    try {
      localStorage.setItem('careup_products_v4', JSON.stringify(nextProducts));
      localStorage.setItem('careup_transactions_v4', JSON.stringify(nextTransactions));
      localStorage.setItem('careup_shelves_v4', JSON.stringify(nextShelves));
      // GÜVENLİK: Personel e-posta / rol listesi (PII) localStorage'a yazılmaz
      localStorage.setItem('careup_rules_v4', JSON.stringify(nextRules));
    } catch (e) {
      console.warn('LocalStorage save warning', e);
    }
  };

  const persistOperationRequests = (nextRequests: OperationRequest[]) => {
    setOperationRequests(nextRequests);
    try {
      localStorage.setItem('careup_operation_requests_v4', JSON.stringify(nextRequests));
    } catch (e) {
      console.warn('LocalStorage requests save warning', e);
    }
  };

  const persistWorkOrders = (nextOrders: WorkOrder[]) => {
    setWorkOrders(nextOrders);
    try {
      localStorage.setItem('careup_work_orders_v4', JSON.stringify(nextOrders));
    } catch (e) {
      console.warn('LocalStorage work orders save warning', e);
    }
  };

  const refreshWarehouseData = async (overrideUser?: WarehouseUser | null) => {
    if (!isOnline) return;
    try {
      const effectiveUser = overrideUser !== undefined ? overrideUser : currentUser;
      const remote = await fetchAllWarehouseData(
        effectiveUser?.role || 'Depo Çalışanı',
        effectiveUser?.id
      );
      setUsers(remote.users);
      if (remote.shelves.length > 0) setShelves(remote.shelves);
      setProducts(remote.products);
      setTransactions(remote.transactions);
      if (remote.systemRules) setSystemRules(remote.systemRules);
      if (remote.operationRequests !== null) {
        persistOperationRequests(remote.operationRequests);
      }
      if (remote.workOrders !== null) {
        persistWorkOrders(remote.workOrders);
      }
      if (selectedProduct) {
        const updatedSel = remote.products.find((p) => p.id === selectedProduct.id) || null;
        if (updatedSel) setSelectedProduct(updatedSel);
      }
    } catch (err) {
      console.warn('Veri yenileme hatasi:', err);
    }
  };

  const handleResetToDefault = async () => {
    if (currentRole !== 'Admin') return;
    setIsLoadingData(true);
    try {
      localStorage.removeItem('careup_products_v4');
      localStorage.removeItem('careup_transactions_v4');
      localStorage.removeItem('careup_shelves_v4');
      localStorage.removeItem('careup_users_v4');
      localStorage.removeItem('careup_operation_requests_v4');
      localStorage.removeItem('careup_work_orders_v4');
      const remote = await fetchAllWarehouseData('Admin', currentUser?.id);
      setUsers(remote.users);
      setShelves(remote.shelves);
      setProducts(remote.products);
      setSelectedProduct((prev) => (prev ? remote.products.find((p) => p.id === prev.id) || null : null));
      setTransactions(remote.transactions);
      if (remote.systemRules) setSystemRules(remote.systemRules);
      if (remote.operationRequests !== null) {
        persistOperationRequests(remote.operationRequests);
      } else {
        setOperationRequests([]);
      }
      if (remote.workOrders !== null) {
        persistWorkOrders(remote.workOrders);
      } else {
        setWorkOrders([]);
      }
      setNetworkNotice('Tüm veriler Supabase veritabanından başarıyla yenilendi.');
      setTimeout(() => setNetworkNotice(null), 4000);
    } catch (err: any) {
      setNetworkNotice(`Veritabanı yenileme hatası: ${err?.message || err}`);
    } finally {
      setIsLoadingData(false);
    }
  };

  const updateOutboxState = useCallback(
    (updater: (prev: OutboxItem[]) => OutboxItem[]) => {
      setOutboxItems((prev) => {
        const next = updater(prev);
        outboxItemsRef.current = next;
        const ownerId = currentUserRef.current?.id;
        if (ownerId) {
          saveOutboxForUser(ownerId, next);
        }
        return next;
      });
    },
    []
  );

  const executeOutboxItem = useCallback(
    async (
      item: OutboxItem,
      modeOverride?: NetworkSimulationMode
    ): Promise<{ ok: boolean; kind?: 'TRANSIENT' | 'CONFLICT'; error?: string }> => {
      const effectiveMode = modeOverride ?? simulationModeRef.current;
      if (!isOnlineRef.current || effectiveMode === 'OFFLINE') {
        return {
          ok: false,
          kind: 'TRANSIENT',
          error: 'Cihaz çevrimdışı modda. İşlem kuyrukta bekliyor.',
        };
      }

      try {
        const result = await withNetworkTimeout(
          async () => {
            const p = item.payload;
            if (p.kind === 'STOCK_OPERATION') {
              const res = await syncStockOperationAtomic({
                clientRequestId: item.id,
                batches: p.batches,
                transactions: p.transactions,
                reverseTransactionId: p.reverseTransactionId,
              });
              if (!res.success) return res;
              if (p.reopenRequest) {
                const reopenRes = await updateOperationRequestStatus(
                  p.reopenRequest.requestId,
                  {
                    status: 'BEKLEMEDE',
                    reviewNote: p.reopenRequest.reviewNote,
                  },
                  p.reopenRequest.role
                );
                if (!reopenRes.success) return reopenRes;
              }
              return res;
            }

            if (p.kind === 'OPERATION_REQUEST_CREATE') {
              return await insertOperationRequest(p.request, p.role, item.id);
            }

            if (p.kind === 'OPERATION_REQUEST_UPDATE') {
              const updRes = await updateOperationRequestStatus(
                p.requestId,
                p.updates,
                p.role
              );
              if (!updRes.success) return updRes;
              if (p.rejectionLog) {
                return await insertTransactionToSupabase(
                  p.rejectionLog,
                  p.role,
                  p.rejectionLog.performedById,
                  item.id
                );
              }
              return updRes;
            }

            if (p.kind === 'WORK_ORDER_CREATE') {
              return await insertWorkOrder(p.workOrder, item.id);
            }

            if (p.kind === 'WORK_ORDER_UPDATE') {
              return await updateWorkOrderStatus(p.workOrderId, p.updates);
            }

            return { success: true };
          },
          {
            slowThresholdMs: 2000,
            timeoutMs: 8500,
            simulationMode: effectiveMode,
            onSlow: () => {
              setIsSlowNetwork(true);
              setNetworkNoticeTone('warning');
              setNetworkNotice(
                'Sunucu yanıtı gecikiyor... İşlem güvenle yerel kuyrukta korunuyor, lütfen bekleyin.'
              );
              setNetworkPopup({
                kind: 'SLOW_SERVER',
                title: 'Sunucu Yanıtı Gecikiyor',
                operationLabel: item.label,
                message:
                  'Sunucudan yanıt bekleniyor. İşleminiz yerel bellekte güvenle korunuyor; bağlantı kesilse bile kaybolmayacaktır.',
              });
            },
          }
        );

        setIsSlowNetwork(false);

        if (result.success) {
          return { ok: true };
        }

        const kind = classifySyncError(result.error);
        return {
          ok: false,
          kind,
          error: result.error || 'Sunucu senkronizasyon hatası.',
        };
      } catch (err: any) {
        setIsSlowNetwork(false);
        const msg = err?.message || String(err);
        const kind =
          err?.name === 'NetworkTransientError'
            ? 'TRANSIENT'
            : classifySyncError(msg);
        return { ok: false, kind, error: msg };
      }
    },
    []
  );

  const isOfflineState = useCallback(
    () => !isOnlineRef.current || simulationModeRef.current === 'OFFLINE',
    []
  );

  const flushOutbox = useCallback(
    async (options?: { manual?: boolean; includeConflicts?: boolean }) => {
      if (outboxSyncLockRef.current) return;
      if (!currentUserRef.current) return;
      if (isOfflineState()) return;

      const snapshot = outboxItemsRef.current;
      const now = Date.now();
      const candidates = snapshot.filter((item) => {
        if (item.status === 'FAILED_CONFLICT') {
          return Boolean(options?.includeConflicts);
        }
        if (options?.manual) return true;
        return !item.nextRetryAt || item.nextRetryAt <= now;
      });

      if (candidates.length === 0) return;

      outboxSyncLockRef.current = true;
      setIsSyncingOutbox(true);
      let syncedCount = 0;
      let conflictCount = 0;
      let transientErrorMsg: string | null = null;

      try {
        for (const item of candidates) {
          if (isOfflineState()) break;

          updateOutboxState((prev) =>
            prev.map((x) =>
              x.id === item.id ? { ...x, status: 'SYNCING' as const } : x
            )
          );

          const res = await executeOutboxItem(item);
          if (res.ok) {
            syncedCount += 1;
            updateOutboxState((prev) => prev.filter((x) => x.id !== item.id));
          } else if (res.kind === 'CONFLICT') {
            conflictCount += 1;
            updateOutboxState((prev) =>
              prev.map((x) =>
                x.id === item.id
                  ? {
                      ...x,
                      status: 'FAILED_CONFLICT' as const,
                      attempts: x.attempts + 1,
                      lastAttemptAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
                      lastError: res.error,
                    }
                  : x
              )
            );
          } else {
            transientErrorMsg = res.error || 'Ağ kesintisi devam ediyor.';
            updateOutboxState((prev) =>
              prev.map((x) => {
                if (x.id !== item.id) return x;
                const nextAttempts = x.attempts + 1;
                return {
                  ...x,
                  status: 'PENDING' as const,
                  attempts: nextAttempts,
                  lastAttemptAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
                  nextRetryAt: computeNextRetryTimestamp(nextAttempts),
                  lastError: res.error,
                };
              })
            );
            // FIFO sırasını korumak için geçici ağ hatasında sonraki öğeleri bekle
            break;
          }
        }

        if (syncedCount > 0 && conflictCount === 0 && !transientErrorMsg) {
          setNetworkPopup((cur) => (cur?.kind === 'SLOW_SERVER' ? null : cur));
          setNetworkNoticeTone('success');
          setNetworkNotice(
            `Bağlantı senkronize: Kuyrukta bekleyen ${syncedCount} adet kayıt başarıyla veritabanına işlendi.`
          );
          window.setTimeout(() => {
            setNetworkNotice((cur) =>
              cur && cur.startsWith('Bağlantı senkronize:') ? null : cur
            );
          }, 5000);
        } else if (conflictCount > 0) {
          setNetworkNoticeTone('error');
          setNetworkNotice(
            `${conflictCount} adet işlem sunucu doğrulamasından geçemedi (stok/yetki çakışması). Bağlantı merkezinden inceleyebilirsiniz.`
          );
        } else if (transientErrorMsg && options?.manual) {
          setNetworkNoticeTone('warning');
          setNetworkNotice(transientErrorMsg);
        }
      } finally {
        outboxSyncLockRef.current = false;
        setIsSyncingOutbox(false);
      }
    },
    [executeOutboxItem, isOfflineState, updateOutboxState]
  );

  const dispatchDurableWrite = useCallback(
    (params: {
      label: string;
      payload: DurableOperationPayload;
      relatedTransactionIds?: string[];
      clientRequestId?: string;
    }) => {
      const ownerId = currentUserRef.current?.id;
      if (!ownerId) return;

      const reqId = params.clientRequestId || generateClientRequestId();
      const newItem: OutboxItem = {
        id: reqId,
        ownerUserId: ownerId,
        type: params.payload.kind,
        label: params.label,
        payload: params.payload,
        relatedTransactionIds: params.relatedTransactionIds,
        status: 'PENDING',
        attempts: 0,
        createdAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
      };

      // İşlem daha sunucuya gönderilmeden önce kalıcı yerel Outbox'a yazılır (sıfır veri kaybı)
      updateOutboxState((prev) => [...prev, newItem]);

      if (!isOnlineRef.current || simulationModeRef.current === 'OFFLINE') {
        setNetworkNoticeTone('warning');
        setNetworkNotice(
          `Çevrimdışı mod: "${params.label}" yerel kuyruğa alındı. Bağlantı geldiğinde otomatik gönderilecek.`
        );
        setNetworkPopup({
          kind: 'OFFLINE_QUEUED',
          title: 'Çevrimdışı Mod — Kayıt Yerel Kuyruğa Alındı',
          operationLabel: params.label,
          message:
            'İnternet bağlantısı olmadığı için işleminiz doğrudan veritabanına iletilemedi. Veri kaybı olmaması için cihaza güvenle kaydedildi; bağlantı geldiğinde otomatik olarak aktarılacaktır.',
        });
        return;
      }

      // Zaman aşımı & kopma korumalı anlık gönderim
      void (async () => {
        updateOutboxState((prev) =>
          prev.map((x) =>
            x.id === reqId ? { ...x, status: 'SYNCING' as const } : x
          )
        );
        const res = await executeOutboxItem(newItem);
        if (res.ok) {
          updateOutboxState((prev) => prev.filter((x) => x.id !== reqId));
          setNetworkNotice((cur) =>
            cur && cur.includes('Sunucu yanıtı gecikiyor') ? null : cur
          );
          setNetworkPopup((cur) => (cur?.kind === 'SLOW_SERVER' ? null : cur));
          return;
        }

        if (res.kind === 'CONFLICT') {
          updateOutboxState((prev) =>
            prev.map((x) =>
              x.id === reqId
                ? {
                    ...x,
                    status: 'FAILED_CONFLICT' as const,
                    attempts: x.attempts + 1,
                    lastAttemptAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
                    lastError: res.error,
                  }
                : x
            )
          );
          setNetworkNoticeTone('error');
          setNetworkNotice(
            `Sunucu doğrulama hatası (${params.label}): ${res.error || 'Çakışma tespit edildi.'}`
          );
          setNetworkPopup({
            kind: 'CONFLICT',
            title: 'Senkronizasyon Çakışması',
            operationLabel: params.label,
            message:
              'İşlem sunucu doğrulamasından geçemedi. Lütfen Bağlantı & Senkronizasyon merkezinden kontrol edin.',
            detail: res.error,
          });
        } else {
          updateOutboxState((prev) =>
            prev.map((x) => {
              if (x.id !== reqId) return x;
              const nextAttempts = x.attempts + 1;
              return {
                ...x,
                status: 'PENDING' as const,
                attempts: nextAttempts,
                lastAttemptAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
                nextRetryAt: computeNextRetryTimestamp(nextAttempts),
                lastError: res.error,
              };
            })
          );
          setNetworkNoticeTone('warning');
          setNetworkNotice(
            `Bağlantı kesintisi / gecikme: "${params.label}" yerel kuyruğa alındı ve bağlantı düzelince otomatik aktarılacak.`
          );
          setNetworkPopup({
            kind: 'DROP_OR_TIMEOUT',
            title: 'Bağlantı Kesildi / Sunucu Yanıt Vermedi',
            operationLabel: params.label,
            message:
              'Kayıt gönderilirken internet bağlantısı kesildi veya sunucu yanıtı zaman aşımına uğradı. İşleminiz yerel kuyruğa güvenle kaydedildi; bağlantı düzeldiğinde otomatik olarak senkronize edilecektir.',
            detail: res.error,
          });
        }
      })();
    },
    [executeOutboxItem, isOfflineState, updateOutboxState]
  );

  // Gerçek tarayıcı online/offline olayları + kullanıcıya özel kalıcı Outbox yükleme
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    setIsOnline(browserOnline);
    isOnlineRef.current = browserOnline;

    const handleBrowserOnline = () => {
      setIsOnline(true);
      isOnlineRef.current = true;
      if (simulationModeRef.current !== 'OFFLINE') {
        void flushOutbox();
      }
    };

    const handleBrowserOffline = () => {
      setIsOnline(false);
      isOnlineRef.current = false;
      setIsSlowNetwork(false);
      setNetworkNoticeTone('warning');
      setNetworkNotice(
        'İnternet bağlantısı kesildi: İşlemler yerel kuyrukta güvenle saklanacak ve bağlantı dönünce otomatik gönderilecek.'
      );
    };

    window.addEventListener('online', handleBrowserOnline);
    window.addEventListener('offline', handleBrowserOffline);
    return () => {
      window.removeEventListener('online', handleBrowserOnline);
      window.removeEventListener('offline', handleBrowserOffline);
    };
  }, [flushOutbox]);

  useEffect(() => {
    if (!currentUser?.id) {
      setOutboxItems([]);
      outboxItemsRef.current = [];
      return;
    }
    const persisted = loadOutboxFromStorage(currentUser.id);
    setOutboxItems(persisted);
    outboxItemsRef.current = persisted;
    if (
      persisted.length > 0 &&
      isOnlineRef.current &&
      simulationModeRef.current !== 'OFFLINE'
    ) {
      void flushOutbox();
    }
  }, [currentUser?.id, flushOutbox]);

  // Bekleyen Outbox öğeleri için otomatik yeniden deneme (Exponential Backoff)
  useEffect(() => {
    if (!currentUser?.id || !isOnline || simulationMode === 'OFFLINE') return;
    if (outboxItems.length === 0) return;

    const retryInterval = window.setInterval(() => {
      if (
        (simulationModeRef.current === 'NORMAL' ||
          simulationModeRef.current === 'SLOW_SERVER') &&
        isOnlineRef.current
      ) {
        void flushOutbox();
      }
    }, 4000);

    return () => window.clearInterval(retryInterval);
  }, [currentUser?.id, isOnline, simulationMode, outboxItems.length, flushOutbox]);

  const handleChangeSimulationMode = (nextMode: NetworkSimulationMode) => {
    setSimulationMode(nextMode);
    simulationModeRef.current = nextMode;
    setIsSlowNetwork(false);

    if (nextMode === 'OFFLINE') {
      setIsOnline(false);
      isOnlineRef.current = false;
      setNetworkNoticeTone('warning');
      setNetworkNotice(
        'Çevrimdışı saha modu aktif: Yapacağınız işlemler kalıcı yerel kuyrukta saklanacaktır.'
      );
      return;
    }

    const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    setIsOnline(browserOnline);
    isOnlineRef.current = browserOnline;

    if (nextMode === 'SLOW_SERVER') {
      setNetworkNoticeTone('warning');
      setNetworkNotice(
        'Test Modu: Yavaş sunucu aktif (3.2 sn gecikme). Kayıt sırasında gecikme uyarısını gözlemleyebilirsiniz.'
      );
    } else if (nextMode === 'DROP_ON_SAVE') {
      setNetworkNoticeTone('warning');
      setNetworkNotice(
        'Test Modu: Kayıt sırasında bağlantı kopması aktif. Kayıt yaptığınızda işlem otomatik yerel kuyruğa düşecektir.'
      );
    } else {
      if (browserOnline) {
        if (outboxItemsRef.current.length > 0) {
          void flushOutbox({ manual: true });
        } else {
          setNetworkNoticeTone('success');
          setNetworkNotice('Normal çevrimiçi bağlantı aktif.');
          window.setTimeout(() => setNetworkNotice(null), 4000);
        }
        void pingSupabaseHealth();
      }
    }
  };

  const handleRetryConflictItem = (itemId: string) => {
    const target = outboxItemsRef.current.find((x) => x.id === itemId);
    if (!target) return;
    updateOutboxState((prev) =>
      prev.map((x) =>
        x.id === itemId
          ? { ...x, status: 'PENDING' as const, nextRetryAt: 0, lastError: undefined }
          : x
      )
    );
    void flushOutbox({ manual: true, includeConflicts: true });
  };

  const handleDiscardOutboxItem = (itemId: string) => {
    updateOutboxState((prev) => prev.filter((x) => x.id !== itemId));
  };

  const handleToggleNetwork = () => {
    if (isOnline && simulationMode !== 'OFFLINE') {
      handleChangeSimulationMode('OFFLINE');
    } else {
      handleChangeSimulationMode('NORMAL');
    }
  };

  const applyTransactionToStock = (
    targetProduct: Product,
    params: {
      type: 'STOK_GİRİŞİ' | 'STOK_ÇIKIŞI' | 'TRANSFER' | 'SAYIM_DÜZELTME';
      lotNumber: string;
      amount: number;
      sourceShelf: string;
      targetShelf: string;
      note: string;
      expiryDate?: string;
      allocations?: Array<{
        lotNumber: string;
        amount: number;
        sourceShelf: string;
        targetShelf?: string;
        expiryDate?: string;
      }>;
    },
    executorRole: UserRole,
    requesterInfo?: {
      id: string;
      name: string;
      code: string;
      role: UserRole;
    }
  ): { success: boolean; error?: string; transactionId?: string } => {
    const isMultiBatchExit =
      params.type === 'STOK_ÇIKIŞI' &&
      Array.isArray(params.allocations) &&
      params.allocations.length > 0;

    const isMultiShelfEntry =
      params.type === 'STOK_GİRİŞİ' &&
      Array.isArray(params.allocations) &&
      params.allocations.length > 0;

    const isMultiShelfTransfer =
      params.type === 'TRANSFER' &&
      Array.isArray(params.allocations) &&
      params.allocations.length > 0;

    const affectedLotsSet = new Set<string>();

    const updatedProducts = products.map((prod) => {
      if (prod.id !== targetProduct.id) return prod;

      const updatedBatches = [...prod.batches];

      if (isMultiBatchExit && params.allocations) {
        for (const alloc of params.allocations) {
          affectedLotsSet.add(alloc.lotNumber);
          const idx = updatedBatches.findIndex((b) => b.lotNumber === alloc.lotNumber);
          if (idx >= 0) {
            updatedBatches[idx] = {
              ...updatedBatches[idx],
              quantity: Math.max(0, updatedBatches[idx].quantity - alloc.amount),
            };
          }
        }
        return { ...prod, batches: updatedBatches };
      }

      if (isMultiShelfEntry && params.allocations) {
        params.allocations.forEach((alloc, idx) => {
          const destShelf = alloc.targetShelf || params.targetShelf;
          const existingIdx = updatedBatches.findIndex((b) => b.lotNumber === alloc.lotNumber);
          affectedLotsSet.add(alloc.lotNumber);

          if (existingIdx >= 0 && updatedBatches[existingIdx].shelfLocation === destShelf) {
            updatedBatches[existingIdx] = {
              ...updatedBatches[existingIdx],
              quantity: updatedBatches[existingIdx].quantity + alloc.amount,
              isQuarantine: isQuarantineShelf(destShelf),
            };
          } else {
            updatedBatches.push({
              batchId: `b-${Date.now()}-${idx + 1}`,
              lotNumber: alloc.lotNumber,
              expiryDate: alloc.expiryDate || params.expiryDate || '2027-12-31',
              quantity: alloc.amount,
              shelfLocation: destShelf,
              isQuarantine: isQuarantineShelf(destShelf),
            });
          }
        });
        return { ...prod, batches: updatedBatches };
      }

      if (isMultiShelfTransfer && params.allocations) {
        const sourceIdx = updatedBatches.findIndex((b) => b.lotNumber === params.lotNumber);
        const sourceBatch = sourceIdx >= 0 ? updatedBatches[sourceIdx] : null;
        const totalMoved = params.allocations.reduce((sum, a) => sum + a.amount, 0);
        const remainingOnSource = sourceBatch ? Math.max(0, sourceBatch.quantity - totalMoved) : 0;

        affectedLotsSet.add(params.lotNumber);

        if (sourceIdx >= 0 && sourceBatch) {
          if (remainingOnSource > 0) {
            updatedBatches[sourceIdx] = {
              ...sourceBatch,
              quantity: remainingOnSource,
            };
          } else {
            // Tüm parti taşınıyorsa ilk hedef rafa kaynak kaydı geçir
            const firstAlloc = params.allocations[0];
            const firstDest = firstAlloc.targetShelf || params.targetShelf;
            updatedBatches[sourceIdx] = {
              ...sourceBatch,
              quantity: firstAlloc.amount,
              shelfLocation: firstDest,
              isQuarantine: isQuarantineShelf(firstDest),
            };
          }
        }

        params.allocations.forEach((alloc, idx) => {
          if (remainingOnSource === 0 && idx === 0 && sourceIdx >= 0) {
            return; // İlk hedef zaten kaynak batch üzerine taşındı
          }
          const destShelf = alloc.targetShelf || params.targetShelf;
          let targetLot = alloc.lotNumber;
          // Kaynak lot hala rafta duruyorsa çakışmayı önle
          if (
            remainingOnSource > 0 &&
            targetLot === params.lotNumber
          ) {
            targetLot = `${params.lotNumber}-T${idx + 1}`;
          }
          affectedLotsSet.add(targetLot);

          const existingDestIdx = updatedBatches.findIndex(
            (b) => b.lotNumber === targetLot && b.shelfLocation === destShelf
          );
          if (existingDestIdx >= 0) {
            updatedBatches[existingDestIdx] = {
              ...updatedBatches[existingDestIdx],
              quantity: updatedBatches[existingDestIdx].quantity + alloc.amount,
              isQuarantine: isQuarantineShelf(destShelf),
            };
          } else {
            updatedBatches.push({
              batchId: `b-${Date.now()}-${idx + 1}`,
              lotNumber: targetLot,
              expiryDate: alloc.expiryDate || sourceBatch?.expiryDate || params.expiryDate || '2027-12-31',
              quantity: alloc.amount,
              shelfLocation: destShelf,
              isQuarantine: isQuarantineShelf(destShelf),
            });
          }
        });

        return { ...prod, batches: updatedBatches };
      }

      const existingBatchIndex = updatedBatches.findIndex(
        (b) => b.lotNumber === params.lotNumber
      );
      affectedLotsSet.add(params.lotNumber);

      if (params.type === 'STOK_GİRİŞİ') {
        if (existingBatchIndex >= 0 && updatedBatches[existingBatchIndex].shelfLocation === params.targetShelf) {
          updatedBatches[existingBatchIndex] = {
            ...updatedBatches[existingBatchIndex],
            quantity: updatedBatches[existingBatchIndex].quantity + params.amount,
            shelfLocation: params.targetShelf,
          };
        } else if (existingBatchIndex >= 0) {
          updatedBatches[existingBatchIndex] = {
            ...updatedBatches[existingBatchIndex],
            quantity: updatedBatches[existingBatchIndex].quantity + params.amount,
            shelfLocation: params.targetShelf,
            isQuarantine: isQuarantineShelf(params.targetShelf),
          };
        } else {
          updatedBatches.push({
            batchId: `b-${Date.now()}`,
            lotNumber: params.lotNumber,
            expiryDate: params.expiryDate || '2027-12-31',
            quantity: params.amount,
            shelfLocation: params.targetShelf,
            isQuarantine: isQuarantineShelf(params.targetShelf),
          });
        }
      } else if (params.type === 'STOK_ÇIKIŞI') {
        if (existingBatchIndex >= 0) {
          const currentQty = updatedBatches[existingBatchIndex].quantity;
          updatedBatches[existingBatchIndex] = {
            ...updatedBatches[existingBatchIndex],
            quantity: Math.max(0, currentQty - params.amount),
          };
        }
      } else if (params.type === 'TRANSFER') {
        if (existingBatchIndex >= 0) {
          const srcBatch = updatedBatches[existingBatchIndex];
          if (params.amount > 0 && params.amount < srcBatch.quantity) {
            // Kısmi raf/ambar transferi: kalanı kaynak rafta bırak, taşınanı yeni partiye aç
            updatedBatches[existingBatchIndex] = {
              ...srcBatch,
              quantity: srcBatch.quantity - params.amount,
            };
            let splitLot = `${srcBatch.lotNumber}-T1`;
            let suffix = 1;
            while (updatedBatches.some((b) => b.lotNumber === splitLot)) {
              suffix += 1;
              splitLot = `${srcBatch.lotNumber}-T${suffix}`;
            }
            affectedLotsSet.add(splitLot);
            updatedBatches.push({
              batchId: `b-${Date.now()}`,
              lotNumber: splitLot,
              expiryDate: srcBatch.expiryDate,
              quantity: params.amount,
              shelfLocation: params.targetShelf,
              isQuarantine: isQuarantineShelf(params.targetShelf),
            });
          } else {
            updatedBatches[existingBatchIndex] = {
              ...srcBatch,
              shelfLocation: params.targetShelf,
              isQuarantine: isQuarantineShelf(params.targetShelf),
            };
          }
        }
      } else if (params.type === 'SAYIM_DÜZELTME') {
        if (existingBatchIndex >= 0) {
          updatedBatches[existingBatchIndex] = {
            ...updatedBatches[existingBatchIndex],
            quantity: params.amount,
          };
        }
      }

      return { ...prod, batches: updatedBatches };
    });

    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const createdTransactions: Transaction[] = [];

    const actorId = currentUser?.id;
    const actorName = currentUser?.name;
    const actorCode = currentUser?.employeeCode;

    if (isMultiBatchExit && params.allocations) {
      const splitSummary =
        params.allocations.length > 1
          ? ` [FEFO Otomatik Bölünmüş Çıkış: ${params.allocations
              .map((a) => `${a.lotNumber} (${a.amount})`)
              .join(' + ')}]`
          : '';

      params.allocations.forEach((alloc, idx) => {
        createdTransactions.push({
          id: `TRX-${Math.floor(10000 + Math.random() * 90000)}-${idx + 1}`,
          timestamp,
          type: 'STOK_ÇIKIŞI',
          productSku: targetProduct.sku,
          productName: targetProduct.name,
          lotNumber: alloc.lotNumber,
          amount: alloc.amount,
          unit: targetProduct.unit,
          sourceShelf: alloc.sourceShelf,
          targetShelf: params.targetShelf,
          userRole: executorRole,
          performedById: actorId,
          performedByName: actorName,
          performedByCode: actorCode,
          requestedById: requesterInfo?.id,
          requestedByName: requesterInfo?.name,
          requestedByCode: requesterInfo?.code,
          requestedByRole: requesterInfo?.role,
          note: `${params.note}${splitSummary}`,
        });
      });
    } else if ((isMultiShelfEntry || isMultiShelfTransfer) && params.allocations) {
      params.allocations.forEach((alloc, idx) => {
        createdTransactions.push({
          id: `TRX-${Math.floor(10000 + Math.random() * 90000)}-${idx + 1}`,
          timestamp,
          type: params.type,
          productSku: targetProduct.sku,
          productName: targetProduct.name,
          lotNumber: alloc.lotNumber,
          amount: alloc.amount,
          unit: targetProduct.unit,
          sourceShelf: alloc.sourceShelf,
          targetShelf: alloc.targetShelf || params.targetShelf,
          userRole: executorRole,
          performedById: actorId,
          performedByName: actorName,
          performedByCode: actorCode,
          requestedById: requesterInfo?.id,
          requestedByName: requesterInfo?.name,
          requestedByCode: requesterInfo?.code,
          requestedByRole: requesterInfo?.role,
          note: params.note,
        });
      });
    } else {
      createdTransactions.push({
        id: `TRX-${Math.floor(10000 + Math.random() * 90000)}`,
        timestamp,
        type: params.type,
        productSku: targetProduct.sku,
        productName: targetProduct.name,
        lotNumber: params.lotNumber,
        amount: params.amount,
        unit: targetProduct.unit,
        sourceShelf: params.sourceShelf,
        targetShelf: params.targetShelf,
        userRole: executorRole,
        performedById: actorId,
        performedByName: actorName,
        performedByCode: actorCode,
        requestedById: requesterInfo?.id,
        requestedByName: requesterInfo?.name,
        requestedByCode: requesterInfo?.code,
        requestedByRole: requesterInfo?.role,
        note: params.note,
      });
    }

    const newTransactionsList = [...createdTransactions, ...transactions];
    persistData(updatedProducts, newTransactionsList);

    if (selectedProduct && selectedProduct.id === targetProduct.id) {
      const refreshed = updatedProducts.find((p) => p.id === targetProduct.id) || null;
      setSelectedProduct(refreshed);
    }

    // Kalıcı Outbox üzerinden atomik + idempotent + iyimser kilitli (Lost Update korumalı) Supabase senkronizasyonu
    const targetProd = updatedProducts.find((p) => p.id === targetProduct.id);
    const affectedLotNumbers = Array.from(affectedLotsSet);
    const batchPayloads: BatchSyncPayload[] = affectedLotNumbers
      .map((lotNum): BatchSyncPayload | null => {
        const targetBatch = targetProd?.batches.find((b) => b.lotNumber === lotNum);
        if (!targetBatch) return null;
        const previousBatch = targetProduct.batches.find((b) => b.lotNumber === lotNum);
        return {
          batchId: targetBatch.batchId,
          productId: targetProduct.id,
          lotNumber: targetBatch.lotNumber,
          expiryDate: targetBatch.expiryDate,
          quantity: targetBatch.quantity,
          expectedQuantity: previousBatch ? previousBatch.quantity : null,
          shelfLocation: targetBatch.shelfLocation,
          isQuarantine: targetBatch.isQuarantine,
        };
      })
      .filter((b): b is BatchSyncPayload => b !== null);

    dispatchDurableWrite({
      label: `${params.type.replace('_', ' ')}: ${targetProduct.name} (${params.amount} Koli)`,
      payload: {
        kind: 'STOCK_OPERATION',
        batches: batchPayloads,
        transactions: createdTransactions,
      },
      relatedTransactionIds: createdTransactions.map((t) => t.id),
    });

    return { success: true, transactionId: createdTransactions[0]?.id };
  };

  const handleExecuteTransaction = (params: {
    type: 'STOK_GİRİŞİ' | 'STOK_ÇIKIŞI' | 'TRANSFER' | 'SAYIM_DÜZELTME';
    lotNumber: string;
    amount: number;
    sourceShelf: string;
    targetShelf: string;
    note: string;
    expiryDate?: string;
    allocations?: Array<{
      lotNumber: string;
      amount: number;
      sourceShelf: string;
      targetShelf?: string;
      expiryDate?: string;
    }>;
  }): { success: boolean; error?: string; isPendingApproval?: boolean; requestId?: string } => {
    if (!selectedProduct) return { success: false, error: 'Ürün seçilmedi' };

    // RBAC Security Guard: Depo Çalışanı cannot execute SAYIM_DÜZELTME
    if (params.type === 'SAYIM_DÜZELTME' && currentRole === 'Depo Çalışanı') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Sayım düzeltme ve mutabakat yetkisi yalnızca Depo Sorumlusu ve Admin rollerine aittir.',
      };
    }

    // Sabit 20 Koli Raf Kapasitesi Koruması (STOK_GİRİŞİ ve TRANSFER için)
    if (params.type === 'STOK_GİRİŞİ' || params.type === 'TRANSFER') {
      const targetPlacements =
        Array.isArray(params.allocations) && params.allocations.length > 0
          ? params.allocations.map((a) => ({
              shelf: a.targetShelf || params.targetShelf,
              amount: a.amount,
            }))
          : [{ shelf: params.targetShelf, amount: params.amount }];

      const plannedPerShelf = new Map<string, number>();
      for (const p of targetPlacements) {
        plannedPerShelf.set(p.shelf, (plannedPerShelf.get(p.shelf) || 0) + p.amount);
      }
      for (const [shelfCode, addedQty] of Array.from(plannedPerShelf.entries())) {
        const freeCap = getShelfRemainingCapacity(shelfCode, products, SHELF_CAPACITY_CARTONS);
        if (addedQty > freeCap) {
          return {
            success: false,
            error: `Raf Kapasitesi Aşıldı: ${shelfCode} rafında yalnızca ${freeCap} Koli boşluk bulunuyor (Maksimum ${SHELF_CAPACITY_CARTONS} Koli/Raf). Talep edilen ${addedQty} Koli doğrudan yerleştirilemez.`,
          };
        }
      }
    }

    // Karantina İzolasyon Kuralı:
    // - Karantinada bulunan partiler yalnızca Karantina raflarına taşınabilir.
    // - A1, B2, C1 ambarlarındaki karantina bölümlerinde bulunan ürünler yalnızca A1, B2, C1 karantina bölümleri arasında transfer edilebilir.
    if (params.type === 'TRANSFER') {
      const targetBatch = selectedProduct.batches.find((b) => b.lotNumber === params.lotNumber);
      const sourceShelfCode = targetBatch?.shelfLocation || params.sourceShelf;
      const transferTargets =
        Array.isArray(params.allocations) && params.allocations.length > 0
          ? params.allocations.map((a) => a.targetShelf || params.targetShelf)
          : [params.targetShelf];

      for (const destCode of transferTargets) {
        if (destCode === sourceShelfCode) {
          return {
            success: false,
            error: `Aynı Rafa Transfer Engeli: Seçili parti zaten ${sourceShelfCode} konumundadır.`,
          };
        }

        const sourceZone = resolveShelfZone(sourceShelfCode, shelves, selectedProduct.zone);
        const targetShelfObj = shelves.find((s) => s.code === destCode);
        const targetZone = targetShelfObj
          ? targetShelfObj.zone
          : resolveShelfZone(destCode, shelves, sourceZone);

        const isSourceQuarantine =
          Boolean(targetBatch?.isQuarantine) || isQuarantineShelf(sourceShelfCode);
        const isTargetQuarantine = isQuarantineShelf(targetShelfObj || destCode);

        if (isSourceQuarantine && !isTargetQuarantine) {
          return {
            success: false,
            error:
              'Karantina Kısıtı: Karantinada bulunan ürünler yalnızca Karantina rafları arasında taşınabilir. Diğer depo veya aktif raflara aktarım kapalıdır.',
          };
        }

        const isSourceAbcQuarantine =
          isSourceQuarantine && WAREHOUSE_ZONES.includes(sourceZone as 'A1' | 'B2' | 'C1');
        if (
          isSourceAbcQuarantine &&
          (!isTargetQuarantine || !WAREHOUSE_ZONES.includes(targetZone as 'A1' | 'B2' | 'C1'))
        ) {
          return {
            success: false,
            error:
              'A/B/C Ambar Karantina Kısıtı: A1, B2 ve C1 ambarlarının karantina bölümlerindeki ürünler yalnızca A1, B2 ve C1 ambarlarının karantina bölümleri arasında transfer edilebilir.',
          };
        }
      }
    }

    // HİYERARŞİK ONAY AKIŞI:
    // Depo Çalışanı rolündeki kişi transfer, stok girişi ve stok çıkışında doğrudan stok değiştiremez;
    // Depo Sorumlusuna onay isteği gönderir.
    if (
      currentRole === 'Depo Çalışanı' &&
      (params.type === 'STOK_GİRİŞİ' ||
        params.type === 'STOK_ÇIKIŞI' ||
        params.type === 'TRANSFER')
    ) {
      const existingExitLock = operationRequests.find(
        (r) =>
          r.status === 'BEKLEMEDE' &&
          r.type === 'STOK_ÇIKIŞI' &&
          r.productId === selectedProduct.id
      );

      // Başka bir depo çalışanı bu ürün için çıkış talebi gönderdiyse, onay alınmadan işlem yapılamaz!
      if (existingExitLock && existingExitLock.requestedById !== currentUser?.id) {
        return {
          success: false,
          error: `Ürün İşleme Kilitli: ${existingExitLock.requestedByName} (${existingExitLock.requestedByCode}) tarafından gönderilmiş ve Depo Sorumlusu onayını bekleyen bir ürün çıkışı talebi (#${existingExitLock.id}) bulunmaktadır. Onay alınmadan başka bir depo çalışanı bu ürün üzerinde işlem yapamaz.`,
        };
      }

      // Aynı çalışan aynı ürün için ikinci bir bekleyen çıkış talebi gönderemez
      if (
        existingExitLock &&
        existingExitLock.requestedById === currentUser?.id &&
        params.type === 'STOK_ÇIKIŞI'
      ) {
        return {
          success: false,
          error: `Bu ürün için zaten onay bekleyen bir ürün çıkışı talebiniz (#${existingExitLock.id}) bulunmaktadır.`,
        };
      }

      const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 16);
      const newRequest: OperationRequest = {
        id: `REQ-${Math.floor(10000 + Math.random() * 90000)}`,
        type: params.type,
        status: 'BEKLEMEDE',
        productId: selectedProduct.id,
        productSku: selectedProduct.sku,
        productName: selectedProduct.name,
        productUnit: selectedProduct.unit,
        lotNumber: params.lotNumber,
        amount: params.amount,
        sourceShelf: params.sourceShelf,
        targetShelf: params.targetShelf,
        expiryDate: params.expiryDate,
        allocations: params.allocations,
        note: params.note,
        requestedById: currentUser?.id || 'unknown',
        requestedByName: currentUser?.name || 'Depo Çalışanı',
        requestedByCode: currentUser?.employeeCode || '-',
        requestedByRole: currentRole,
        createdAt: timestamp,
      };

      const nextRequests = [newRequest, ...operationRequests];
      persistOperationRequests(nextRequests);

      dispatchDurableWrite({
        label: `Onay Talebi: ${selectedProduct.name} (${params.amount} Koli)`,
        payload: {
          kind: 'OPERATION_REQUEST_CREATE',
          request: newRequest,
          role: currentRole,
        },
      });

      return {
        success: true,
        isPendingApproval: true,
        requestId: newRequest.id,
      };
    }

    // DEPO SORUMLUSU ve ADMİN: Yetkili oldukları için ek onaya veya isteğe gerek kalmadan doğrudan uygular.
    return applyTransactionToStock(selectedProduct, params, currentRole);
  };

  const handleApproveRequest = (
    requestId: string,
    reviewNote?: string
  ): { success: boolean; error?: string } => {
    if (currentRole !== 'Depo Sorumlusu' && currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Talepleri yalnızca Depo Sorumlusu veya Admin onaylayabilir.',
      };
    }

    const req = operationRequests.find((r) => r.id === requestId);
    if (!req) return { success: false, error: 'Talep bulunamadı.' };
    if (req.status !== 'BEKLEMEDE') {
      return { success: false, error: 'Bu talep zaten sonuçlandırılmış.' };
    }

    const targetProduct = products.find((p) => p.id === req.productId);
    if (!targetProduct) {
      return { success: false, error: 'İlgili ürün katalogda bulunamadı.' };
    }

    // Onay anında güncel stok ve parti doğrulaması
    let resolvedAllocations = req.allocations;
    if (req.type === 'STOK_ÇIKIŞI') {
      if (resolvedAllocations && resolvedAllocations.length > 0) {
        const hasEnoughInAllocs = resolvedAllocations.every((alloc) => {
          const b = targetProduct.batches.find((x) => x.lotNumber === alloc.lotNumber);
          return b && b.quantity >= alloc.amount;
        });

        if (!hasEnoughInAllocs) {
          // Canlı FEFO stokundan yeniden hesapla
          const today = new Date(getWarehouseReferenceDate());
          const disposalThreshold = getProductDisposalDays(
            targetProduct,
            systemRules.minExpiryDaysForExit
          );
          const eligible = [...targetProduct.batches]
            .filter((b) => {
              const days = Math.ceil(
                (new Date(b.expiryDate).getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
              );
              return (
                b.quantity > 0 &&
                !b.isQuarantine &&
                !b.shelfLocation.includes('KARANTINA') &&
                days > disposalThreshold
              );
            })
            .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());

          const totalAvailable = eligible.reduce((s, b) => s + b.quantity, 0);
          if (totalAvailable < req.amount) {
            return {
              success: false,
              error: `Yetersiz Güncel Stok: Talep edilen ${req.amount} Koli çıkış için sevkiyata uygun yalnızca ${totalAvailable} Koli stok kaldı.`,
            };
          }

          let remaining = req.amount;
          const recalc: Array<{
            lotNumber: string;
            amount: number;
            sourceShelf: string;
            expiryDate?: string;
          }> = [];
          for (const b of eligible) {
            if (remaining <= 0) break;
            const take = Math.min(b.quantity, remaining);
            if (take > 0) {
              recalc.push({
                lotNumber: b.lotNumber,
                amount: take,
                sourceShelf: b.shelfLocation,
                expiryDate: b.expiryDate,
              });
              remaining -= take;
            }
          }
          resolvedAllocations = recalc;
        }
      } else {
        const b = targetProduct.batches.find((x) => x.lotNumber === req.lotNumber);
        if (!b || b.quantity < req.amount) {
          return {
            success: false,
            error: `Yetersiz Güncel Stok: ${req.lotNumber} partisinde talep edilen ${req.amount} Koli miktar bulunmuyor.`,
          };
        }
      }
    } else if (req.type === 'STOK_GİRİŞİ' || req.type === 'TRANSFER') {
      if (req.type === 'TRANSFER') {
        const b = targetProduct.batches.find((x) => x.lotNumber === req.lotNumber);
        if (!b) {
          return {
            success: false,
            error: `Transfer edilecek parti (${req.lotNumber}) bulunamadı.`,
          };
        }
        const sourceZone = resolveShelfZone(b.shelfLocation, shelves, targetProduct.zone);
        const destCodes =
          Array.isArray(req.allocations) && req.allocations.length > 0
            ? req.allocations.map((a) => a.targetShelf || req.targetShelf)
            : [req.targetShelf];

        for (const destCode of destCodes) {
          const targetShelfObj = shelves.find((s) => s.code === destCode);
          const targetZone = targetShelfObj
            ? targetShelfObj.zone
            : resolveShelfZone(destCode, shelves, sourceZone);
          const isSourceQuarantine = Boolean(b.isQuarantine) || isQuarantineShelf(b.shelfLocation);
          const isTargetQuarantine = isQuarantineShelf(targetShelfObj || destCode);

          if (isSourceQuarantine && !isTargetQuarantine) {
            return {
              success: false,
              error:
                'Karantina Kısıtı: Parti şu anda karantinada bulunduğu için normal rafa transfer onaylanamaz.',
            };
          }
          if (
            isSourceQuarantine &&
            WAREHOUSE_ZONES.includes(sourceZone as 'A1' | 'B2' | 'C1') &&
            (!isTargetQuarantine || !WAREHOUSE_ZONES.includes(targetZone as 'A1' | 'B2' | 'C1'))
          ) {
            return {
              success: false,
              error:
                'A/B/C Ambar Karantina Kısıtı: A1, B2 ve C1 karantina bölümlerindeki ürünler yalnızca A1, B2 ve C1 karantina bölümlerine aktarılabilir.',
            };
          }
        }
      }

      // Onay anında güncel 20 Koli raf kapasitesi doğrulaması
      const plannedPlacements =
        Array.isArray(req.allocations) && req.allocations.length > 0
          ? req.allocations.map((a) => ({
              shelf: a.targetShelf || req.targetShelf,
              amount: a.amount,
            }))
          : [{ shelf: req.targetShelf, amount: req.amount }];

      const plannedPerShelf = new Map<string, number>();
      for (const p of plannedPlacements) {
        plannedPerShelf.set(p.shelf, (plannedPerShelf.get(p.shelf) || 0) + p.amount);
      }
      for (const [shelfCode, addedQty] of Array.from(plannedPerShelf.entries())) {
        const freeCap = getShelfRemainingCapacity(shelfCode, products, SHELF_CAPACITY_CARTONS);
        if (addedQty > freeCap) {
          return {
            success: false,
            error: `Güncel Raf Kapasitesi Yetersiz: ${shelfCode} rafında şu anda yalnızca ${freeCap} Koli boşluk kaldı (Maksimum ${SHELF_CAPACITY_CARTONS} Koli/Raf).`,
          };
        }
      }
    }

    const approverName = currentUser?.name || currentRole;
    const combinedNote = `[Talep #${req.id} • Talep Eden: ${req.requestedByName} (${req.requestedByCode}) • Onaylayan: ${approverName} (${currentRole})] ${req.note}${
      reviewNote ? ` • Onay Notu: ${reviewNote}` : ''
    }`;

    const execResult = applyTransactionToStock(
      targetProduct,
      {
        type: req.type,
        lotNumber:
          req.type === 'STOK_ÇIKIŞI' && resolvedAllocations && resolvedAllocations.length > 0
            ? resolvedAllocations.map((a) => a.lotNumber).join(', ')
            : req.lotNumber,
        amount: req.amount,
        sourceShelf: req.sourceShelf,
        targetShelf: req.targetShelf,
        note: combinedNote,
        expiryDate: req.expiryDate,
        allocations: resolvedAllocations,
      },
      currentRole,
      {
        id: req.requestedById,
        name: req.requestedByName,
        code: req.requestedByCode,
        role: req.requestedByRole,
      }
    );

    if (!execResult.success) return execResult;

    const reviewedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const nextRequests = operationRequests.map((r) =>
      r.id === requestId
        ? {
            ...r,
            status: 'ONAYLANDI' as const,
            reviewedById: currentUser?.id || 'supervisor',
            reviewedByName: approverName,
            reviewedByRole: currentRole,
            reviewedAt,
            reviewNote: reviewNote || undefined,
          }
        : r
    );
    persistOperationRequests(nextRequests);

    dispatchDurableWrite({
      label: `Talep Onayı: ${requestId}`,
      payload: {
        kind: 'OPERATION_REQUEST_UPDATE',
        requestId,
        updates: {
          status: 'ONAYLANDI',
          reviewedById: currentUser?.id || 'supervisor',
          reviewedByName: approverName,
          reviewedByRole: currentRole,
          reviewNote,
        },
        role: currentRole,
      },
    });

    return { success: true };
  };

  const handleRejectRequest = (
    requestId: string,
    reviewNote?: string
  ): { success: boolean; error?: string } => {
    if (currentRole !== 'Depo Sorumlusu' && currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Talepleri yalnızca Depo Sorumlusu veya Admin reddedebilir.',
      };
    }

    const req = operationRequests.find((r) => r.id === requestId);
    if (!req) return { success: false, error: 'Talep bulunamadı.' };
    if (req.status !== 'BEKLEMEDE') {
      return { success: false, error: 'Bu talep zaten sonuçlandırılmış.' };
    }

    const approverName = currentUser?.name || currentRole;
    const reviewedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const resolvedReviewNote = reviewNote || 'Depo Sorumlusu tarafından reddedildi.';
    const nextRequests = operationRequests.map((r) =>
      r.id === requestId
        ? {
            ...r,
            status: 'REDDEDİLDİ' as const,
            reviewedById: currentUser?.id || 'supervisor',
            reviewedByName: approverName,
            reviewedByRole: currentRole,
            reviewedAt,
            reviewNote: resolvedReviewNote,
          }
        : r
    );
    persistOperationRequests(nextRequests);

    // Red kararını Hareket Geçmişine (Denetim İzi) kaydet; böylece red kararı da ters kayıt ile geri alınabilir.
    const rejectionLog: Transaction = {
      id: `REJ-${Math.floor(10000 + Math.random() * 90000)}`,
      timestamp: reviewedAt,
      type: req.type,
      productSku: req.productSku,
      productName: req.productName,
      lotNumber: req.lotNumber,
      amount: req.amount,
      unit: req.productUnit,
      sourceShelf: req.sourceShelf,
      targetShelf: req.targetShelf,
      userRole: currentRole,
      performedById: currentUser?.id,
      performedByName: currentUser?.name,
      performedByCode: currentUser?.employeeCode,
      requestedById: req.requestedById,
      requestedByName: req.requestedByName,
      requestedByCode: req.requestedByCode,
      requestedByRole: req.requestedByRole,
      note: `[TALEP_REDDİ] [Talep #${req.id} • Talep Eden: ${req.requestedByName} (${req.requestedByCode}) • Reddeden: ${approverName} (${currentRole})] ${resolvedReviewNote}`,
      isReversed: false,
    };

    persistData(products, [rejectionLog, ...transactions]);

    dispatchDurableWrite({
      label: `Talep Reddi: ${requestId}`,
      payload: {
        kind: 'OPERATION_REQUEST_UPDATE',
        requestId,
        updates: {
          status: 'REDDEDİLDİ',
          reviewedById: currentUser?.id || 'supervisor',
          reviewedByName: approverName,
          reviewedByRole: currentRole,
          reviewNote: resolvedReviewNote,
        },
        role: currentRole,
        rejectionLog,
      },
      relatedTransactionIds: [rejectionLog.id],
    });

    return { success: true };
  };

  // =========================================================================
  // İŞ EMİRLERİ (WORK ORDERS) ATAMA VE SAHA YÜRÜTME İŞLEYİCİLERİ
  // =========================================================================

  const handleCreateWorkOrder = (input: {
    type: WorkOrderType;
    priority: WorkOrderPriority;
    product: Product;
    lotNumber: string;
    amount: number;
    sourceShelf: string;
    targetShelf: string;
    expiryDate?: string;
    allocations?: Array<{
      lotNumber: string;
      amount: number;
      sourceShelf: string;
      targetShelf?: string;
      expiryDate?: string;
    }>;
    assignedWorker: WarehouseUser;
    instructionNote: string;
    dueAt?: string;
  }): { success: boolean; error?: string; workOrderId?: string } => {
    if (currentRole !== 'Depo Sorumlusu' && currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Yalnızca Depo Sorumlusu veya Admin çalışanlara iş emri atayabilir.',
      };
    }

    if (input.assignedWorker.role !== 'Depo Çalışanı') {
      return {
        success: false,
        error: 'İş emri yalnızca aktif Depo Çalışanı rolündeki personele atanabilir.',
      };
    }

    const createdAt = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const newWorkOrder: WorkOrder = {
      id: `WO-${Math.floor(10000 + Math.random() * 90000)}`,
      type: input.type,
      priority: input.priority,
      status: 'ATANDI',
      productId: input.product.id,
      productSku: input.product.sku,
      productName: input.product.name,
      productUnit: input.product.unit,
      lotNumber: input.lotNumber,
      amount: input.amount,
      sourceShelf: input.sourceShelf,
      targetShelf: input.targetShelf,
      expiryDate: input.expiryDate,
      allocations: input.allocations,
      assignedToId: input.assignedWorker.id,
      assignedToName: input.assignedWorker.name,
      assignedToCode: input.assignedWorker.employeeCode,
      assignedToZone: input.assignedWorker.assignedZone || 'Tüm Ambarlar',
      assignedById: currentUser?.id || 'supervisor',
      assignedByName: currentUser?.name || currentRole,
      assignedByCode: currentUser?.employeeCode || '-',
      assignedByRole: currentRole,
      instructionNote: input.instructionNote,
      dueAt: input.dueAt,
      createdAt,
    };

    const nextOrders = [newWorkOrder, ...workOrders];
    persistWorkOrders(nextOrders);

    dispatchDurableWrite({
      label: `İş Emri Atama: ${input.product.name} (${input.amount} Koli)`,
      payload: {
        kind: 'WORK_ORDER_CREATE',
        workOrder: newWorkOrder,
      },
    });

    return { success: true, workOrderId: newWorkOrder.id };
  };

  const handleStartWorkOrder = (
    workOrderId: string
  ): { success: boolean; error?: string } => {
    const targetOrder = workOrders.find((wo) => wo.id === workOrderId);
    if (!targetOrder) {
      return { success: false, error: 'İş emri bulunamadı.' };
    }
    if (targetOrder.assignedToId !== currentUser?.id) {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Yalnızca iş emrinin atandığı Depo Çalışanı görevi başlatabilir.',
      };
    }
    if (targetOrder.status !== 'ATANDI') {
      return { success: false, error: 'Bu iş emri zaten başlatılmış veya sonuçlandırılmış.' };
    }

    const startedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const nextOrders = workOrders.map((wo) =>
      wo.id === workOrderId
        ? {
            ...wo,
            status: 'İŞLEMDE' as const,
            startedAt,
          }
        : wo
    );
    persistWorkOrders(nextOrders);

    dispatchDurableWrite({
      label: `İş Emri Başlatma: ${workOrderId}`,
      payload: {
        kind: 'WORK_ORDER_UPDATE',
        workOrderId,
        updates: { status: 'İŞLEMDE' },
      },
    });

    return { success: true };
  };

  const handleCompleteWorkOrder = (
    workOrderId: string,
    params: { workerNote?: string; countedQuantity?: number }
  ): { success: boolean; error?: string } => {
    const wo = workOrders.find((item) => item.id === workOrderId);
    if (!wo) return { success: false, error: 'İş emri bulunamadı.' };

    if (wo.assignedToId !== currentUser?.id) {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Yalnızca kendisine atanan Depo Çalışanı bu iş emrini tamamlayabilir.',
      };
    }

    if (wo.status !== 'ATANDI' && wo.status !== 'İŞLEMDE') {
      return { success: false, error: 'Bu iş emri zaten sonuçlandırılmış.' };
    }

    const completedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

    // Fiziksel Sayım Kontrolü: Stok doğrudan değiştirilmez; sayım sonucu Depo Sorumlusuna raporlanır.
    if (wo.type === 'SAYIM_KONTROLÜ') {
      const nextOrders = workOrders.map((item) =>
        item.id === workOrderId
          ? {
              ...item,
              status: 'TAMAMLANDI' as const,
              workerNote: params.workerNote,
              countedQuantity: params.countedQuantity,
              startedAt: item.startedAt || completedAt,
              completedAt,
            }
          : item
      );
      persistWorkOrders(nextOrders);

      dispatchDurableWrite({
        label: `Sayım Tamamlama: ${workOrderId}`,
        payload: {
          kind: 'WORK_ORDER_UPDATE',
          workOrderId,
          updates: {
            status: 'TAMAMLANDI',
            workerNote: params.workerNote,
            countedQuantity: params.countedQuantity,
          },
        },
      });

      return { success: true };
    }

    // TRANSFER, STOK_ÇIKIŞI ve STOK_GİRİŞİ iş emirlerinde tamamlama anında canlı stok ve kapasite doğrulaması yapılır
    const targetProduct = products.find((p) => p.id === wo.productId);
    if (!targetProduct) {
      return { success: false, error: 'İlgili ürün katalogda bulunamadı.' };
    }

    let resolvedAllocations = wo.allocations;

    if (wo.type === 'STOK_ÇIKIŞI') {
      if (resolvedAllocations && resolvedAllocations.length > 0) {
        const hasEnough = resolvedAllocations.every((alloc) => {
          const b = targetProduct.batches.find((x) => x.lotNumber === alloc.lotNumber);
          return b && b.quantity >= alloc.amount;
        });

        if (!hasEnough) {
          const today = new Date(getWarehouseReferenceDate());
          const disposalThreshold = getProductDisposalDays(
            targetProduct,
            systemRules.minExpiryDaysForExit
          );
          const eligible = [...targetProduct.batches]
            .filter((b) => {
              const days = Math.ceil(
                (new Date(b.expiryDate).getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
              );
              return (
                b.quantity > 0 &&
                !b.isQuarantine &&
                !isQuarantineShelf(b.shelfLocation) &&
                days > disposalThreshold
              );
            })
            .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());

          const totalAvail = eligible.reduce((s, b) => s + b.quantity, 0);
          if (totalAvail < wo.amount) {
            return {
              success: false,
              error: `Yetersiz Güncel Stok: İş emrindeki ${wo.amount} Koli çıkış için yalnızca ${totalAvail} Koli uygun stok kaldı.`,
            };
          }

          let rem = wo.amount;
          const recalc: Array<{
            lotNumber: string;
            amount: number;
            sourceShelf: string;
            targetShelf?: string;
            expiryDate?: string;
          }> = [];
          for (const b of eligible) {
            if (rem <= 0) break;
            const take = Math.min(b.quantity, rem);
            if (take > 0) {
              recalc.push({
                lotNumber: b.lotNumber,
                amount: take,
                sourceShelf: b.shelfLocation,
                targetShelf: wo.targetShelf,
                expiryDate: b.expiryDate,
              });
              rem -= take;
            }
          }
          resolvedAllocations = recalc;
        }
      } else {
        const b = targetProduct.batches.find((x) => x.lotNumber === wo.lotNumber);
        if (!b || b.quantity < wo.amount) {
          return {
            success: false,
            error: `Yetersiz Güncel Stok: ${wo.lotNumber} partisinde ${wo.amount} Koli stok bulunmuyor.`,
          };
        }
      }
    } else if (wo.type === 'TRANSFER' || wo.type === 'STOK_GİRİŞİ') {
      if (wo.type === 'TRANSFER') {
        const srcBatch = targetProduct.batches.find((x) => x.lotNumber === wo.lotNumber);
        if (!srcBatch || srcBatch.quantity < wo.amount) {
          return {
            success: false,
            error: `Yetersiz Parti Stoğu: ${wo.lotNumber} partisinde transfer edilecek ${wo.amount} Koli kalmadı.`,
          };
        }
      }

      const placements =
        Array.isArray(resolvedAllocations) && resolvedAllocations.length > 0
          ? resolvedAllocations.map((a) => ({
              shelf: a.targetShelf || wo.targetShelf,
              amount: a.amount,
            }))
          : [{ shelf: wo.targetShelf, amount: wo.amount }];

      const perShelf = new Map<string, number>();
      for (const pl of placements) {
        perShelf.set(pl.shelf, (perShelf.get(pl.shelf) || 0) + pl.amount);
      }
      for (const [shelfCode, addedQty] of Array.from(perShelf.entries())) {
        const freeCap = getShelfRemainingCapacity(shelfCode, products, SHELF_CAPACITY_CARTONS);
        if (addedQty > freeCap) {
          return {
            success: false,
            error: `Güncel Raf Kapasitesi Aşıldı: ${shelfCode} rafında yalnızca ${freeCap} Koli boşluk kaldı.`,
          };
        }
      }
    }

    const workerLabel = `${currentUser?.name || 'Depo Çalışanı'} (${
      currentUser?.employeeCode || '-'
    })`;
    const auditNote = `[İş Emri #${wo.id} • Atayan: ${wo.assignedByName} (${wo.assignedByCode}) • Uygulayan: ${workerLabel}] ${
      wo.instructionNote
    }${params.workerNote ? ` • Saha Notu: ${params.workerNote}` : ''}`;

    const execRes = applyTransactionToStock(
      targetProduct,
      {
        type: wo.type,
        lotNumber:
          wo.type === 'STOK_ÇIKIŞI' && resolvedAllocations && resolvedAllocations.length > 0
            ? resolvedAllocations.map((a) => a.lotNumber).join(', ')
            : wo.lotNumber,
        amount: wo.amount,
        sourceShelf: wo.sourceShelf,
        targetShelf: wo.targetShelf,
        note: auditNote,
        expiryDate: wo.expiryDate,
        allocations: resolvedAllocations,
      },
      currentRole,
      {
        id: wo.assignedById,
        name: wo.assignedByName,
        code: wo.assignedByCode,
        role: wo.assignedByRole,
      }
    );

    if (!execRes.success) return execRes;

    const nextOrders = workOrders.map((item) =>
      item.id === workOrderId
        ? {
            ...item,
            status: 'TAMAMLANDI' as const,
            workerNote: params.workerNote,
            linkedTransactionId: execRes.transactionId,
            startedAt: item.startedAt || completedAt,
            completedAt,
          }
        : item
    );
    persistWorkOrders(nextOrders);

    dispatchDurableWrite({
      label: `İş Emri Tamamlama: ${workOrderId}`,
      payload: {
        kind: 'WORK_ORDER_UPDATE',
        workOrderId,
        updates: {
          status: 'TAMAMLANDI',
          workerNote: params.workerNote,
          linkedTransactionId: execRes.transactionId,
        },
      },
    });

    return { success: true };
  };

  const handleCancelWorkOrder = (
    workOrderId: string,
    cancelReason?: string
  ): { success: boolean; error?: string } => {
    if (currentRole !== 'Depo Sorumlusu' && currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: İş emirlerini yalnızca Depo Sorumlusu veya Admin iptal edebilir.',
      };
    }

    const wo = workOrders.find((item) => item.id === workOrderId);
    if (!wo) return { success: false, error: 'İş emri bulunamadı.' };
    if (wo.status !== 'ATANDI' && wo.status !== 'İŞLEMDE') {
      return { success: false, error: 'Tamamlanmış veya iptal edilmiş iş emri iptal edilemez.' };
    }

    const cancelledAt = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const reasonText =
      cancelReason || `${currentUser?.name || currentRole} tarafından iptal edildi.`;

    const nextOrders = workOrders.map((item) =>
      item.id === workOrderId
        ? {
            ...item,
            status: 'İPTAL_EDİLDİ' as const,
            workerNote: reasonText,
            cancelledAt,
          }
        : item
    );
    persistWorkOrders(nextOrders);

    dispatchDurableWrite({
      label: `İş Emri İptal: ${workOrderId}`,
      payload: {
        kind: 'WORK_ORDER_UPDATE',
        workOrderId,
        updates: {
          status: 'İPTAL_EDİLDİ',
          workerNote: reasonText,
        },
      },
    });

    return { success: true };
  };

  const handleRollbackTransaction = (transactionId: string, customNote?: string) => {
    if (currentRole === 'Depo Çalışanı') return;

    const targetTrx = transactions.find((t) => t.id === transactionId);
    if (!targetTrx || targetTrx.isReversed) return;
    if (!canUserViewTransaction(targetTrx, currentUser)) return;

    const isRejectionTrx =
      targetTrx.id.startsWith('REJ-') || targetTrx.note.startsWith('[TALEP_REDDİ]');

    const reverseAmount = targetTrx.amount;
    const reverseType: 'STOK_GİRİŞİ' | 'STOK_ÇIKIŞI' =
      targetTrx.type === 'STOK_GİRİŞİ' ? 'STOK_ÇIKIŞI' : 'STOK_GİRİŞİ';

    // Red kaydı stok bakiyesini değiştirmediği için ters kayıtta stok/raf değişikliği yapılmaz.
    const updatedProducts = isRejectionTrx
      ? products
      : products.map((prod) => {
          if (prod.sku !== targetTrx.productSku) return prod;

          const updatedBatches = prod.batches.map((b) => {
            if (b.lotNumber !== targetTrx.lotNumber) return b;
            if (targetTrx.type === 'TRANSFER') {
              return {
                ...b,
                shelfLocation: targetTrx.sourceShelf,
                isQuarantine: targetTrx.sourceShelf.includes('KARANTINA'),
              };
            }
            const newQty =
              reverseType === 'STOK_GİRİŞİ'
                ? b.quantity + reverseAmount
                : Math.max(0, b.quantity - reverseAmount);
            return { ...b, quantity: newQty };
          });

          return { ...prod, batches: updatedBatches };
        });

    const updatedTransactions = transactions.map((t) =>
      t.id === transactionId ? { ...t, isReversed: true } : t
    );

    const inheritedRequesterId =
      targetTrx.requestedById ||
      (targetTrx.userRole === 'Depo Çalışanı' ? targetTrx.performedById : undefined);
    const inheritedRequesterName =
      targetTrx.requestedByName ||
      (targetTrx.userRole === 'Depo Çalışanı' ? targetTrx.performedByName : undefined);
    const inheritedRequesterCode =
      targetTrx.requestedByCode ||
      (targetTrx.userRole === 'Depo Çalışanı' ? targetTrx.performedByCode : undefined);
    const inheritedRequesterRole =
      targetTrx.requestedByRole ||
      (targetTrx.userRole === 'Depo Çalışanı' ? 'Depo Çalışanı' : undefined);

    const reversalLog: Transaction = {
      id: `REV-${Math.floor(10000 + Math.random() * 90000)}`,
      timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
      type: 'TERS_KAYIT',
      productSku: targetTrx.productSku,
      productName: targetTrx.productName,
      lotNumber: targetTrx.lotNumber,
      amount: targetTrx.amount,
      unit: targetTrx.unit,
      sourceShelf: isRejectionTrx ? targetTrx.sourceShelf : targetTrx.targetShelf,
      targetShelf: isRejectionTrx ? targetTrx.targetShelf : targetTrx.sourceShelf,
      userRole: currentRole,
      performedById: currentUser?.id,
      performedByName: currentUser?.name,
      performedByCode: currentUser?.employeeCode,
      requestedById: inheritedRequesterId,
      requestedByName: inheritedRequesterName,
      requestedByCode: inheritedRequesterCode,
      requestedByRole: inheritedRequesterRole,
      note:
        customNote ||
        (isRejectionTrx
          ? `${targetTrx.id} nolu talep reddi kararı ters kayıt ile geri alındı.`
          : `${targetTrx.id} nolu işlem ters kayıt ile geri alındı.`),
    };

    persistData(updatedProducts, [reversalLog, ...updatedTransactions]);

    // Eğer geri alınan hareket (onaylanmış işlem veya red kararı) bir personel onay talebinden (REQ-...) kaynaklandıysa,
    // talebi tekrar Depo Sorumlusunun değerlendirebilmesi için BEKLEMEDE durumuna döndür.
    let reopenRequestPayload:
      | { requestId: string; reviewNote: string; role: UserRole }
      | undefined;

    const reqMatch = targetTrx.note.match(/\[Talep #(REQ-[A-Z0-9-]+)\b/i);
    if (reqMatch) {
      const linkedReqId = reqMatch[1];
      const linkedReq = operationRequests.find((r) => r.id === linkedReqId);
      if (
        linkedReq &&
        (linkedReq.status === 'ONAYLANDI' || linkedReq.status === 'REDDEDİLDİ')
      ) {
        const reopenNote = isRejectionTrx
          ? `Red kararı ters kayıt (${reversalLog.id}) ile geri alındı ve tekrar değerlendirmeye açıldı.${
              customNote ? ` Gerekçe: ${customNote}` : ''
            }`
          : `Ters kayıt (${reversalLog.id}) ile geri alındı ve tekrar değerlendirmeye açıldı.${
              customNote ? ` Gerekçe: ${customNote}` : ''
            }`;
        const nextRequests = operationRequests.map((r) =>
          r.id === linkedReqId
            ? {
                ...r,
                status: 'BEKLEMEDE' as const,
                reviewedById: undefined,
                reviewedByName: undefined,
                reviewedByRole: undefined,
                reviewedAt: undefined,
                reviewNote: reopenNote,
              }
            : r
        );
        persistOperationRequests(nextRequests);

        reopenRequestPayload = {
          requestId: linkedReqId,
          reviewNote: reopenNote,
          role: currentRole,
        };
      }
    }

    if (selectedProduct && !isRejectionTrx) {
      const refreshed = updatedProducts.find((p) => p.id === selectedProduct.id) || null;
      setSelectedProduct(refreshed);
    }

    // Kalıcı Outbox üzerinden atomik ters kayıt senkronizasyonu (parti + is_reversed + reversalLog)
    const rollbackBatches: BatchSyncPayload[] = [];
    if (!isRejectionTrx) {
      const affectedProduct = updatedProducts.find((p) => p.sku === targetTrx.productSku);
      const affectedBatch = affectedProduct?.batches.find(
        (b) => b.lotNumber === targetTrx.lotNumber
      );
      const previousProduct = products.find((p) => p.sku === targetTrx.productSku);
      const previousBatch = previousProduct?.batches.find(
        (b) => b.lotNumber === targetTrx.lotNumber
      );
      if (affectedProduct && affectedBatch) {
        rollbackBatches.push({
          batchId: affectedBatch.batchId,
          productId: affectedProduct.id,
          lotNumber: affectedBatch.lotNumber,
          expiryDate: affectedBatch.expiryDate,
          quantity: affectedBatch.quantity,
          expectedQuantity: previousBatch ? previousBatch.quantity : null,
          shelfLocation: affectedBatch.shelfLocation,
          isQuarantine: affectedBatch.isQuarantine,
        });
      }
    }

    dispatchDurableWrite({
      label: `Ters Kayıt: ${targetTrx.id}`,
      payload: {
        kind: 'STOCK_OPERATION',
        batches: rollbackBatches,
        transactions: [reversalLog],
        reverseTransactionId: transactionId,
        reopenRequest: reopenRequestPayload,
      },
      relatedTransactionIds: [reversalLog.id],
    });
  };

  // Admin Handlers (Protected by currentRole === 'Admin')
  const handleAddProduct = (newProduct: Product) => {
    if (currentRole !== 'Admin') return;
    const next = [newProduct, ...products];
    persistData(next, transactions);
    setSelectedProduct(newProduct);

    const sb = getSupabaseClient(currentRole);
    sb.from('products')
      .insert({
        id: newProduct.id,
        sku: newProduct.sku,
        barcode: newProduct.barcode,
        name: newProduct.name,
        subtitle: newProduct.subtitle,
        form: newProduct.form,
        unit: newProduct.unit,
        servings_per_unit: newProduct.servingsPerUnit,
        units_per_carton: newProduct.unitsPerCarton,
        category: newProduct.category,
        min_critical_stock: newProduct.minCriticalStock,
        zone: newProduct.zone,
        storage_condition: newProduct.storageCondition,
        image_url: newProduct.imageUrl || null,
      })
      .then(({ error }) => {
        if (error) {
          console.warn('Supabase product insert error:', error.message);
          return;
        }
        if (newProduct.batches.length > 0) {
          const b = newProduct.batches[0];
          sb.from('batches')
            .insert({
              batch_id: b.batchId,
              product_id: newProduct.id,
              lot_number: b.lotNumber,
              expiry_date: b.expiryDate,
              quantity: b.quantity,
              shelf_location: b.shelfLocation,
              is_quarantine: b.isQuarantine,
            })
            .then();
        }
      });
  };

  // Depo Sorumlusu (ve Admin) Ürün Girişi: Önce veritabanına yazılır, başarılı olursa yerel duruma eklenir.
  // Böylece RLS veya benzersizlik hatalarında kullanıcıya sahte "başarılı" mesajı gösterilmez.
  const handleCreateProductRecord = async (
    newProduct: Product
  ): Promise<{ success: boolean; error?: string; warning?: string }> => {
    if (currentRole !== 'Depo Sorumlusu' && currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Ürün kartı girişi yalnızca Depo Sorumlusu ve Admin rollerine aittir.',
      };
    }
    if (!isOnline) {
      return {
        success: false,
        error: 'Çevrimdışı moddasınız. Ürün kartı kaydı için veritabanı bağlantısı gereklidir.',
      };
    }

    const sb = getSupabaseClient(currentRole);
    const { error: productError } = await sb.from('products').insert({
      id: newProduct.id,
      sku: newProduct.sku,
      barcode: newProduct.barcode,
      name: newProduct.name,
      subtitle: newProduct.subtitle,
      form: newProduct.form,
      unit: newProduct.unit,
      servings_per_unit: newProduct.servingsPerUnit,
      units_per_carton: newProduct.unitsPerCarton,
      category: newProduct.category,
      min_critical_stock: newProduct.minCriticalStock,
      zone: newProduct.zone,
      storage_condition: newProduct.storageCondition,
      image_url: newProduct.imageUrl || null,
    });

    if (productError) {
      const msg = productError.message || '';
      if (productError.code === '42501' || /row-level security/i.test(msg)) {
        return {
          success: false,
          error:
            'Veritabanı yetki politikası (RLS) bu rolün ürün kartı eklemesine izin vermiyor. Veritabanında Depo Sorumlusu için ürün ekleme izni tanımlanmalıdır.',
        };
      }
      if (productError.code === '23505') {
        return { success: false, error: 'Bu SKU veya barkod veritabanında zaten kayıtlı.' };
      }
      return { success: false, error: `Veritabanı hatası: ${msg}` };
    }

    let savedProduct = newProduct;
    let batchWarning: string | undefined;
    if (newProduct.batches.length > 0) {
      const b = newProduct.batches[0];
      const { error: batchError } = await sb.from('batches').insert({
        batch_id: b.batchId,
        product_id: newProduct.id,
        lot_number: b.lotNumber,
        expiry_date: b.expiryDate,
        quantity: b.quantity,
        shelf_location: b.shelfLocation,
        is_quarantine: b.isQuarantine,
      });
      if (batchError) {
        savedProduct = { ...newProduct, batches: [] };
        batchWarning = `Ürün kartı kaydedildi ancak açılış partisi yazılamadı: ${batchError.message}`;
      }
    }

    const next = [savedProduct, ...products];
    persistData(next, transactions);
    setSelectedProduct(savedProduct);

    return batchWarning ? { success: true, warning: batchWarning } : { success: true };
  };

  const handleUpdateProductThreshold = (productId: string, newThreshold: number) => {
    if (currentRole !== 'Admin') return;
    const next = products.map((p) =>
      p.id === productId ? { ...p, minCriticalStock: newThreshold } : p
    );
    persistData(next, transactions);

    const sb = getSupabaseClient(currentRole);
    sb.from('products')
      .update({ min_critical_stock: newThreshold })
      .eq('id', productId)
      .then();
  };

  const handleUpdateProduct = async (
    updatedProduct: Product
  ): Promise<{ success: boolean; error?: string }> => {
    if (currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz işlem: Yalnızca Admin ürün kartını düzenleyebilir.',
      };
    }

    const sb = getSupabaseClient(currentRole);
    const { error } = await sb
      .from('products')
      .update({
        sku: updatedProduct.sku,
        barcode: updatedProduct.barcode,
        name: updatedProduct.name,
        subtitle: updatedProduct.subtitle,
        form: updatedProduct.form,
        unit: updatedProduct.unit,
        servings_per_unit: updatedProduct.servingsPerUnit,
        units_per_carton: updatedProduct.unitsPerCarton,
        category: updatedProduct.category,
        min_critical_stock: updatedProduct.minCriticalStock,
        zone: updatedProduct.zone,
        storage_condition: updatedProduct.storageCondition,
        image_url: updatedProduct.imageUrl || null,
      })
      .eq('id', updatedProduct.id);

    if (error) {
      if (error.code === '23505') {
        return {
          success: false,
          error: 'Bu SKU veya Barkod başka bir ürün kartında zaten kayıtlı.',
        };
      }
      return {
        success: false,
        error: `Veritabanı güncelleme hatası: ${error.message}`,
      };
    }

    const next = products.map((p) => (p.id === updatedProduct.id ? updatedProduct : p));
    persistData(next, transactions);
    if (selectedProduct?.id === updatedProduct.id) {
      setSelectedProduct(updatedProduct);
    }
    return { success: true };
  };

  const handleDeleteProduct = (productId: string) => {
    if (currentRole !== 'Admin') return;
    const next = products.filter((p) => p.id !== productId);
    persistData(next, transactions);
    if (selectedProduct?.id === productId) {
      setSelectedProduct(next[0] || null);
    }

    const sb = getSupabaseClient(currentRole);
    sb.from('products').delete().eq('id', productId).then();
  };

  const handleAddShelf = (newShelf: ShelfLocation) => {
    if (currentRole !== 'Admin') return;
    const next = [...shelves, newShelf];
    persistData(products, transactions, next);

    const sb = getSupabaseClient(currentRole);
    sb.from('shelf_locations')
      .insert({
        id: newShelf.id,
        code: newShelf.code,
        zone: newShelf.zone,
        label: newShelf.label,
        temperature_rule: newShelf.temperatureRule,
        is_active: newShelf.isActive,
      })
      .then();
  };

  const handleToggleShelfStatus = (shelfId: string) => {
    if (currentRole !== 'Admin') return;
    const target = shelves.find((s) => s.id === shelfId);
    const next = shelves.map((s) =>
      s.id === shelfId ? { ...s, isActive: !s.isActive } : s
    );
    persistData(products, transactions, next);

    if (target) {
      const sb = getSupabaseClient(currentRole);
      sb.from('shelf_locations')
        .update({ is_active: !target.isActive })
        .eq('id', shelfId)
        .then();
    }
  };

  const handleDeleteShelf = (shelfId: string) => {
    if (currentRole !== 'Admin') return;
    const next = shelves.filter((s) => s.id !== shelfId);
    persistData(products, transactions, next);

    const sb = getSupabaseClient(currentRole);
    sb.from('shelf_locations').delete().eq('id', shelfId).then();
  };

  const handleAddUser = async (newUser: WarehouseUser, password?: string) => {
    if (currentRole !== 'Admin') {
      return { success: false, error: 'Yetkisiz İşlem: Yalnızca Admin kullanıcı hesabı tanımlayabilir.' };
    }
    if (!isOnline) {
      return { success: false, error: 'Çevrimdışı modda yeni personel giriş hesabı oluşturulamaz.' };
    }
    if (!password || !newUser.email) {
      return { success: false, error: 'Personel e-posta adresi ve güçlü giriş şifresi zorunludur.' };
    }

    try {
      const rpcRes: any = await adminCreateStaffAccount({
        email: newUser.email,
        password: password,
        name: newUser.name,
        employeeCode: newUser.employeeCode,
        role: newUser.role,
        assignedZone: newUser.assignedZone,
      });

      const syncedUser: WarehouseUser = {
        ...newUser,
        id: rpcRes?.id || newUser.id,
        authUserId: rpcRes?.auth_user_id || undefined,
      };

      const next = [...users, syncedUser];
      persistData(products, transactions, shelves, next);
      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Personel giriş hesabı oluşturulamadı. Veritabanı yetkilerinizi kontrol edin.',
      };
    }
  };

  const handleDeleteUser = async (userId: string) => {
    if (currentRole !== 'Admin') return;
    const target = users.find((u) => u.id === userId);
    if (target?.role === 'Admin') return;
    const next = users.filter((u) => u.id !== userId);
    persistData(products, transactions, shelves, next);

    if (isOnline) {
      try {
        await adminDeleteStaff(userId);
      } catch {
        const sb = getSupabaseClient(currentRole);
        sb.from('warehouse_users').delete().eq('id', userId).then();
      }
    }
  };

  const handleResetPassword = async (authUserId: string, newPass: string) => {
    if (currentRole !== 'Admin') {
      return { success: false, error: 'Yetkisiz İşlem: Yalnızca Admin şifre sıfırlayabilir.' };
    }
    if (!isOnline) {
      return { success: true };
    }
    try {
      await adminResetStaffPassword(authUserId, newPass);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  };

  const handleUpdateUserRole = (userId: string, newRole: UserRole) => {
    if (currentRole !== 'Admin') return;
    const target = users.find((u) => u.id === userId);
    if (target?.role === 'Admin') return; // Admin rolü sabittir
    const next = users.map((u) => (u.id === userId ? { ...u, role: newRole } : u));
    persistData(products, transactions, shelves, next);

    const sb = getSupabaseClient(currentRole);
    sb.from('warehouse_users').update({ role: newRole }).eq('id', userId).then();
  };

  const handleToggleUserStatus = (userId: string) => {
    if (currentRole !== 'Admin') return;
    const target = users.find((u) => u.id === userId);
    const next = users.map((u) =>
      u.id === userId ? { ...u, isActive: !u.isActive } : u
    );
    persistData(products, transactions, shelves, next);

    if (target) {
      const sb = getSupabaseClient(currentRole);
      sb.from('warehouse_users')
        .update({ is_active: !target.isActive })
        .eq('id', userId)
        .then();
    }
  };

  const handleUpdateSystemRules = (newRules: SystemRules) => {
    if (currentRole !== 'Admin') return;
    persistData(products, transactions, shelves, users, newRules);

    const sb = getSupabaseClient(currentRole);
    sb.from('system_rules')
      .update({
        min_expiry_days_for_exit: newRules.minExpiryDaysForExit,
        enforce_fefo_priority: newRules.enforceFefoPriority,
        require_count_note: newRules.requireCountNote,
      })
      .eq('id', 1)
      .then();
  };

  const handleQuickMoveToQuarantine = (
    item: QuarantineBatchItem,
    targetQuarantineShelf: string
  ): { success: boolean; error?: string } => {
    if (currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Yalnızca Admin karantina transferi uygulayabilir.',
      };
    }

    const reasonLabel =
      item.category === 'EXPIRED'
        ? "SKT'si geçmiş ürün (Admin Karantina Listesi)"
        : item.category === 'SKT_PLUS_30'
        ? `SKT +${item.minBufferDays} gün kuralı (Admin Karantina Listesi)`
        : `SKT +${item.minBufferDays}/+60 servis bazlı kural mekanizması (${item.disposalThresholdDays} gün eşiği)`;

    return applyTransactionToStock(
      item.product,
      {
        type: 'TRANSFER',
        lotNumber: item.batch.lotNumber,
        amount: item.batch.quantity,
        sourceShelf: item.batch.shelfLocation,
        targetShelf: targetQuarantineShelf,
        note: `Admin Karantina Listesi üzerinden izole edildi: ${reasonLabel}`,
        expiryDate: item.batch.expiryDate,
      },
      'Admin'
    );
  };

  const handleReleaseFromQuarantine = (
    item: QuarantineBatchItem,
    targetReturnShelf: string
  ): { success: boolean; error?: string } => {
    if (currentRole !== 'Admin') {
      return {
        success: false,
        error: 'Yetkisiz İşlem: Yalnızca Admin karantinadan çıkarma işlemi yapabilir.',
      };
    }
    if (!targetReturnShelf || targetReturnShelf.toUpperCase().includes('KARANTINA')) {
      return {
        success: false,
        error: 'Lütfen karantina dışındaki geçerli bir depo rafı seçiniz.',
      };
    }

    return applyTransactionToStock(
      item.product,
      {
        type: 'TRANSFER',
        lotNumber: item.batch.lotNumber,
        amount: item.batch.quantity,
        sourceShelf: item.batch.shelfLocation,
        targetShelf: targetReturnShelf,
        note: `Admin Karantina Listesi üzerinden karantinadan çıkarıldı (Geri Alma: ${item.batch.shelfLocation} → ${targetReturnShelf})`,
        expiryDate: item.batch.expiryDate,
      },
      'Admin'
    );
  };

  // Summary Metrics
  const visibleTransactions = transactions.filter((trx) =>
    canUserViewTransaction(trx, currentUser)
  );
  const criticalProducts = products.filter((p) => isProductCriticalStock(p));
  const quarantineItems =
    currentRole === 'Admin'
      ? buildQuarantineList(products, systemRules.minExpiryDaysForExit)
      : [];
  const pendingRequests = operationRequests.filter((r) => r.status === 'BEKLEMEDE');
  const pendingRequestsCount = pendingRequests.length;
  const myRequests = operationRequests.filter((r) => r.requestedById === currentUser?.id);
  const myPendingRequestsCount = myRequests.filter((r) => r.status === 'BEKLEMEDE').length;

  const activeWorkOrders = workOrders.filter(
    (wo) => wo.status === 'ATANDI' || wo.status === 'İŞLEMDE'
  );
  const activeWorkOrdersCount = activeWorkOrders.length;
  const myWorkOrders = workOrders.filter((wo) => wo.assignedToId === currentUser?.id);
  const myActiveWorkOrders = myWorkOrders.filter(
    (wo) => wo.status === 'ATANDI' || wo.status === 'İŞLEMDE'
  );
  const myActiveWorkOrdersCount = myActiveWorkOrders.length;
  const myUrgentWorkOrdersCount = myActiveWorkOrders.filter(
    (wo) => wo.priority === 'ACİL'
  ).length;

  const expiringBatches: {
    product: Product;
    lotNumber: string;
    expiryDate: string;
    days: number;
    disposalThresholdDays: number;
  }[] = [];
  products.forEach((p) => {
    const disposalThresholdDays = getProductDisposalDays(p, systemRules.minExpiryDaysForExit);
    p.batches.forEach((b) => {
      if (b.quantity <= 0) return;
      if (b.isQuarantine || b.shelfLocation.toUpperCase().includes('KARANTINA')) return;
      const diff = Math.ceil(
        (new Date(b.expiryDate).getTime() - new Date(getWarehouseReferenceDate()).getTime()) /
          (1000 * 60 * 60 * 24)
      );
      if (diff <= disposalThresholdDays) {
        expiringBatches.push({
          product: p,
          lotNumber: b.lotNumber,
          expiryDate: b.expiryDate,
          days: diff,
          disposalThresholdDays,
        });
      }
    });
  });

  // Role-Specific Action Cards: Each role sees only the panels & operations authorized for them
  const actionCards = (() => {
    const baseCards = [
      {
        id: 'SORGULAMA' as ScreenState,
        title: 'Barkod & Stok Sorgula',
        description:
          'Kamera veya barkod okuyucu ile ürünün hangi rafta, hangi partide kaç adet bulunduğunu ve SKT bilgisini sorgulayın.',
        icon: Scan,
        badge: 'Operasyonel Sorgu',
        iconTheme: 'text-teal-700 bg-teal-50 border-teal-200',
        hoverBorder: 'hover:border-teal-500',
        stat: 'Hızlı Kamera / Barkod',
        actionLabel: 'Sorgula',
        onClick: () => {
          setSelectedProduct(null);
          navigateToScreen('SORGULAMA');
        },
      },
      {
        id: 'STOK_GİRİŞİ' as ScreenState,
        title: 'Stok Girişi (Mal Kabul)',
        description:
          'Depoya yeni gelen takviye edici gıdaları parti (lot) numarası, son kullanma tarihi ve hedef raf konumuyla kaydedin.',
        icon: ArrowDownLeft,
        badge: 'Mal Kabul Operasyonu',
        iconTheme: 'text-blue-700 bg-blue-50 border-blue-200',
        hoverBorder: 'hover:border-blue-500',
        stat: 'Lot & SKT Takibi',
        actionLabel: 'Mal Kabul Yap',
        onClick: () => {
          setSelectedProduct(null);
          navigateToScreen('STOK_GİRİŞİ');
        },
      },
      {
        id: 'STOK_ÇIKIŞI' as ScreenState,
        title: 'Stok Çıkışı',
        description:
          'Son kullanma tarihi en yakın olan partiden miad ve bakiye kontrolüyle güvenli sevkiyat çıkışı yapın.',
        icon: ArrowUpRight,
        badge: '',
        iconTheme: 'text-emerald-700 bg-emerald-50 border-emerald-200',
        hoverBorder: 'hover:border-emerald-500',
        stat: '',
        actionLabel: 'Çıkış Yap',
        onClick: () => {
          setSelectedProduct(null);
          navigateToScreen('STOK_ÇIKIŞI');
        },
      },
      {
        id: 'TRANSFER' as ScreenState,
        title: 'Depo / Raf Transferi',
        description:
          'Partileri ambar rafları arasında taşıyın veya son kullanma tarihi yaklaşan ürünleri Karantina bölgesine ayırın.',
        icon: ArrowLeftRight,
        badge: 'İç Lojistik & Karantina',
        iconTheme: 'text-indigo-700 bg-indigo-50 border-indigo-200',
        hoverBorder: 'hover:border-indigo-500',
        stat: 'İç Transfer & Karantina',
        actionLabel: 'Transfer Et',
        onClick: () => {
          setSelectedProduct(null);
          navigateToScreen('TRANSFER');
        },
      },
    ];

    if (currentRole === 'Depo Çalışanı') {
      return [
        {
          id: 'WORK_ORDERS' as ScreenState,
          title: 'Bana Atanan İş Emirleri',
          description:
            'Depo Sorumlusunun size atadığı ürün transferi, FEFO sevkiyat çıkışı, mal kabul ve raf sayım görevlerini görüntüleyin ve tamamlayın.',
          icon: ClipboardList,
          badge:
            myActiveWorkOrdersCount > 0
              ? `${myActiveWorkOrdersCount} Aktif İş Emri`
              : `${myWorkOrders.length} Görev Kaydı`,
          iconTheme:
            myUrgentWorkOrdersCount > 0
              ? 'text-rose-700 bg-rose-50 border-rose-300'
              : 'text-teal-700 bg-teal-50 border-teal-300',
          hoverBorder:
            myUrgentWorkOrdersCount > 0 ? 'hover:border-rose-500' : 'hover:border-teal-600',
          stat:
            myUrgentWorkOrdersCount > 0
              ? `${myUrgentWorkOrdersCount} Acil • ${myActiveWorkOrdersCount} Aktif`
              : `${myActiveWorkOrdersCount} Aktif Görev`,
          actionLabel: 'İş Emirlerimi Aç',
          onClick: () => navigateToScreen('WORK_ORDERS'),
        },
        ...baseCards,
        {
          id: 'APPROVALS' as ScreenState,
          title: 'Onay Taleplerim',
          description:
            'Depo Sorumlusuna gönderdiğiniz stok giriş, çıkış ve transfer onay isteklerinin durumunu takip edin.',
          icon: BellRing,
          badge:
            myPendingRequestsCount > 0
              ? `${myPendingRequestsCount} Bekleyen Talep`
              : `${myRequests.length} Talep Kaydı`,
          iconTheme: 'text-amber-700 bg-amber-50 border-amber-200',
          hoverBorder: 'hover:border-amber-500',
          stat: `${myRequests.length} Talep Kaydı`,
          actionLabel: 'Taleplerimi Gör',
          onClick: () => navigateToScreen('APPROVALS'),
        },
        {
          id: 'AUDIT_LOG' as ScreenState,
          title: 'Hareket Geçmişi',
          description:
            'Kendi gerçekleştirdiğiniz giriş, çıkış ve transfer hareket kayıtlarınızı inceleyin.',
          icon: History,
          badge: `${visibleTransactions.length} Hareket Kaydım`,
          iconTheme: 'text-slate-700 bg-slate-100 border-slate-300',
          hoverBorder: 'hover:border-slate-500',
          stat: `${visibleTransactions.length} Hareket Kaydım`,
          actionLabel: 'Geçmişi İncele',
          onClick: () => navigateToScreen('AUDIT_LOG'),
        },
        {
          id: 'CATALOG_MODAL' as any,
          title: 'Ürün & Stok Kataloğu',
          description:
            'Depodaki tüm ürünlerin barkod, form, birim, aktif parti ve raf lokasyon detaylarını inceleyin.',
          icon: Package,
          badge: `${products.length} Ürün Kartı`,
          iconTheme: 'text-teal-700 bg-teal-50 border-teal-200',
          hoverBorder: 'hover:border-teal-500',
          stat: `${products.length} Kayıtlı Ürün`,
          actionLabel: 'Kataloğu Aç',
          onClick: () => handleOpenInventoryModal(),
        },
      ];
    }

    if (currentRole === 'Depo Sorumlusu') {
      return [
        {
          id: 'WORK_ORDERS' as ScreenState,
          title: 'İş Emri Atama & Saha Görev Takibi',
          description:
            'Depo çalışanlarına ürün transferi, stok çıkışı, mal kabul veya sayım kontrolü iş emri atayın ve sahadaki uygulama durumunu izleyin.',
          icon: UserCheck,
          badge:
            activeWorkOrdersCount > 0
              ? `${activeWorkOrdersCount} Aktif İş Emri`
              : `${workOrders.length} İş Emri`,
          iconTheme: 'text-teal-800 bg-teal-50 border-teal-300',
          hoverBorder: 'hover:border-teal-600',
          stat: `${activeWorkOrdersCount} Sahada Aktif • ${workOrders.length} Toplam`,
          actionLabel: 'İş Emri Ata / İzle',
          onClick: () => {
            setSelectedProduct(null);
            setPreselectedLot(null);
            setPreselectedWorkOrderType(null);
            navigateToScreen('WORK_ORDERS');
          },
        },
        {
          id: 'APPROVALS' as ScreenState,
          title: 'Onay Talepleri',
          description:
            'Depo çalışanlarının gönderdiği stok giriş, çıkış ve transfer taleplerini inceleyin, onaylayın veya reddedin.',
          icon: BellRing,
          badge:
            pendingRequestsCount > 0
              ? `${pendingRequestsCount} Onay Bekliyor`
              : 'Bekleyen Talep Yok',
          iconTheme:
            pendingRequestsCount > 0
              ? 'text-rose-700 bg-rose-50 border-rose-300'
              : 'text-amber-700 bg-amber-50 border-amber-200',
          hoverBorder:
            pendingRequestsCount > 0 ? 'hover:border-rose-500' : 'hover:border-amber-500',
          stat: `${pendingRequestsCount} Onay Bekliyor`,
          actionLabel: 'Onay Ekranı',
          onClick: () => navigateToScreen('APPROVALS'),
        },
        ...baseCards,
        {
          id: 'PRODUCT_ENTRY' as ScreenState,
          title: 'Ürün Girişi (Yeni Ürün Kartı)',
          description:
            'Depoya ilk kez gelen ürünün kartını SKU, barkod, form ve açılış partisi bilgileriyle veritabanına kaydedin.',
          icon: PackagePlus,
          badge: `${products.length} Kayıtlı Ürün`,
          iconTheme: 'text-teal-700 bg-teal-50 border-teal-200',
          hoverBorder: 'hover:border-teal-500',
          stat: `${products.length} Kayıtlı Ürün`,
          actionLabel: 'Ürün Tanımla',
          onClick: () => navigateToScreen('PRODUCT_ENTRY'),
        },
        {
          id: 'SAYIM_DÜZELTME' as ScreenState,
          title: 'Sayım & Stok Farkı Düzeltme',
          description:
            'Fiziksel raf sayımı ile sistem bakiyesi arasında fark oluştuğunda gerekçe kaydıyla stok miktarını eşitleyin.',
          icon: ClipboardCheck,
          badge: 'Sorumlu Yetkili',
          iconTheme: 'text-amber-700 bg-amber-50 border-amber-200',
          hoverBorder: 'hover:border-amber-500',
          stat: 'Fiziksel Sayım Mutabakatı',
          actionLabel: 'Düzeltme Yap',
          onClick: () => {
            setSelectedProduct(null);
            navigateToScreen('SAYIM_DÜZELTME');
          },
        },
        {
          id: 'AUDIT_LOG' as ScreenState,
          title: 'Hareket Geçmişi & Onaylı Geri Alma',
          description:
            'Kendi işlemlerinizi ve depo çalışanlarının hareketlerini inceleyin; hatalı kayıtları Ters Kayıt ile geri alın.',
          icon: History,
          badge: `${visibleTransactions.length} Hareket Kaydı`,
          iconTheme: 'text-slate-700 bg-slate-100 border-slate-300',
          hoverBorder: 'hover:border-slate-500',
          stat: `${visibleTransactions.length} Kayıt`,
          actionLabel: 'Denetim İzi',
          onClick: () => navigateToScreen('AUDIT_LOG'),
        },
      ];
    }

    // Admin Rolü: Yalnızca Yönetim, Karantina, Onay ve Denetim (Saha/Operasyonel işlemler yok)
    return [
      {
        id: 'ADMIN_PANEL' as ScreenState,
        title: 'Sistem & Ana Veri Yönetimi',
        description:
          'Ürün ana verileri, EAN-13 barkod tanımları, kritik stok eşikleri, raf ve ambar adresleri, personel hesapları ve sistem iş kurallarını merkezi olarak yönetin.',
        icon: Settings,
        badge: 'Admin Paneli • Tam Yetki',
        iconTheme: 'text-slate-900 bg-slate-100 border-slate-300',
        hoverBorder: 'hover:border-slate-800',
        stat: `${products.length} Ürün • ${shelves.length} Raf • ${users.length} Personel`,
        actionLabel: 'Yönetim Paneline Git',
        onClick: () => navigateToScreen('ADMIN_PANEL'),
      },
      {
        id: 'QUARANTINE' as ScreenState,
        title: 'Karantinaya Alınanlar Listesi',
        description:
          "SKT'si geçmiş ürünleri, +30 günlük imha sınırındaki partileri ve +30 ile +60 gün kural mekanizmasını inceleyin; serbest bırakma veya imha kararları alın.",
        icon: ShieldAlert,
        badge:
          quarantineItems.length > 0
            ? `${quarantineItems.length} Parti Karantinada`
            : 'Risk Kaydı Yok • Sadece Admin',
        iconTheme:
          quarantineItems.length > 0
            ? 'text-rose-700 bg-rose-50 border-rose-300'
            : 'text-slate-700 bg-slate-50 border-slate-200',
        hoverBorder: 'hover:border-rose-500',
        stat: `${quarantineItems.length} Karantina Partisi`,
        actionLabel: 'Karantinayı Yönet',
        onClick: () => navigateToScreen('QUARANTINE'),
      },
      {
        id: 'APPROVALS' as ScreenState,
        title: 'Onay Bekleyen Personel Talepleri',
        description:
          'Saha çalışanlarının ilettiği stok giriş, çıkış ve ambar transfer onay isteklerini hiyerarşik olarak denetleyin; güvenle onaylayın veya reddedin.',
        icon: BellRing,
        badge:
          pendingRequestsCount > 0
            ? `${pendingRequestsCount} Onay Bekliyor`
            : 'Bekleyen Talep Yok',
        iconTheme:
          pendingRequestsCount > 0
            ? 'text-amber-800 bg-amber-50 border-amber-300'
            : 'text-slate-700 bg-slate-50 border-slate-200',
        hoverBorder:
          pendingRequestsCount > 0 ? 'hover:border-amber-500' : 'hover:border-slate-400',
        stat: `${operationRequests.length} Talep (${pendingRequestsCount} Bekleyen)`,
        actionLabel: 'Talepleri Karara Bağla',
        onClick: () => navigateToScreen('APPROVALS'),
      },
      {
        id: 'WORK_ORDERS' as ScreenState,
        title: 'Saha İş Emirleri İzleme & Görevlendirme',
        description:
          'Depo sorumlularının çalışanlara atadığı tüm transfer, sevkiyat ve sayım iş emirlerini izleyin veya yeni görev atayın.',
        icon: ClipboardList,
        badge:
          activeWorkOrdersCount > 0
            ? `${activeWorkOrdersCount} Aktif İş Emri`
            : `${workOrders.length} İş Emri`,
        iconTheme: 'text-teal-800 bg-teal-50 border-teal-200',
        hoverBorder: 'hover:border-teal-600',
        stat: `${workOrders.length} Toplam İş Emri`,
        actionLabel: 'İş Emirlerini Gör',
        onClick: () => {
          setSelectedProduct(null);
          setPreselectedLot(null);
          setPreselectedWorkOrderType(null);
          navigateToScreen('WORK_ORDERS');
        },
      },
      {
        id: 'AUDIT_LOG' as ScreenState,
        title: 'Hareket Geçmişi & Denetim İzi',
        description:
          'Tüm depo kullanıcılarının gerçekleştirdiği giriş, çıkış ve transfer hareketlerini log bazında izleyin; hatalı kayıtları ters kayıtla güvenle geri alın.',
        icon: History,
        badge: `${visibleTransactions.length} Hareket Kaydı`,
        iconTheme: 'text-indigo-700 bg-indigo-50 border-indigo-200',
        hoverBorder: 'hover:border-indigo-500',
        stat: `${visibleTransactions.length} Toplam İşlem Logu`,
        actionLabel: 'Denetim İzine Git',
        onClick: () => navigateToScreen('AUDIT_LOG'),
      },
    ];
  })();

  const pendingTransactionIds = useMemo(() => {
    const ids = new Set<string>();
    outboxItems.forEach((item) => {
      if (item.status !== 'FAILED_CONFLICT') {
        item.relatedTransactionIds?.forEach((id) => ids.add(id));
      }
    });
    return ids;
  }, [outboxItems]);

  const conflictTransactionIds = useMemo(() => {
    const ids = new Set<string>();
    outboxItems.forEach((item) => {
      if (item.status === 'FAILED_CONFLICT') {
        item.relatedTransactionIds?.forEach((id) => ids.add(id));
      }
    });
    return ids;
  }, [outboxItems]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[#F3F6F8] p-6 text-slate-600">
        <div className="w-8 h-8 rounded-full border-2 border-teal-700 border-t-transparent animate-spin mb-3" />
        <p className="text-xs font-semibold tracking-wide text-slate-500">
          Oturum güvenliği doğrulanıyor...
        </p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginScreen
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          navigateToScreen('HOME', true);
          refreshWarehouseData(user);
        }}
      />
    );
  }

  return (
    <main className="min-h-screen flex flex-col bg-[#F3F6F8] text-slate-900">
      <Header
        currentRole={currentRole}
        currentUser={currentUser}
        onLogout={handleLogout}
        isOnline={isOnline}
        onToggleNetwork={handleToggleNetwork}
        pendingQueueCount={outboxItems.length}
        activeScreen={activeScreen}
        onGoHome={handleGoHome}
        pendingRequests={pendingRequests}
        onNotificationClick={handleNotificationClick}
        assignedWorkOrders={myActiveWorkOrders}
        onWorkOrderNotificationClick={handleWorkOrderNotificationClick}
        onRefreshNotifications={handleRefreshNotifications}
        simulationMode={simulationMode}
        onChangeSimulationMode={handleChangeSimulationMode}
        outboxItems={outboxItems}
        isSyncingOutbox={isSyncingOutbox}
        isSlowNetwork={isSlowNetwork}
        onSyncNow={() => void flushOutbox({ manual: true, includeConflicts: true })}
        onRetryOutboxItem={handleRetryConflictItem}
        onDiscardOutboxItem={handleDiscardOutboxItem}
      />

      <div className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-8 flex flex-col gap-4 sm:gap-6 pb-24 md:pb-8">
        {/* Network / Sync Banner if triggered */}
        {!networkPopup && networkNotice && (
          <div
            className={`w-full border rounded-xl p-3 sm:p-3.5 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 shadow-2xs ${
              networkNoticeTone === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : networkNoticeTone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <span className="flex-1 min-w-[200px]">{networkNotice}</span>
            <div className="flex items-center gap-2 shrink-0">
              {outboxItems.length > 0 && isOnline && simulationMode !== 'OFFLINE' && (
                <button
                  type="button"
                  disabled={isSyncingOutbox}
                  onClick={() => void flushOutbox({ manual: true, includeConflicts: true })}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {isSyncingOutbox ? 'Senkronize Ediliyor...' : 'Şimdi Senkronize Et'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setNetworkNotice(null)}
                className="text-xs font-bold hover:underline cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        )}

        {activeScreen === 'HOME' ? (
          <>
            {/* Assigned Active Work Orders Alert Banner for Depo Çalışanı */}
            {currentRole === 'Depo Çalışanı' && myActiveWorkOrdersCount > 0 && (
              <section
                aria-label="Atanmış Aktif İş Emirleri"
                className="bg-white border-2 border-teal-500 rounded-2xl p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
              >
                <div className="flex items-start sm:items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-teal-50 text-teal-800 border border-teal-300 shrink-0">
                    <ClipboardList className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-bold text-slate-900">
                        Depo Sorumlusu Tarafından Size Atanmış İş Emirleri Var
                      </h2>
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-900 bg-teal-100 px-2.5 py-0.5 rounded-full border border-teal-300 tabular-nums">
                        {myActiveWorkOrdersCount} Aktif Görev
                      </span>
                      {myUrgentWorkOrdersCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-800 bg-rose-100 px-2.5 py-0.5 rounded-full border border-rose-200 tabular-nums">
                          {myUrgentWorkOrdersCount} Acil
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Raf transferi, sevkiyat çıkışı veya sayım kontrolü görevlerinizi sırasıyla başlatıp tamamlayabilirsiniz.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToScreen('WORK_ORDERS')}
                  className="w-full sm:w-auto min-h-11 px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-bold transition-all cursor-pointer shrink-0 flex items-center justify-center gap-2"
                >
                  <span>İş Emirlerimi Görüntüle</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </section>
            )}

            {/* Pending Approval Requests Alert Banner for Depo Sorumlusu & Admin */}
            {(currentRole === 'Depo Sorumlusu' || currentRole === 'Admin') &&
              pendingRequestsCount > 0 && (
                <section
                  aria-label="Bekleyen Onay Talepleri"
                  className="bg-gradient-to-r from-amber-50 via-white to-rose-50 border-2 border-amber-300 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800 border border-amber-300 shrink-0">
                      <BellRing className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-bold text-slate-900">
                          Onayınızı Bekleyen Personel Talepleri Var
                        </h2>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-800 bg-rose-100 px-2.5 py-0.5 rounded-full border border-rose-200">
                          {pendingRequestsCount} Bekleyen Talep
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Depo çalışanlarının gönderdiği stok giriş, çıkış ve transfer talepleri onayınızdan sonra işleme alınacaktır.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToScreen('APPROVALS')}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-bold shadow-xs transition-all cursor-pointer shrink-0 flex items-center justify-center gap-2"
                  >
                    <span>Talepleri İncele &amp; Onayla</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </section>
              )}

            {/* Top Priority Operational Alerts & Action Guidance (Only for floor warehouse roles) */}
            {currentRole !== 'Admin' &&
              (criticalProducts.length > 0 || expiringBatches.length > 0) && (
                <section
                  aria-label="Acil Operasyonel Uyarılar"
                className="bg-gradient-to-r from-amber-50/90 via-white to-rose-50/90 border border-amber-300/80 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-amber-200/70">
                  <div className="flex items-start sm:items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-amber-100 text-amber-800 border border-amber-300 shrink-0 mt-0.5 sm:mt-0">
                      <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-bold text-slate-900">
                          Acil Operasyonel Uyarılar &amp; Aksiyon Rehberi
                        </h2>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-800 bg-rose-100 px-2 py-0.5 rounded-full border border-rose-200">
                          {criticalProducts.length + expiringBatches.length} Öncelikli Aksiyon
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Depo akışının aksamaması için aşağıdaki kritik stok ve miat uyarılarına öncelik verin.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
                  {/* Critical Stock Products */}
                  <div className="bg-white border border-amber-200 rounded-xl p-3.5 sm:p-4 shadow-2xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 pb-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <h3 className="text-sm font-bold text-slate-900">
                          Kritik Stok Seviyesinin Altındaki Ürünler
                        </h3>
                      </div>
                      <span className="text-[11px] sm:text-xs font-semibold text-amber-800 bg-amber-50 px-2 sm:px-2.5 py-0.5 rounded-full border border-amber-200 whitespace-nowrap shrink-0">
                        İkmal Gerekli ({criticalProducts.length})
                      </span>
                    </div>

                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {criticalProducts.length === 0 ? (
                        <div className="py-5 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <span>Kritik stok seviyesinin altında ürün bulunmuyor.</span>
                        </div>
                      ) : (
                        criticalProducts.map((cp) => {
                          const total = cp.batches.reduce((s, b) => s + b.quantity, 0);
                          return (
                            <div
                              key={cp.id}
                              className="p-3 rounded-xl bg-amber-50/40 border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3"
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-bold text-amber-900">
                                    {cp.sku}
                                  </span>
                                  <span className="text-xs font-bold text-slate-900">{cp.name}</span>
                                </div>
                                <span className="text-[11px] text-slate-600">
                                  Mevcut:{' '}
                                  <strong className="text-amber-700">
                                    {total} Koli
                                  </strong>{' '}
                                  • Kritik Eşik: {cp.minCriticalStock} Koli
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedProduct(cp);
                                  navigateToScreen('STOK_GİRİŞİ');
                                }}
                                className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shrink-0 cursor-pointer text-center transition-colors"
                              >
                                Sipariş Oluştur
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Expiring Batches (< 30 Days) */}
                  <div className="bg-white border border-rose-200 rounded-xl p-3.5 sm:p-4 shadow-2xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 pb-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <Clock className="w-4 h-4 text-rose-600 shrink-0" />
                        <h3 className="text-sm font-bold text-slate-900">
                          SKT İmha / Karantina Sınırındaki Partiler (Servis Bazlı)
                        </h3>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span className="text-[11px] sm:text-xs font-semibold text-rose-800 bg-rose-50 px-2 sm:px-2.5 py-0.5 rounded-full border border-rose-200 whitespace-nowrap shrink-0">
                          İmha / Karantina ({expiringBatches.length})
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {expiringBatches.length === 0 ? (
                        <div className="py-5 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <span>Miadı imha/karantina sınırında olan parti bulunmuyor.</span>
                        </div>
                      ) : (
                        expiringBatches.map((item) => (
                          <div
                            key={`${item.product.id}-${item.lotNumber}`}
                            className="p-3 rounded-xl bg-rose-50/50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-rose-800">
                                  {item.lotNumber}
                                </span>
                                <span className="text-xs font-bold text-slate-900">
                                  {item.product.name}
                                </span>
                              </div>
                              <span className="text-[11px] text-rose-700 font-medium">
                                SKT: {item.expiryDate} ({item.days} gün kaldı • {item.product.servingsPerUnit} {getServingLabel(item.product.form)} → {item.disposalThresholdDays} gün imha eşiği)
                              </span>
                            </div>
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 shrink-0">
                              {currentRole === 'Depo Sorumlusu' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedProduct(item.product);
                                    setPreselectedLot(item.lotNumber);
                                    setPreselectedWorkOrderType('TRANSFER');
                                    navigateToScreen('WORK_ORDERS');
                                  }}
                                  className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-lg bg-white hover:bg-teal-50 text-teal-800 border border-teal-300 text-xs font-bold shrink-0 cursor-pointer text-center transition-colors"
                                >
                                  Çalışana İş Emri Ata
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedProduct(item.product);
                                  setPreselectedLot(item.lotNumber);
                                  navigateToScreen('TRANSFER');
                                }}
                                className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold shrink-0 cursor-pointer text-center transition-colors"
                              >
                                İmha / Karantinaya Ayır
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Top Welcome & Operational KPI Summary */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4 sm:space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 border-b border-slate-100">
                <div className="space-y-1">
                  <h2 className="text-lg sm:text-2xl font-bold text-slate-900">
                    {currentRole === 'Admin'
                      ? 'Biorasence Yönetim & Sistem Kontrol Merkezi'
                      : 'Biorasence Depo Operasyon ve Stok Yönetim Merkezi'}
                  </h2>
                  {currentRole !== 'Depo Çalışanı' && (
                    <p className="text-xs text-slate-500 hidden md:block">
                      {currentRole === 'Admin'
                        ? 'Sistem ana verileri, karantina yönetimi, personel yetkileri ve talep onaylarını merkezi olarak yönetebilirsiniz.'
                        : 'Ürün girişi, doğrudan stok hareketleri, personel talep onayları, fiziksel sayım düzeltme ve onaylı işlem geri alma yetkiniz açıktır.'}
                    </p>
                  )}
                </div>

                {/* Quick Admin Shortcuts (Only visible to Admin role) */}
                {currentRole === 'Admin' && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => navigateToScreen('QUARANTINE')}
                      className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border transition-all cursor-pointer shrink-0 bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-300 shadow-2xs"
                    >
                      <ShieldAlert className="w-4 h-4 text-rose-600" />
                      <span>
                        Karantina Listesi
                        {quarantineItems.length > 0 ? ` (${quarantineItems.length})` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateToScreen('ADMIN_PANEL')}
                      className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border transition-all cursor-pointer shrink-0 bg-slate-900 hover:bg-slate-800 text-white border-slate-900 shadow-xs"
                    >
                      <Settings className="w-4 h-4 text-teal-400" />
                      <span>Sistem &amp; Ana Veri Yönetimi (Admin)</span>
                    </button>
                  </div>
                )}
              </div>

              {/* 4 KPI Status Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
                <div className="p-3 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2.5 sm:gap-3.5">
                  <div className="p-2 sm:p-2.5 rounded-xl bg-teal-50 text-teal-700 border border-teal-200 shrink-0">
                    <Package className="w-4 sm:w-5 h-4 sm:h-5" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] sm:text-xs text-slate-500 block truncate">Kayıtlı Ürün</span>
                    <strong className="text-sm sm:text-lg font-bold text-slate-900 font-mono block truncate">
                      {products.length} Ürün
                    </strong>
                  </div>
                </div>

                <div className="p-3 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2.5 sm:gap-3.5">
                  <div className="p-2 sm:p-2.5 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                    <AlertTriangle className="w-4 sm:w-5 h-4 sm:h-5" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] sm:text-xs text-slate-500 block truncate">Kritik Stok</span>
                    <strong className="text-sm sm:text-lg font-bold text-amber-800 font-mono block truncate">
                      {criticalProducts.length} Ürün
                    </strong>
                  </div>
                </div>

                <div className="p-3 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2.5 sm:gap-3.5">
                  <div className="p-2 sm:p-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                    <Clock className="w-4 sm:w-5 h-4 sm:h-5" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] sm:text-xs text-slate-500 block truncate">
                      SKT &lt; {systemRules.minExpiryDaysForExit} Gün
                    </span>
                    <strong className="text-sm sm:text-lg font-bold text-rose-700 font-mono block truncate">
                      {expiringBatches.length} Parti
                    </strong>
                  </div>
                </div>

                <div className="p-3 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2.5 sm:gap-3.5">
                  <div className="p-2 sm:p-2.5 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                    <MapPin className="w-4 sm:w-5 h-4 sm:h-5" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] sm:text-xs text-slate-500 block truncate">Aktif Raf</span>
                    <strong className="text-sm sm:text-lg font-bold text-slate-900 font-mono block truncate">
                      {shelves.filter((s) => s.isActive).length} Raf
                    </strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Empty State Banner if no products exist in DB yet */}
            {products.length === 0 && (
              <div className="bg-white border border-teal-200/90 rounded-2xl p-6 sm:p-8 text-center space-y-4 shadow-2xs">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700">
                  <Package className="w-7 h-7" />
                </div>
                <div className="space-y-1.5 max-w-lg mx-auto">
                  <h3 className="text-base sm:text-lg font-bold text-slate-900">
                    Veritabanı Canlı Bağlantısı Aktif • Henüz Ürün Kaydı Yok
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Sisteminiz doğrudan Supabase PostgreSQL veritabanına bağlıdır ve kod içerisindeki tüm yapay/örnek veriler kaldırılmıştır. Depo operasyonlarını başlatmak için Admin panelinden ilk raf ve ürünlerinizi tanımlayabilirsiniz.
                  </p>
                </div>
                {currentRole === 'Admin' && (
                  <button
                    type="button"
                    onClick={() => navigateToScreen('ADMIN_PANEL')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold transition-all shadow-xs cursor-pointer"
                  >
                    <Settings className="w-4 h-4" />
                    <span>Admin Paneline Git &amp; İlk Ürün/Rafı Tanımla</span>
                  </button>
                )}
                {currentRole === 'Depo Sorumlusu' && (
                  <button
                    type="button"
                    onClick={() => navigateToScreen('PRODUCT_ENTRY')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold transition-all shadow-xs cursor-pointer"
                  >
                    <PackagePlus className="w-4 h-4" />
                    <span>İlk Ürün Kartını Gir</span>
                  </button>
                )}
              </div>
            )}

            {/* Core Warehouse Operation Cards Grid */}
            <div
              className={`grid gap-4 sm:gap-6 ${
                currentRole === 'Admin'
                  ? 'grid-cols-1 md:grid-cols-2'
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {actionCards.map((card) => {
                const IconComponent = card.icon;
                return (
                  <div
                    key={card.id}
                    onClick={card.onClick}
                    className={`group bg-white border border-slate-200/90 ${card.hoverBorder} rounded-2xl p-5 sm:p-6 flex flex-col justify-between transition-all cursor-pointer shadow-2xs hover:shadow-md active:scale-[0.99]`}
                  >
                    <div className="space-y-3.5 sm:space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className={`p-2.5 sm:p-3 rounded-xl border ${card.iconTheme}`}>
                          <IconComponent className="w-5 sm:w-6 h-5 sm:h-6" />
                        </div>
                        {card.badge && (
                          <span className="text-[11px] sm:text-xs font-semibold text-slate-600 bg-slate-100 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full border border-slate-200 flex items-center gap-1">
                            {card.badge}
                          </span>
                        )}
                      </div>

                      <div>
                        <h3 className="text-base sm:text-lg font-bold text-slate-900 group-hover:text-teal-700 transition-colors">
                          {card.title}
                        </h3>
                        <p className="text-xs sm:text-sm text-slate-600 mt-1 sm:mt-1.5 leading-relaxed">
                          {card.description}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 sm:mt-6 pt-3.5 sm:pt-4 border-t border-slate-100 flex items-center justify-between">
                      {card.stat ? (
                        <span className="text-[11px] sm:text-xs font-semibold text-slate-500 font-mono">
                          {card.stat}
                        </span>
                      ) : (
                        <span />
                      )}
                      <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-teal-700 group-hover:text-teal-800 transition-colors">
                        <span>{card.actionLabel || 'Modülü Aç'}</span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : activeScreen === 'WORK_ORDERS' ? (
          <WorkOrdersPanel
            workOrders={workOrders}
            products={products}
            shelves={shelves}
            users={users}
            systemRules={systemRules}
            currentUser={currentUser}
            currentRole={currentRole}
            initialProduct={selectedProduct}
            initialLot={preselectedLot}
            initialType={preselectedWorkOrderType}
            focusedWorkOrderId={focusedWorkOrderId}
            onClearFocusedWorkOrder={() => setFocusedWorkOrderId(null)}
            onCreateWorkOrder={handleCreateWorkOrder}
            onStartWorkOrder={handleStartWorkOrder}
            onCompleteWorkOrder={handleCompleteWorkOrder}
            onCancelWorkOrder={handleCancelWorkOrder}
            onOpenCountAdjustment={(prod, lotNum) => {
              setSelectedProduct(prod);
              setPreselectedLot(lotNum);
              navigateToScreen('SAYIM_DÜZELTME');
            }}
            onRefresh={refreshWarehouseData}
            onBackHome={() => {
              setSelectedProduct(null);
              setPreselectedLot(null);
              setPreselectedWorkOrderType(null);
              handleGoHome();
            }}
          />
        ) : activeScreen === 'APPROVALS' ? (
          <ApprovalRequestsPanel
            requests={operationRequests}
            currentUser={currentUser}
            currentRole={currentRole}
            onApproveRequest={handleApproveRequest}
            onRejectRequest={handleRejectRequest}
            onRefresh={refreshWarehouseData}
            onBackHome={handleGoHome}
            focusedRequestId={focusedRequestId}
            onClearFocusedRequest={() => setFocusedRequestId(null)}
          />
        ) : activeScreen === 'AUDIT_LOG' ? (
          <AuditTrail
            transactions={visibleTransactions}
            currentRole={currentRole}
            currentUser={currentUser}
            onRollbackTransaction={handleRollbackTransaction}
            onBackHome={handleGoHome}
            pendingTransactionIds={pendingTransactionIds}
            conflictTransactionIds={conflictTransactionIds}
          />
        ) : activeScreen === 'PRODUCT_ENTRY' ? (
          <ProductEntryPanel
            currentRole={currentRole}
            products={products}
            shelves={shelves}
            isOnline={isOnline}
            onCreateProduct={handleCreateProductRecord}
            onBackHome={handleGoHome}
          />
        ) : activeScreen === 'QUARANTINE' ? (
          <QuarantineListPanel
            currentRole={currentRole}
            products={products}
            shelves={shelves}
            transactions={transactions}
            systemRules={systemRules}
            onQuickMoveToQuarantine={handleQuickMoveToQuarantine}
            onReleaseFromQuarantine={handleReleaseFromQuarantine}
            onOpenTransferForProduct={(prod) => {
              setSelectedProduct(prod);
              navigateToScreen('TRANSFER');
            }}
            onOpenCountAdjustForProduct={(prod) => {
              setSelectedProduct(prod);
              navigateToScreen('SAYIM_DÜZELTME');
            }}
            onOpenAdminRules={() => navigateToScreen('ADMIN_PANEL')}
            onBackHome={handleGoHome}
          />
        ) : activeScreen === 'ADMIN_PANEL' ? (
          <AdminPanel
            currentRole={currentRole}
            products={products}
            shelves={shelves}
            users={users}
            systemRules={systemRules}
            onAddProduct={handleAddProduct}
            onUpdateProduct={handleUpdateProduct}
            onUpdateProductThreshold={handleUpdateProductThreshold}
            onDeleteProduct={handleDeleteProduct}
            onAddShelf={handleAddShelf}
            onToggleShelfStatus={handleToggleShelfStatus}
            onDeleteShelf={handleDeleteShelf}
            onAddUser={handleAddUser}
            onUpdateUserRole={handleUpdateUserRole}
            onToggleUserStatus={handleToggleUserStatus}
            onDeleteUser={handleDeleteUser}
            onResetPassword={handleResetPassword}
            onUpdateSystemRules={handleUpdateSystemRules}
            onResetSystemData={handleResetToDefault}
            onOpenQuarantineList={() => navigateToScreen('QUARANTINE')}
            onBackHome={handleGoHome}
          />
        ) : (
          <OperationStepView
            mode={activeScreen}
            products={products}
            shelves={shelves}
            systemRules={systemRules}
            selectedProduct={selectedProduct}
            initialLot={preselectedLot}
            onSelectProduct={(prod) => {
              setPreselectedLot(null);
              setSelectedProduct(prod);
            }}
            currentRole={currentRole}
            currentUser={currentUser}
            users={users}
            workOrders={workOrders}
            operationRequests={operationRequests}
            onOpenApprovals={() => navigateToScreen('APPROVALS')}
            onOpenWorkOrders={() => navigateToScreen('WORK_ORDERS')}
            onAssignWorkOrder={handleCreateWorkOrder}
            isOnline={isOnline}
            onBackHome={() => {
              setPreselectedLot(null);
              handleGoHome();
            }}
            onSwitchMode={(newMode) => navigateToScreen(newMode)}
            onExecuteTransaction={handleExecuteTransaction}
          />
        )}
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR (Thumb-friendly for mobile browsers) */}
      <nav
        aria-label="Mobil Hızlı Menü"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1 py-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-lg flex items-center justify-around"
      >
        {currentRole === 'Admin' ? (
          <>
            <button
              type="button"
              onClick={handleGoHome}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'HOME'
                  ? 'text-teal-700 font-bold bg-teal-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Home className="w-4 h-4" />
              <span className="text-[10px]">Ana Ekran</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToScreen('ADMIN_PANEL')}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'ADMIN_PANEL'
                  ? 'text-slate-900 font-bold bg-slate-100'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="w-4 h-4" />
              <span className="text-[10px]">Yönetim</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToScreen('QUARANTINE')}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'QUARANTINE'
                  ? 'text-rose-700 font-bold bg-rose-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              <span className="text-[10px]">
                Karantina{quarantineItems.length > 0 ? ` (${quarantineItems.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigateToScreen('APPROVALS')}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'APPROVALS'
                  ? 'text-amber-800 font-bold bg-amber-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BellRing className="w-4 h-4" />
              <span className="text-[10px]">
                Onaylar{pendingRequestsCount > 0 ? ` (${pendingRequestsCount})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigateToScreen('AUDIT_LOG')}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'AUDIT_LOG'
                  ? 'text-indigo-700 font-bold bg-indigo-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-4 h-4" />
              <span className="text-[10px]">Denetim</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={handleGoHome}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'HOME'
                  ? 'text-teal-700 font-bold bg-teal-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Home className="w-4 h-4" />
              <span className="text-[10px]">Ana Ekran</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedProduct(null);
                navigateToScreen('SORGULAMA');
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'SORGULAMA'
                  ? 'text-teal-700 font-bold bg-teal-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Scan className="w-4 h-4" />
              <span className="text-[10px]">Sorgula</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedProduct(null);
                navigateToScreen('STOK_GİRİŞİ');
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'STOK_GİRİŞİ'
                  ? 'text-blue-700 font-bold bg-blue-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span className="text-[10px]">Giriş</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedProduct(null);
                navigateToScreen('STOK_ÇIKIŞI');
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'STOK_ÇIKIŞI'
                  ? 'text-emerald-700 font-bold bg-emerald-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ArrowUpRight className="w-4 h-4" />
              <span className="text-[10px]">Çıkış</span>
            </button>

            <button
              type="button"
              onClick={() => navigateToScreen('AUDIT_LOG')}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'AUDIT_LOG'
                  ? 'text-slate-900 font-bold bg-slate-100'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-4 h-4" />
              <span className="text-[10px]">Geçmiş</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedProduct(null);
                setPreselectedLot(null);
                setPreselectedWorkOrderType(null);
                navigateToScreen('WORK_ORDERS');
              }}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                activeScreen === 'WORK_ORDERS'
                  ? 'text-teal-800 font-bold bg-teal-50'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span className="text-[10px]">
                {currentRole === 'Depo Sorumlusu'
                  ? `İş Emri${activeWorkOrdersCount > 0 ? ` (${activeWorkOrdersCount})` : ''}`
                  : `Emirler${myActiveWorkOrdersCount > 0 ? ` (${myActiveWorkOrdersCount})` : ''}`}
              </span>
            </button>

            {currentRole === 'Depo Sorumlusu' ? (
              <button
                type="button"
                onClick={() => navigateToScreen('APPROVALS')}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                  activeScreen === 'APPROVALS'
                    ? 'text-amber-800 font-bold bg-amber-50'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <BellRing className="w-4 h-4" />
                <span className="text-[10px]">
                  Onay{pendingRequestsCount > 0 ? ` (${pendingRequestsCount})` : ''}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigateToScreen('APPROVALS')}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1 px-2 rounded-xl transition-all min-w-[56px] ${
                  activeScreen === 'APPROVALS'
                    ? 'text-amber-800 font-bold bg-amber-50'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <BellRing className="w-4 h-4" />
                <span className="text-[10px]">
                  Talep{myPendingRequestsCount > 0 ? ` (${myPendingRequestsCount})` : ''}
                </span>
              </button>
            )}
          </>
        )}
      </nav>

      {/* Product Catalog Modal */}
      <InventoryModal
        isOpen={isInventoryModalOpen}
        onClose={handleCloseInventoryModal}
        products={products}
        onSelectProduct={(p) => {
          setSelectedProduct(p);
          if (activeScreen === 'HOME') {
            navigateToScreen('SORGULAMA');
          }
        }}
      />

      {/* Network Resilience Pop-up Modal (Scroll'dan bağımsız görünür) */}
      {networkPopup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={networkPopup.title}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`p-2.5 rounded-xl border shrink-0 ${
                    networkPopup.kind === 'CONFLICT'
                      ? 'bg-rose-50 text-rose-600 border-rose-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                  }`}
                >
                  {networkPopup.kind === 'CONFLICT' ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : networkPopup.kind === 'SLOW_SERVER' ? (
                    <Clock className="w-5 h-5" />
                  ) : (
                    <WifiOff className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                      networkPopup.kind === 'CONFLICT'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {networkPopup.kind === 'SLOW_SERVER'
                      ? 'Ağ Gecikmesi'
                      : networkPopup.kind === 'CONFLICT'
                      ? 'Senkron Hatası'
                      : 'Yerel Kuyruk Koruması'}
                  </span>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 mt-1 leading-snug">
                    {networkPopup.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                aria-label="Uyarıyı Kapat"
                onClick={() => setNetworkPopup(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {networkPopup.operationLabel && (
              <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                <span className="text-slate-500">İşlem: </span>
                <strong className="text-slate-900">{networkPopup.operationLabel}</strong>
              </div>
            )}

            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {networkPopup.message}
            </p>

            {networkPopup.detail && (
              <p className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 break-words">
                {networkPopup.detail}
              </p>
            )}

            {outboxItems.length > 0 && (
              <div className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-amber-50/70 border border-amber-200 text-amber-900">
                <span>Kuyrukta bekleyen toplam kayıt</span>
                <strong className="font-mono tabular-nums">{outboxItems.length} işlem</strong>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {networkPopup.kind !== 'SLOW_SERVER' &&
                outboxItems.length > 0 &&
                isOnline &&
                simulationMode !== 'OFFLINE' && (
                  <button
                    type="button"
                    disabled={isSyncingOutbox}
                    onClick={() => {
                      setNetworkPopup(null);
                      void flushOutbox({ manual: true, includeConflicts: true });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isSyncingOutbox ? 'animate-spin' : ''}`}
                    />
                    <span>Şimdi Senkronize Et</span>
                  </button>
                )}

              <button
                type="button"
                onClick={() => setNetworkPopup(null)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                {networkPopup.kind === 'SLOW_SERVER' ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Arka Planda Devam Et</span>
                  </>
                ) : (
                  <span>Anladım, Kapat</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
