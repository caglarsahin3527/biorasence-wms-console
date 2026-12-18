'use client';

import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Package,
  Calendar,
  MapPin,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  ClipboardCheck,
  Lock,
  ShieldAlert,
  ShieldCheck,
  AlertCircle,
  Image as ImageIcon,
  Maximize2,
  X,
  Clock,
  Send,
  Sparkles,
  Layers,
  UserCheck,
  User,
  ClipboardList,
} from 'lucide-react';
import {
  Product,
  UserRole,
  ShelfLocation,
  SystemRules,
  WarehouseUser,
  OperationRequest,
  WorkOrder,
  WorkOrderType,
  WorkOrderPriority,
  isProductCriticalStock,
  getTotalStockInCartons,
  getProductDisposalDays,
  getWarehouseReferenceDate,
  getServingLabel,
  WAREHOUSE_ZONES,
  WAREHOUSE_ZONE_LABELS,
  SHELF_CAPACITY_CARTONS,
  ShelfDistributionPlan,
  isQuarantineShelf,
  resolveShelfZone,
  getShelfOccupancy,
  getShelfRemainingCapacity,
  findSameProductConsolidationShelves,
  planShelfDistribution,
  buildSplitLotAllocations,
} from '../data/mockData';
import { BarcodeScannerCard } from './BarcodeScannerCard';

export type ActiveOperationMode =
  | 'SORGULAMA'
  | 'STOK_GİRİŞİ'
  | 'STOK_ÇIKIŞI'
  | 'TRANSFER'
  | 'SAYIM_DÜZELTME';

interface OperationStepViewProps {
  mode: ActiveOperationMode;
  products: Product[];
  shelves: ShelfLocation[];
  systemRules: SystemRules;
  selectedProduct: Product | null;
  initialLot?: string | null;
  onSelectProduct: (product: Product | null) => void;
  currentRole: UserRole;
  currentUser?: WarehouseUser | null;
  users?: WarehouseUser[];
  workOrders?: WorkOrder[];
  operationRequests?: OperationRequest[];
  onOpenApprovals?: () => void;
  onOpenWorkOrders?: () => void;
  onAssignWorkOrder?: (input: {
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
  }) => { success: boolean; error?: string; workOrderId?: string };
  isOnline: boolean;
  onBackHome: () => void;
  onSwitchMode: (newMode: ActiveOperationMode) => void;
  onExecuteTransaction: (params: {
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
  }) => { success: boolean; error?: string; isPendingApproval?: boolean; requestId?: string };
}

const MODE_META: Record<
  ActiveOperationMode,
  { title: string; subtitle: string; badgeClass: string; btnClass: string }
> = {
  SORGULAMA: {
    title: 'Barkod & Stok Konum Sorgulama',
    subtitle: 'Ürünün barkodunu okutarak parti bakiyelerini, SKT ve raf konumunu inceleyin.',
    badgeClass: 'text-teal-800 bg-teal-50 border-teal-200',
    btnClass: 'bg-teal-700 hover:bg-teal-800 text-white',
  },
  STOK_GİRİŞİ: {
    title: 'Stok Girişi (Mal Kabul)',
    subtitle: 'Depoya yeni gelen ürünleri parti (lot) numarası, SKT ve hedef raf ile kaydedin.',
    badgeClass: 'text-blue-800 bg-blue-50 border-blue-200',
    btnClass: 'bg-blue-600 hover:bg-blue-700 text-white',
  },
  STOK_ÇIKIŞI: {
    title: 'Stok Çıkışı (FEFO Sevkiyat)',
    subtitle: 'Son kullanma tarihi en yakın olan partiden (FEFO kuralı) sevkiyat çıkışı yapın.',
    badgeClass: 'text-emerald-800 bg-emerald-50 border-emerald-200',
    btnClass: 'bg-emerald-600 hover:bg-emerald-700 text-white',
  },
  TRANSFER: {
    title: 'Raf & Ambar Transferi',
    subtitle: 'Seçili partiyi aynı ambar içindeki raflara veya farklı ambarlara (A1, B2, C1) aktarın.',
    badgeClass: 'text-indigo-800 bg-indigo-50 border-indigo-200',
    btnClass: 'bg-indigo-600 hover:bg-indigo-700 text-white',
  },
  SAYIM_DÜZELTME: {
    title: 'Sayım & Stok Farkı Düzeltme',
    subtitle: 'Fiziksel raf sayımı ile sistemdeki stok miktarını eşitleyin (Sorumlu / Admin Yetkisi).',
    badgeClass: 'text-amber-800 bg-amber-50 border-amber-200',
    btnClass: 'bg-amber-600 hover:bg-amber-700 text-white',
  },
};

export const OperationStepView: React.FC<OperationStepViewProps> = ({
  mode,
  products,
  shelves,
  systemRules,
  selectedProduct,
  initialLot,
  onSelectProduct,
  currentRole,
  currentUser,
  users = [],
  workOrders = [],
  operationRequests = [],
  onOpenApprovals,
  onOpenWorkOrders,
  onAssignWorkOrder,
  isOnline,
  onBackHome,
  onSwitchMode,
  onExecuteTransaction,
}) => {
  const activeShelves = shelves.filter((s) => s.isActive);
  const [selectedLot, setSelectedLot] = useState<string>('');
  const [amount, setAmount] = useState<number>(1);
  const [targetShelf, setTargetShelf] = useState<string>(
    activeShelves[0]?.code || ''
  );
  const [targetWarehouseFilter, setTargetWarehouseFilter] = useState<'ALL' | ShelfLocation['zone']>('ALL');
  const [entryWarehouseFilter, setEntryWarehouseFilter] = useState<'ALL' | ShelfLocation['zone']>('ALL');
  const [entryLotNumber, setEntryLotNumber] = useState<string>('');
  const [entryExpiryDate, setEntryExpiryDate] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [unmatchedBarcode, setUnmatchedBarcode] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<{
    title: string;
    message: string;
    canRedirectQuarantine?: boolean;
  } | null>(null);
  const [isImageModalOpen, setIsImageModalOpen] = useState(false);
  const [distributionSuggestion, setDistributionSuggestion] = useState<{
    plan: ShelfDistributionPlan;
    targetZone: ShelfLocation['zone'];
    sourceReason: 'OVERFLOW' | 'CONSOLIDATION_SPLIT';
  } | null>(null);

  // Depo Sorumlusu için doğrudan operasyon ekranı içinden Çalışana İş Emri Atama state'leri
  const canAssignFromOperation =
    (currentRole === 'Depo Sorumlusu' || currentRole === 'Admin') &&
    Boolean(onAssignWorkOrder) &&
    (mode === 'TRANSFER' ||
      mode === 'STOK_ÇIKIŞI' ||
      mode === 'STOK_GİRİŞİ' ||
      mode === 'SAYIM_DÜZELTME');

  const assignableWorkers = React.useMemo(
    () => users.filter((u) => u.role === 'Depo Çalışanı' && u.isActive !== false),
    [users]
  );

  const activeWorkerLoadMap = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const wo of workOrders) {
      if (wo.status === 'ATANDI' || wo.status === 'İŞLEMDE') {
        counts[wo.assignedToId] = (counts[wo.assignedToId] || 0) + 1;
      }
    }
    return counts;
  }, [workOrders]);

  const [executionMethod, setExecutionMethod] = useState<'ASSIGN_WORKER' | 'DIRECT'>(
    currentRole === 'Depo Sorumlusu' &&
      (mode === 'TRANSFER' || mode === 'STOK_ÇIKIŞI' || mode === 'STOK_GİRİŞİ')
      ? 'ASSIGN_WORKER'
      : 'DIRECT'
  );
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [assignPriority, setAssignPriority] = useState<WorkOrderPriority>('NORMAL');
  const [assignDueAt, setAssignDueAt] = useState<string>('');

  useEffect(() => {
    if (!selectedWorkerId && assignableWorkers.length > 0) {
      setSelectedWorkerId(assignableWorkers[0].id);
    }
  }, [assignableWorkers, selectedWorkerId]);

  useEffect(() => {
    if (!canAssignFromOperation) {
      setExecutionMethod('DIRECT');
    } else if (
      currentRole === 'Depo Sorumlusu' &&
      (mode === 'TRANSFER' || mode === 'STOK_ÇIKIŞI' || mode === 'STOK_GİRİŞİ')
    ) {
      setExecutionMethod('ASSIGN_WORKER');
    } else if (mode === 'SAYIM_DÜZELTME') {
      setExecutionMethod('DIRECT');
    }
  }, [mode, currentRole, canAssignFromOperation]);

  const isAssigningToWorker = canAssignFromOperation && executionMethod === 'ASSIGN_WORKER';

  const meta = MODE_META[mode];

  const today = new Date(getWarehouseReferenceDate());
  const getDaysUntilExpiry = (expiryDate: string) =>
    Math.ceil((new Date(expiryDate).getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  const productExpiryThreshold = selectedProduct
    ? getProductDisposalDays(selectedProduct, systemRules.minExpiryDaysForExit)
    : systemRules.minExpiryDaysForExit;

  // FEFO eligible batches for automatic multi-batch exit (valid SKT, not quarantined, qty > 0)
  const eligibleFefoBatches = selectedProduct
    ? [...selectedProduct.batches]
        .filter(
          (b) =>
            b.quantity > 0 &&
            !b.isQuarantine &&
            !b.shelfLocation.includes('KARANTINA') &&
            getDaysUntilExpiry(b.expiryDate) > productExpiryThreshold
        )
        .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime())
    : [];

  // Çıkış modunda sadece satışa/sevkiyata uygun lotlar gösterilir (SKT geçmiş, SKT+30 veya karantina lotları filtrelenir)
  const displayedBatches = mode === 'STOK_ÇIKIŞI'
    ? eligibleFefoBatches
    : selectedProduct?.batches || [];

  const fefoBatch = selectedProduct
    ? (mode === 'STOK_ÇIKIŞI' && eligibleFefoBatches.length > 0
        ? eligibleFefoBatches[0]
        : [...selectedProduct.batches].sort(
            (a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime()
          )[0] || null)
    : null;

  // Auto-select earliest expiring batch (FEFO) when product changes
  useEffect(() => {
    setUnmatchedBarcode(null);
    setValidationError(null);
    setSuccessBanner(null);
    if (selectedProduct && selectedProduct.batches.length > 0) {
      if (mode === 'STOK_ÇIKIŞI') {
        const eligible = [...selectedProduct.batches]
          .filter(
            (b) =>
              b.quantity > 0 &&
              !b.isQuarantine &&
              !b.shelfLocation.includes('KARANTINA') &&
              getDaysUntilExpiry(b.expiryDate) > productExpiryThreshold
          )
          .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
        setSelectedLot(eligible[0]?.lotNumber || '');
      } else {
        if (initialLot && selectedProduct.batches.some((b) => b.lotNumber === initialLot)) {
          setSelectedLot(initialLot);
        } else {
          const sorted = [...selectedProduct.batches].sort(
            (a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime()
          );
          setSelectedLot(sorted[0].lotNumber);
        }
      }
    } else {
      setSelectedLot('');
    }
  }, [selectedProduct?.id, initialLot, mode, productExpiryThreshold]);

  const activeBatch =
    (mode === 'STOK_ÇIKIŞI' ? eligibleFefoBatches : selectedProduct?.batches)?.find(
      (b) => b.lotNumber === selectedLot
    ) || (mode === 'STOK_ÇIKIŞI' ? eligibleFefoBatches[0] : selectedProduct?.batches[0]);

  const activeSourceZone: ShelfLocation['zone'] = selectedProduct
    ? resolveShelfZone(activeBatch?.shelfLocation, shelves, selectedProduct.zone)
    : 'A1';

  const isActiveBatchQuarantined = Boolean(
    activeBatch &&
      (activeBatch.isQuarantine || isQuarantineShelf(activeBatch.shelfLocation))
  );

  const isSourceAbcQuarantine =
    isActiveBatchQuarantined &&
    WAREHOUSE_ZONES.includes(activeSourceZone as 'A1' | 'B2' | 'C1');

  const zoneOrder: Record<ShelfLocation['zone'], number> = {
    A1: 0,
    B2: 1,
    C1: 2,
    KARANTINA: 3,
  };

  const sortShelvesNormalFirst = (list: ShelfLocation[]) =>
    [...list].sort((a, b) => {
      const zDiff = zoneOrder[a.zone] - zoneOrder[b.zone];
      if (zDiff !== 0) return zDiff;
      const qDiff = Number(isQuarantineShelf(a)) - Number(isQuarantineShelf(b));
      if (qDiff !== 0) return qDiff;
      return a.code.localeCompare(b.code);
    });

  // Liste 1: Aynı Ambar İçi Raf Transferi
  const sameWarehouseTransferShelves = (() => {
    if (!selectedProduct || !activeBatch) return [];
    const candidates = activeShelves.filter(
      (s) => s.zone === activeSourceZone && s.code !== activeBatch.shelfLocation
    );
    if (isActiveBatchQuarantined) {
      return sortShelvesNormalFirst(candidates.filter((s) => isQuarantineShelf(s)));
    }
    return sortShelvesNormalFirst(candidates);
  })();

  // Liste 2: Ambarlar Arası Transfer
  // Karantinadaki ürünler yalnızca karantina bölümlerine gidebilir;
  // A1, B2, C1 ambarlarının karantina bölümlerindeki ürünler yalnızca A1, B2, C1 karantina bölümleri arasında taşınabilir.
  const crossWarehouseTransferShelves = (() => {
    if (!selectedProduct || !activeBatch) return [];
    const candidates = activeShelves.filter(
      (s) => s.zone !== activeSourceZone && s.code !== activeBatch.shelfLocation
    );
    if (isActiveBatchQuarantined) {
      return sortShelvesNormalFirst(
        candidates.filter((s) => {
          if (!isQuarantineShelf(s)) return false;
          if (isSourceAbcQuarantine) {
            return WAREHOUSE_ZONES.includes(s.zone as 'A1' | 'B2' | 'C1');
          }
          return true;
        })
      );
    }
    return sortShelvesNormalFirst(candidates);
  })();

  const crossWarehouseFilterZones = Array.from(
    new Set(crossWarehouseTransferShelves.map((s) => s.zone))
  ).sort((a, b) => zoneOrder[a] - zoneOrder[b]);

  const filteredCrossWarehouseShelves =
    targetWarehouseFilter === 'ALL'
      ? crossWarehouseTransferShelves
      : crossWarehouseTransferShelves.filter((s) => s.zone === targetWarehouseFilter);

  const entryFilterZones = Array.from(
    new Set(activeShelves.map((s) => s.zone))
  ).sort((a, b) => zoneOrder[a] - zoneOrder[b]);

  // Genel kullanılabilir raflar (Mal Kabul için tüm ambar ve raflar özgürce seçilebilir; Transfer için Liste 1 + Liste 2)
  const availableShelves = (() => {
    if (!selectedProduct) return activeShelves;
    if (mode === 'TRANSFER') {
      return [...sameWarehouseTransferShelves, ...crossWarehouseTransferShelves];
    }
    const pool =
      entryWarehouseFilter === 'ALL'
        ? activeShelves
        : activeShelves.filter((s) => s.zone === entryWarehouseFilter);
    return sortShelvesNormalFirst(pool);
  })();

  const selectedTargetShelfObj =
    activeShelves.find((s) => s.code === targetShelf) || null;
  const targetZone: ShelfLocation['zone'] = selectedTargetShelfObj
    ? selectedTargetShelfObj.zone
    : resolveShelfZone(targetShelf, shelves, activeSourceZone);
  const isCrossWarehouseTransfer = Boolean(targetShelf) && targetZone !== activeSourceZone;

  // Sabit 20 Koli Raf Kapasitesi & Akıllı Konsolidasyon / Dağıtım Hesaplamaları
  const selectedShelfOccupied = targetShelf ? getShelfOccupancy(targetShelf, products) : 0;
  const selectedShelfRemaining = targetShelf
    ? getShelfRemainingCapacity(targetShelf, products, SHELF_CAPACITY_CARTONS)
    : 0;

  const targetWarehouseDistributionShelves = (() => {
    if (!selectedProduct) return [];
    const targetIsKarantina = isQuarantineShelf(selectedTargetShelfObj || targetShelf);

    if (mode === 'STOK_GİRİŞİ') {
      const zonePool = activeShelves.filter((s) => s.zone === targetZone);
      return sortShelvesNormalFirst(
        zonePool.filter((s) =>
          targetIsKarantina ? isQuarantineShelf(s) : !isQuarantineShelf(s)
        )
      );
    }

    if (mode === 'TRANSFER') {
      const zonePool = activeShelves.filter(
        (s) => s.zone === targetZone && s.code !== activeBatch?.shelfLocation
      );
      if (isActiveBatchQuarantined || targetIsKarantina) {
        return sortShelvesNormalFirst(zonePool.filter((s) => isQuarantineShelf(s)));
      }
      return sortShelvesNormalFirst(zonePool.filter((s) => !isQuarantineShelf(s)));
    }

    return [];
  })();

  // Aynı ürünün halihazırda bulunduğu ve boşluk (<20 koli) olan raflar (Akıllı Konsolidasyon)
  const consolidationCandidates = (() => {
    if (!selectedProduct || (mode !== 'STOK_GİRİŞİ' && mode !== 'TRANSFER')) return [];
    const pool =
      mode === 'STOK_GİRİŞİ'
        ? sortShelvesNormalFirst(activeShelves.filter((s) => !isQuarantineShelf(s)))
        : targetWarehouseDistributionShelves;

    return findSameProductConsolidationShelves({
      product: selectedProduct,
      products,
      candidateShelves: pool,
      excludeShelfCode: targetShelf || undefined,
      capacity: SHELF_CAPACITY_CARTONS,
    });
  })();

  const topConsolidationCandidate = consolidationCandidates[0] || null;
  const isExceedingSelectedShelfCapacity =
    (mode === 'STOK_GİRİŞİ' || mode === 'TRANSFER') &&
    Boolean(targetShelf) &&
    amount > 0 &&
    amount > selectedShelfRemaining;

  // Dağıtım öneri baloncuğunu form parametreleri değiştiğinde temizle
  useEffect(() => {
    setDistributionSuggestion(null);
  }, [selectedProduct?.id, mode, targetShelf, amount, activeBatch?.lotNumber]);

  // Reset warehouse filter pill if selected zone is no longer in Liste 2
  useEffect(() => {
    if (
      targetWarehouseFilter !== 'ALL' &&
      !crossWarehouseTransferShelves.some((s) => s.zone === targetWarehouseFilter)
    ) {
      setTargetWarehouseFilter('ALL');
    }
  }, [activeSourceZone, isActiveBatchQuarantined, shelves, targetWarehouseFilter]);

  // Auto-sync targetShelf when product, mode, activeBatch quarantine state, entry filter or shelves change
  useEffect(() => {
    if (
      availableShelves.length > 0 &&
      !availableShelves.some((s) => s.code === targetShelf)
    ) {
      setTargetShelf(availableShelves[0].code);
    } else if (availableShelves.length === 0 && targetShelf) {
      setTargetShelf('');
    }
  }, [
    selectedProduct?.id,
    selectedProduct?.zone,
    mode,
    shelves,
    activeBatch?.lotNumber,
    activeBatch?.shelfLocation,
    isActiveBatchQuarantined,
    activeSourceZone,
    entryWarehouseFilter,
  ]);

  const expDate = new Date(activeBatch?.expiryDate || '2027-01-01');
  const diffDays = activeBatch
    ? Math.ceil((expDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
    : 9999;

  const totalEligibleFefoStock = eligibleFefoBatches.reduce((sum, b) => sum + b.quantity, 0);

  const fefoAllocations = React.useMemo(() => {
    if (mode !== 'STOK_ÇIKIŞI' || !selectedProduct || amount <= 0 || amount > totalEligibleFefoStock) {
      return [];
    }
    let remaining = amount;
    const plan: Array<{
      lotNumber: string;
      amount: number;
      sourceShelf: string;
      expiryDate: string;
    }> = [];
    for (const batch of eligibleFefoBatches) {
      if (remaining <= 0) break;
      const take = Math.min(batch.quantity, remaining);
      if (take > 0) {
        plan.push({
          lotNumber: batch.lotNumber,
          amount: take,
          sourceShelf: batch.shelfLocation,
          expiryDate: batch.expiryDate,
        });
        remaining -= take;
      }
    }
    return plan;
  }, [mode, selectedProduct, amount, totalEligibleFefoStock, eligibleFefoBatches]);

  const fefoAllocationMap = new Map(fefoAllocations.map((a) => [a.lotNumber, a.amount]));

  // Hiyerarşik Onay & Ürün Çıkış Kilidi Kontrolü
  const pendingExitLock = selectedProduct
    ? operationRequests.find(
        (r) =>
          r.status === 'BEKLEMEDE' &&
          r.type === 'STOK_ÇIKIŞI' &&
          r.productId === selectedProduct.id
      ) || null
    : null;

  const isLockedForCurrentWorker =
    currentRole === 'Depo Çalışanı' &&
    pendingExitLock !== null &&
    pendingExitLock.requestedById !== currentUser?.id;

  const isOwnPendingExit =
    currentRole === 'Depo Çalışanı' &&
    pendingExitLock !== null &&
    pendingExitLock.requestedById === currentUser?.id;

  const isWorkerApprovalMode =
    currentRole === 'Depo Çalışanı' &&
    (mode === 'STOK_GİRİŞİ' || mode === 'STOK_ÇIKIŞI' || mode === 'TRANSFER');

  // RBAC Check for SAYIM_DÜZELTME: If Depo Çalışanı opens it, show clean full-view Unauthorized Screen
  if (mode === 'SAYIM_DÜZELTME' && currentRole === 'Depo Çalışanı') {
    return (
      <div className="max-w-2xl mx-auto my-8 p-8 bg-white border-2 border-rose-200 rounded-2xl shadow-sm text-center space-y-6">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
          <ShieldAlert className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-rose-50 text-rose-700 border border-rose-200 font-mono">
            <Lock className="w-3.5 h-3.5" />
            Yetkisiz İşlem • Sayım &amp; Stok Eşitleme
          </span>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
            Sayım Farkı Düzeltme Yetkiniz Bulunmamaktadır
          </h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
            Fiziksel raf sayımı sonrasında sistem stok bakiyesini doğrudan değiştirme işlemi yalnızca{' '}
            <strong className="text-slate-900">Depo Sorumlusu</strong> veya{' '}
            <strong className="text-slate-900">Admin</strong> yetkisiyle gerçekleştirilebilir.
          </p>
        </div>

        <div className="flex items-center justify-center pt-2">
          <button
            type="button"
            onClick={onBackHome}
            className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 shadow-xs"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ana Ekrana Dön</span>
          </button>
        </div>
      </div>
    );
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setSuccessBanner(null);

    if (!selectedProduct) return;
    if (isSubmitting) return;

    if (isLockedForCurrentWorker && pendingExitLock) {
      setValidationError({
        title: 'Ürün İşleme Kilitli (Bekleyen Çıkış Talebi)',
        message: `Bu ürün için ${pendingExitLock.requestedByName} (${pendingExitLock.requestedByCode}) tarafından gönderilmiş ve Depo Sorumlusu onayını bekleyen bir ürün çıkışı talebi (#${pendingExitLock.id}) bulunmaktadır. Onay süreci tamamlanmadan başka bir depo çalışanı bu ürün üzerinde işlem yapamaz.`,
      });
      return;
    }

    if (isOwnPendingExit && pendingExitLock && mode === 'STOK_ÇIKIŞI') {
      setValidationError({
        title: 'Bekleyen Çıkış Talebiniz Bulunuyor',
        message: `Bu ürün için zaten onay bekleyen bir ürün çıkışı talebiniz (#${pendingExitLock.id}, ${pendingExitLock.amount} Koli) bulunmaktadır. Depo Sorumlusu onay veya ret vermeden yeni bir çıkış talebi gönderemezsiniz.`,
      });
      return;
    }

    if (mode === 'STOK_GİRİŞİ') {
      if (!entryLotNumber.trim()) {
        setValidationError({
          title: 'Parti (Lot) Numarası Zorunludur',
          message: 'Mal kabul stok girişinde parti (lot) numarası girilmesi gerekmektedir.',
        });
        return;
      }
      if (!entryExpiryDate) {
        setValidationError({
          title: 'Son Kullanma Tarihi (SKT) Zorunludur',
          message: 'FEFO kuralı ve gıda güvenliği takibi için son kullanma tarihi seçilmelidir.',
        });
        return;
      }
      if (!targetShelf) {
        setValidationError({
          title: 'Hedef Raf Seçilmedi',
          message: 'Lütfen ürünün yerleştirileceği hedef raf konumunu seçiniz.',
        });
        return;
      }
    } else if (mode === 'STOK_ÇIKIŞI') {
      if (selectedProduct.batches.length === 0) {
        setValidationError({
          title: 'İşlem Yapılacak Parti Bulunamadı',
          message: 'Bu ürünün henüz kayıtlı bir stok partisi bulunmamaktadır. Önce "Stok Girişi (Mal Kabul)" işlemi yapınız.',
        });
        return;
      }

      if (eligibleFefoBatches.length === 0) {
        const expiringBatches = selectedProduct.batches.filter(
          (b) =>
            b.quantity > 0 &&
            !b.isQuarantine &&
            !b.shelfLocation.includes('KARANTINA') &&
            getDaysUntilExpiry(b.expiryDate) <= productExpiryThreshold
        );
        if (expiringBatches.length > 0) {
          const earliest = [...expiringBatches].sort(
            (a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime()
          )[0];
          const earliestDays = getDaysUntilExpiry(earliest.expiryDate);
          setValidationError({
            title: `SKT İmha / Karantina Kısıtı (< ${productExpiryThreshold} Gün)`,
            message: `Bu ürün ${selectedProduct.servingsPerUnit} ${getServingLabel(selectedProduct.form)} içerdiği için SKT'ye ${productExpiryThreshold} gün kala imhaya/karantinaya ayrılır. Mevcut parti (${earliest.lotNumber}, SKT: ${earliest.expiryDate}, kalan ${earliestDays} gün) normal sevkiyata kapalıdır.`,
            canRedirectQuarantine: true,
          });
          return;
        }

        const quarantinedStock = selectedProduct.batches
          .filter((b) => b.quantity > 0 && (b.isQuarantine || b.shelfLocation.includes('KARANTINA')))
          .reduce((sum, b) => sum + b.quantity, 0);

        if (quarantinedStock > 0) {
          setValidationError({
            title: 'Karantina Stoku Sevkiyat Kısıtı',
            message: `Bu ürünün mevcut ${quarantinedStock} ${selectedProduct.unit} stoku Karantina bölgesinde bulunduğu için sevkiyat çıkışı yapılamaz.`,
          });
          return;
        }

        setValidationError({
          title: 'Yetersiz Stok',
          message: 'Bu ürün için sevkiyata uygun kullanılabilir stok bulunmamaktadır.',
        });
        return;
      }

      if (amount > totalEligibleFefoStock) {
        setValidationError({
          title: 'Yetersiz Stok (Negatif Stok Koruması)',
          message: `SKT ve depo kurallarına uygun tüm partilerde toplam ${totalEligibleFefoStock} Koli kullanılabilir stok bulunmaktadır. Talep edilen ${amount} Koli çıkış işlemi gerçekleştirilemez.`,
        });
        return;
      }
    } else {
      if (!activeBatch) {
        setValidationError({
          title: 'İşlem Yapılacak Parti Bulunamadı',
          message: 'Bu ürünün henüz kayıtlı bir stok partisi bulunmamaktadır. Önce "Stok Girişi (Mal Kabul)" işlemi yapınız.',
        });
        return;
      }
    }

    if (mode === 'TRANSFER') {
      if (!targetShelf) {
        setValidationError({
          title: 'Hedef Raf Seçilmedi',
          message: 'Lütfen Ambar İçi Raf Transferi veya Ambarlar Arası Transfer listelerinden bir hedef raf seçiniz.',
        });
        return;
      }

      if (activeBatch && targetShelf === activeBatch.shelfLocation) {
        setValidationError({
          title: 'Aynı Rafa Transfer Yapılamaz',
          message: `Seçili parti zaten ${activeBatch.shelfLocation} konumundadır. Lütfen farklı bir hedef raf seçiniz.`,
        });
        return;
      }

      if (activeBatch && amount > activeBatch.quantity) {
        setValidationError({
          title: 'Yetersiz Parti Stoğu',
          message: `Seçili partide (${activeBatch.lotNumber}) yalnızca ${activeBatch.quantity} Koli stok bulunmaktadır. ${amount} Koli transfer edilemez.`,
        });
        return;
      }

      const targetIsQuarantine = isQuarantineShelf(selectedTargetShelfObj || targetShelf);
      if (isActiveBatchQuarantined && !targetIsQuarantine) {
        setValidationError({
          title: 'Karantina Transfer Kısıtı',
          message:
            'Karantinada bulunan partiler yalnızca Karantina raflarına taşınabilir. Normal depo veya aktif raflara aktarım yapılamaz.',
        });
        return;
      }

      if (
        isSourceAbcQuarantine &&
        (!targetIsQuarantine || !WAREHOUSE_ZONES.includes(targetZone as 'A1' | 'B2' | 'C1'))
      ) {
        setValidationError({
          title: 'A/B/C Ambar Karantina Transfer Kısıtı',
          message:
            'A1, B2 ve C1 ambarlarının karantina bölümlerinde bulunan ürünler yalnızca A1, B2 ve C1 ambarlarının karantina bölümleri arasında transfer edilebilir.',
        });
        return;
      }
    }

    // 20 Koli Sabit Raf Kapasitesi Kontrolü ve Akıllı Dağıtım Önerisi (STOK_GİRİŞİ & TRANSFER)
    if (mode === 'STOK_GİRİŞİ' || mode === 'TRANSFER') {
      const freeOnTarget = getShelfRemainingCapacity(
        targetShelf,
        products,
        SHELF_CAPACITY_CARTONS
      );
      if (amount > freeOnTarget) {
        const plan = planShelfDistribution({
          amount: Number(amount),
          primaryShelfCode: targetShelf,
          candidateShelves: targetWarehouseDistributionShelves,
          products,
          product: selectedProduct,
          capacity: SHELF_CAPACITY_CARTONS,
        });
        setDistributionSuggestion({
          plan,
          targetZone,
          sourceReason: 'OVERFLOW',
        });
        return;
      }
    }

    // DEPO SORUMLUSU: ÇALIŞANA İŞ EMRİ ATAMA AKIŞI
    if (isAssigningToWorker && onAssignWorkOrder) {
      const targetWorker = assignableWorkers.find((w) => w.id === selectedWorkerId);
      if (!targetWorker) {
        setValidationError({
          title: 'Atanacak Depo Çalışanı Seçilmedi',
          message:
            assignableWorkers.length === 0
              ? 'Sistemde aktif Depo Çalışanı bulunamadı. Admin panelinden Depo Çalışanı hesabı tanımlayabilir veya "Doğrudan Kendim Uygula" seçeneğiyle işlemi tamamlayabilirsiniz.'
              : 'Lütfen bu iş emrini yerine getirecek Depo Çalışanını listeden seçiniz.',
        });
        return;
      }

      const mappedWorkOrderType: WorkOrderType =
        mode === 'TRANSFER'
          ? 'TRANSFER'
          : mode === 'STOK_ÇIKIŞI'
          ? 'STOK_ÇIKIŞI'
          : mode === 'STOK_GİRİŞİ'
          ? 'STOK_GİRİŞİ'
          : 'SAYIM_KONTROLÜ';

      const woLotNumber =
        mode === 'STOK_ÇIKIŞI'
          ? fefoAllocations.map((a) => a.lotNumber).join(', ')
          : mode === 'STOK_GİRİŞİ'
          ? entryLotNumber.trim().toUpperCase()
          : activeBatch?.lotNumber || '';

      const woSourceShelf =
        mode === 'STOK_ÇIKIŞI'
          ? fefoAllocations.length > 1
            ? `${fefoAllocations[0].sourceShelf} (+${fefoAllocations.length - 1} Raf)`
            : fefoAllocations[0]?.sourceShelf || 'DEPO'
          : mode === 'STOK_GİRİŞİ'
          ? 'MAL-KABUL-ALANI'
          : activeBatch?.shelfLocation || 'DEPO';

      const woTargetShelf =
        mode === 'STOK_ÇIKIŞI'
          ? 'SEVKİYAT-ÇIKIŞ'
          : mode === 'STOK_GİRİŞİ' || mode === 'TRANSFER'
          ? targetShelf
          : activeBatch?.shelfLocation || targetShelf;

      const woAmount =
        mappedWorkOrderType === 'SAYIM_KONTROLÜ' && activeBatch
          ? Math.max(1, activeBatch.quantity)
          : Number(amount);

      const defaultInstruction =
        mappedWorkOrderType === 'TRANSFER'
          ? `${woSourceShelf} rafından ${woTargetShelf} konumuna ${woAmount} Koli transfer edilecek.`
          : mappedWorkOrderType === 'STOK_ÇIKIŞI'
          ? `FEFO sırasına göre toplam ${woAmount} Koli sevkiyat çıkışına hazırlanacak.`
          : mappedWorkOrderType === 'STOK_GİRİŞİ'
          ? `Mal kabul alanındaki ${woLotNumber} partisi (${woAmount} Koli) ${woTargetShelf} rafına yerleştirilecek.`
          : `${woSourceShelf} rafındaki ${woLotNumber} partisinin fiziksel koli sayımı yapılıp bildirilecek.`;

      setIsSubmitting(true);
      const assignRes = onAssignWorkOrder({
        type: mappedWorkOrderType,
        priority: assignPriority,
        product: selectedProduct,
        lotNumber: woLotNumber,
        amount: woAmount,
        sourceShelf: woSourceShelf,
        targetShelf: woTargetShelf,
        expiryDate:
          mode === 'STOK_ÇIKIŞI'
            ? fefoAllocations[0]?.expiryDate
            : mode === 'STOK_GİRİŞİ'
            ? entryExpiryDate
            : activeBatch?.expiryDate,
        allocations:
          mode === 'STOK_ÇIKIŞI'
            ? fefoAllocations.map((a) => ({
                ...a,
                targetShelf: 'SEVKİYAT-ÇIKIŞ',
              }))
            : undefined,
        assignedWorker: targetWorker,
        instructionNote: note.trim() || defaultInstruction,
        dueAt: assignDueAt ? assignDueAt.replace('T', ' ').substring(0, 16) : undefined,
      });

      if (assignRes.success) {
        setSuccessBanner(
          `${assignRes.workOrderId} nolu iş emri oluşturuldu ve ${targetWorker.name} (${targetWorker.employeeCode}) personeline atandı. Çalışan kendi ekranından görevi görüntüleyip tamamlayabilir.`
        );
        setNote('');
        setAssignDueAt('');
        if (mode === 'STOK_GİRİŞİ') {
          setEntryLotNumber('');
          setEntryExpiryDate('');
        }
      } else if (assignRes.error) {
        setValidationError({
          title: 'İş Emri Atanamadı',
          message: assignRes.error,
        });
      }

      setTimeout(() => {
        setIsSubmitting(false);
      }, 450);
      return;
    }

    if (mode === 'SAYIM_DÜZELTME' && systemRules.requireCountNote && !note.trim()) {
      setValidationError({
        title: 'Sayım Farkı Açıklaması Zorunludur',
        message:
          'Fiziksel sayım düzeltmelerinde denetim izi için fark gerekçesini (örn. hasarlı ambalaj, sayım farkı vb.) açıklama alanına yazmanız gerekmektedir.',
      });
      return;
    }

    setIsSubmitting(true);

    if (mode === 'STOK_ÇIKIŞI') {
      const lotSummary = fefoAllocations
        .map((a) => `${a.lotNumber}: ${a.amount} Koli`)
        .join(', ');

      const res = onExecuteTransaction({
        type: 'STOK_ÇIKIŞI',
        lotNumber: fefoAllocations.map((a) => a.lotNumber).join(', '),
        amount: Number(amount),
        sourceShelf: fefoAllocations[0]?.sourceShelf || 'DEPO',
        targetShelf: 'SEVKİYAT_ÇIKIŞ',
        note:
          note.trim() ||
          (isOnline ? `${meta.title} işlemi tamamlandı.` : 'Çevrimdışı saha kuyruğu kaydı'),
        expiryDate: fefoAllocations[0]?.expiryDate,
        allocations: fefoAllocations,
      });

      if (res.success) {
        if (res.isPendingApproval) {
          setSuccessBanner(
            `${selectedProduct.name} için toplam ${amount} Koli ürün çıkışı onay isteği (${res.requestId}) Depo Sorumlusuna gönderildi. Onay alınana kadar bu ürün diğer depo çalışanlarının işlemlerine kilitlenmiştir.`
          );
        } else {
          setSuccessBanner(
            `${selectedProduct.name} için toplam ${amount} Koli FEFO çıkışı tamamlandı (${lotSummary}).`
          );
        }
        setNote('');
      } else if (res.error) {
        setValidationError({
          title: 'İşlem Gerçekleştirilemedi',
          message: res.error,
        });
      }

      setTimeout(() => {
        setIsSubmitting(false);
      }, 600);
      return;
    }

    const executedLotNumber = mode === 'STOK_GİRİŞİ' ? entryLotNumber.trim().toUpperCase() : (activeBatch?.lotNumber || '');

    const transferScopeTag =
      mode === 'TRANSFER'
        ? isCrossWarehouseTransfer
          ? isActiveBatchQuarantined
            ? `[Karantina Ambar Transferi • ${activeSourceZone} → ${targetZone}]`
            : `[Ambarlar Arası Transfer • ${activeSourceZone} → ${targetZone}]`
          : isActiveBatchQuarantined
          ? `[Karantina Raf Transferi • ${activeSourceZone}]`
          : `[Ambar İçi Raf Transferi • ${activeSourceZone}]`
        : '';

    const resolvedNote =
      mode === 'TRANSFER'
        ? note.trim()
          ? `${transferScopeTag} ${note.trim()}`
          : `${transferScopeTag} ${isOnline ? 'Transfer işlemi tamamlandı.' : 'Çevrimdışı saha kuyruğu kaydı'}`
        : note.trim() ||
          (isOnline ? `${meta.title} işlemi tamamlandı.` : 'Çevrimdışı saha kuyruğu kaydı');

    const res = onExecuteTransaction({
      type: mode === 'SORGULAMA' ? 'STOK_ÇIKIŞI' : mode,
      lotNumber: executedLotNumber,
      amount: Number(amount),
      sourceShelf: mode === 'STOK_GİRİŞİ' ? 'MAL_KABUL' : (activeBatch?.shelfLocation || 'DEPO'),
      targetShelf:
        mode === 'STOK_GİRİŞİ' || mode === 'TRANSFER'
          ? targetShelf
          : (activeBatch?.shelfLocation || targetShelf),
      note: resolvedNote,
      expiryDate: mode === 'STOK_GİRİŞİ' ? entryExpiryDate : activeBatch?.expiryDate,
    });

    if (res.success) {
      if (res.isPendingApproval) {
        setSuccessBanner(
          `${selectedProduct.name} (${executedLotNumber}) için ${amount} Koli ${meta.title} onay isteği (${res.requestId}) Depo Sorumlusuna gönderildi. Onay verildiğinde işlem gerçekleşecektir.`
        );
      } else {
        setSuccessBanner(
          `${selectedProduct.name} (${executedLotNumber}) için ${amount} Koli işlem başarıyla kaydedildi.`
        );
      }
      setNote('');
      if (mode === 'STOK_GİRİŞİ') {
        setEntryLotNumber('');
        setEntryExpiryDate('');
      }
    } else if (res.error) {
      setValidationError({
        title: 'İşlem Gerçekleştirilemedi',
        message: res.error,
      });
    }

    setTimeout(() => {
      setIsSubmitting(false);
    }, 600);
  };

  const handleConfirmDistributionSuggestion = () => {
    if (!selectedProduct || !distributionSuggestion || isSubmitting) return;
    const { plan, targetZone: planTargetZone, sourceReason } = distributionSuggestion;
    if (!plan.canFitAll || plan.steps.length === 0) return;

    const baseLot =
      mode === 'STOK_GİRİŞİ'
        ? entryLotNumber.trim().toUpperCase()
        : activeBatch?.lotNumber || '';

    if (mode === 'STOK_GİRİŞİ' && (!baseLot || !entryExpiryDate)) {
      setValidationError({
        title: 'Parti ve SKT Bilgisi Gerekli',
        message: 'Çoklu raf dağıtımını onaylamadan önce parti (lot) numarası ve SKT alanlarını doldurunuz.',
      });
      setDistributionSuggestion(null);
      return;
    }

    const sourceShelfCode =
      mode === 'STOK_GİRİŞİ' ? 'MAL_KABUL' : activeBatch?.shelfLocation || 'DEPO';

    const splitAllocations = buildSplitLotAllocations({
      baseLotNumber: baseLot,
      steps: plan.steps,
      existingBatches: selectedProduct.batches,
      sourceShelf: sourceShelfCode,
      expiryDate: mode === 'STOK_GİRİŞİ' ? entryExpiryDate : activeBatch?.expiryDate,
    });

    const distributionSummary = plan.steps
      .map((st) => `${st.shelfCode} (+${st.amount} Koli)`)
      .join(' → ');

    const tag =
      sourceReason === 'CONSOLIDATION_SPLIT'
        ? `[Akıllı Konsolidasyon & Dağıtım • ${planTargetZone}]`
        : `[Çoklu Raf Dağıtımı (20 Koli Kapasite) • ${planTargetZone}]`;

    const resolvedNote = note.trim()
      ? `${tag} ${note.trim()} (${distributionSummary})`
      : `${tag} ${distributionSummary}`;

    setIsSubmitting(true);
    setValidationError(null);

    if (isAssigningToWorker && onAssignWorkOrder) {
      const targetWorker = assignableWorkers.find((w) => w.id === selectedWorkerId);
      if (!targetWorker) {
        setIsSubmitting(false);
        setValidationError({
          title: 'Atanacak Depo Çalışanı Seçilmedi',
          message: 'Çoklu raf dağıtım iş emrini atamak için lütfen bir Depo Çalışanı seçiniz.',
        });
        return;
      }

      const assignRes = onAssignWorkOrder({
        type: mode === 'STOK_GİRİŞİ' ? 'STOK_GİRİŞİ' : 'TRANSFER',
        priority: assignPriority,
        product: selectedProduct,
        lotNumber: baseLot,
        amount: plan.allocatedTotal,
        sourceShelf: sourceShelfCode,
        targetShelf: plan.steps[0]?.shelfCode || targetShelf,
        expiryDate: mode === 'STOK_GİRİŞİ' ? entryExpiryDate : activeBatch?.expiryDate,
        allocations: splitAllocations,
        assignedWorker: targetWorker,
        instructionNote: resolvedNote,
        dueAt: assignDueAt ? assignDueAt.replace('T', ' ').substring(0, 16) : undefined,
      });

      if (assignRes.success) {
        setDistributionSuggestion(null);
        setSuccessBanner(
          `${assignRes.workOrderId} nolu çoklu raf dağıtım iş emri ${targetWorker.name} (${targetWorker.employeeCode}) personeline atandı: ${distributionSummary}`
        );
        setNote('');
        setAssignDueAt('');
        if (mode === 'STOK_GİRİŞİ') {
          setEntryLotNumber('');
          setEntryExpiryDate('');
        }
      } else if (assignRes.error) {
        setValidationError({
          title: 'Çoklu Raf İş Emri Atanamadı',
          message: assignRes.error,
        });
      }

      setTimeout(() => {
        setIsSubmitting(false);
      }, 450);
      return;
    }

    const res = onExecuteTransaction({
      type: mode === 'STOK_GİRİŞİ' ? 'STOK_GİRİŞİ' : 'TRANSFER',
      lotNumber: baseLot,
      amount: plan.allocatedTotal,
      sourceShelf: sourceShelfCode,
      targetShelf: plan.steps.map((st) => st.shelfCode).join(', '),
      note: resolvedNote,
      expiryDate: mode === 'STOK_GİRİŞİ' ? entryExpiryDate : activeBatch?.expiryDate,
      allocations: splitAllocations,
    });

    if (res.success) {
      setDistributionSuggestion(null);
      if (res.isPendingApproval) {
        setSuccessBanner(
          `${selectedProduct.name} için ${plan.allocatedTotal} Koli çoklu raf dağıtım talebi (${res.requestId}) Depo Sorumlusuna gönderildi: ${distributionSummary}`
        );
      } else {
        setSuccessBanner(
          `${selectedProduct.name} için ${plan.allocatedTotal} Koli başarıyla raflara dağıtıldı: ${distributionSummary}`
        );
      }
      setNote('');
      if (mode === 'STOK_GİRİŞİ') {
        setEntryLotNumber('');
        setEntryExpiryDate('');
      }
    } else if (res.error) {
      setValidationError({
        title: 'Çoklu Raf Dağıtımı Gerçekleştirilemedi',
        message: res.error,
      });
    }

    setTimeout(() => {
      setIsSubmitting(false);
    }, 600);
  };

  const totalStock = selectedProduct
    ? selectedProduct.batches.reduce((sum, b) => sum + b.quantity, 0)
    : 0;
  const totalCartons = selectedProduct ? getTotalStockInCartons(selectedProduct) : 0;
  const isCritical = selectedProduct ? isProductCriticalStock(selectedProduct) : false;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Bar: Back Button & Mode Info */}
      <div className="w-full bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-1.5 px-3 py-2 sm:px-3.5 sm:py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 active:scale-95"
          >
            <ArrowLeft className="w-4 h-4 text-teal-700" />
            <span>Ana Ekran</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">{meta.title}</h2>
            <p className="text-xs text-slate-500 mt-0.5 line-clamp-1 sm:line-clamp-none">{meta.subtitle}</p>
          </div>
        </div>

        <span
          className={`self-start sm:self-auto px-2.5 py-1 sm:px-3 sm:py-1 rounded-lg text-xs font-semibold border shrink-0 ${meta.badgeClass}`}
        >
          Rol: {currentRole}
        </span>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
        {/* Left 5 Cols: Barcode Camera & Search */}
        <div className="lg:col-span-5">
          <BarcodeScannerCard
            products={products}
            selectedProduct={selectedProduct}
            onSelectProduct={(p) => {
              setUnmatchedBarcode(null);
              setValidationError(null);
              setSuccessBanner(null);
              onSelectProduct(p);
            }}
            onUnmatchedBarcode={(code) => setUnmatchedBarcode(code)}
          />
        </div>

        {/* Right 7 Cols: Matched Product Card & Focused Operational Form */}
        <div className="lg:col-span-7 flex flex-col gap-4 sm:gap-5">
          {unmatchedBarcode ? (
            <div className="w-full bg-white border-2 border-amber-200 rounded-2xl p-5 sm:p-8 flex flex-col items-center text-center shadow-2xs">
              <div className="w-12 sm:w-14 h-12 sm:h-14 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mb-3 text-amber-600">
                <AlertTriangle className="w-6 sm:w-7 h-6 sm:h-7" />
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 mb-2">
                Katalog Eşleşmesi Bulunamadı
              </span>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 mb-1">
                Okutulan Barkod Sistemde Kayıtlı Değil
              </h3>
              <p className="text-xs text-slate-500 font-mono mb-3">
                Aranan Kod: <strong className="text-amber-700">{unmatchedBarcode}</strong>
              </p>
              <p className="text-xs text-slate-600 max-w-md mb-5 leading-relaxed">
                Bu barkoda ait ürün kartı bulunamadı. Yeni bir ürünse Sistem Yöneticisi (Admin) panelinden yeni ürün kartı açılmalıdır.
              </p>
              <button
                type="button"
                onClick={() => setUnmatchedBarcode(null)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
              >
                Tekrar Sorgula
              </button>
            </div>
          ) : !selectedProduct ? (
            <div className="w-full bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 flex flex-col items-center justify-center text-center min-h-[260px] sm:min-h-[340px] shadow-2xs">
              <div className="w-14 h-14 rounded-2xl bg-teal-50 border border-teal-200 flex items-center justify-center mb-3 text-teal-700 shadow-2xs">
                <Package className="w-7 h-7" />
              </div>
              <h3 className="text-base font-bold text-slate-800 mb-1">
                İşlem Yapılacak Ürünü Seçin
              </h3>
              <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
                Kamera ile barkod taratın, barkod/SKU arayın veya sol paneldeki <strong className="text-teal-700">Hızlı Seçim</strong> listesinden bir ürüne tıklayın.
              </p>
            </div>
          ) : (
            <>
              {/* Matched Product & Batches Card */}
              <div className="w-full bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4 sm:space-y-5">
                {/* Top Match Status & Stock Badge */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 sm:pb-4 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-teal-50 text-teal-700 border border-teal-200">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-bold text-teal-800 uppercase tracking-wider">
                      Aktif Ürün Kartı
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectProduct(null)}
                      className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold text-slate-500 hover:text-rose-700 bg-slate-100 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 transition-colors cursor-pointer"
                      title="Ürün seçimini sıfırla ve farklı ürün okut"
                    >
                      <X className="w-3 h-3" />
                      <span>Seçimi Temizle</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {pendingExitLock && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-bold bg-rose-50 text-rose-800 border border-rose-300">
                        <Lock className="w-3 h-3" />
                        Çıkış Onayı Bekliyor
                      </span>
                    )}
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-bold border ${
                        isCritical
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {isCritical
                        ? `Kritik (${totalStock} Koli / Eşik: ${selectedProduct.minCriticalStock} Koli)`
                        : `Stok: ${totalStock} Koli`}
                    </span>
                  </div>
                </div>

                {/* Product Photo & Details Banner */}
                <div className="flex flex-col sm:flex-row gap-4 items-start pt-1">
                  {/* Photo Container */}
                  <div className="relative group shrink-0 self-center sm:self-start">
                    {selectedProduct.imageUrl ? (
                      <div
                        onClick={() => setIsImageModalOpen(true)}
                        className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden border-2 border-teal-200 bg-white shadow-2xs cursor-pointer transition-transform hover:scale-102 flex items-center justify-center p-1"
                        title="Fotoğrafı büyütmek için tıklayın"
                      >
                        <img
                          src={selectedProduct.imageUrl}
                          alt={selectedProduct.name}
                          className="w-full h-full object-contain rounded-xl"
                        />
                        <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-xl text-white">
                          <Maximize2 className="w-5 h-5 drop-shadow" />
                        </div>
                      </div>
                    ) : (
                      <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 p-2 text-center">
                        <Package className="w-6 h-6 mb-1 text-slate-300" />
                        <span className="text-[10px] text-slate-400 font-medium">Fotoğraf Yok</span>
                      </div>
                    )}
                  </div>

                  {/* Product Name & Key Details */}
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs">
                      <span className="font-mono font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                        {selectedProduct.sku}
                      </span>
                      <span className="text-slate-500 font-medium">{selectedProduct.category}</span>
                      <span className="text-slate-300">•</span>
                      <span className="font-mono text-slate-600 text-[11px] sm:text-xs">
                        EAN: {selectedProduct.barcode}
                      </span>
                      {selectedProduct.imageUrl && (
                        <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.2 rounded inline-flex items-center gap-1">
                          <ImageIcon className="w-3 h-3" />
                          Fotoğraflı Ürün
                        </span>
                      )}
                    </div>

                    <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">
                      {selectedProduct.name}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-500">
                      {selectedProduct.subtitle} — <span className="text-slate-600 font-medium">{selectedProduct.storageCondition}</span>
                    </p>
                  </div>
                </div>

                {/* Batches / Lot Breakdown */}
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">
                      Parti (Lot &amp; SKT) Dağılımı:
                    </span>
                    <span className="text-[11px] text-slate-500 hidden sm:inline">
                      {mode === 'STOK_ÇIKIŞI'
                        ? 'FEFO kuralına göre otomatik tahsis edilir'
                        : 'İşlem yapmak istediğiniz partiye tıklayın'}
                    </span>
                  </div>

                  {displayedBatches.length === 0 ? (
                    <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50/70 text-rose-800 text-xs flex items-center gap-2.5">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                      <div>
                        <p className="font-semibold text-rose-900">Çıkışa Uygun Stok Partisi Bulunamadı</p>
                        <p className="text-[11px] text-rose-700">Mevcut partiler SKT kısıtı (&lt; {productExpiryThreshold} gün) veya karantina nedeniyle sevkiyata kapalıdır.</p>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                      {displayedBatches.map((b) => {
                        const isExitMode = mode === 'STOK_ÇIKIŞI';
                        const allocatedAmount = isExitMode ? fefoAllocationMap.get(b.lotNumber) || 0 : 0;
                        const isSelected = isExitMode ? allocatedAmount > 0 : b.lotNumber === selectedLot;
                        const isFefo = fefoBatch?.lotNumber === b.lotNumber;
                        const batchDays = getDaysUntilExpiry(b.expiryDate);
                        const isExpiring = batchDays <= productExpiryThreshold;
                        const isQuarantined =
                          b.isQuarantine || b.shelfLocation.toUpperCase().includes('KARANTINA');

                        return (
                          <div
                            key={b.batchId}
                            onClick={() => {
                              if (isExitMode) return;
                              setSelectedLot(b.lotNumber);
                              setValidationError(null);
                            }}
                            className={`p-3 sm:p-3.5 rounded-xl border-2 transition-all flex items-center justify-between gap-2 ${
                              isExitMode ? 'cursor-default' : 'cursor-pointer active:scale-[0.99]'
                            } ${
                              isSelected
                                ? isExitMode
                                  ? 'bg-emerald-50/60 border-emerald-600 shadow-xs'
                                  : 'bg-teal-50/50 border-teal-700 shadow-xs'
                                : isExitMode
                                ? 'bg-slate-50/80 border-slate-200'
                                : 'bg-slate-50/80 border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs sm:text-sm font-bold text-slate-900">
                                  {b.lotNumber}
                                </span>
                                {isFefo && !isExpiring && !isQuarantined && (
                                  <span className="text-[10px] sm:text-[11px] font-bold bg-teal-700 text-white px-1.5 py-0.5 rounded">
                                    FEFO
                                  </span>
                                )}
                                {isExitMode && allocatedAmount > 0 && (
                                  <span className="text-[10px] sm:text-[11px] font-bold bg-emerald-700 text-white px-1.5 py-0.5 rounded font-mono">
                                    -{allocatedAmount} {selectedProduct.unit}
                                  </span>
                                )}
                                {isExpiring && (
                                  <span className="text-[10px] sm:text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300 px-1.5 py-0.5 rounded">
                                    SKT {batchDays}g
                                  </span>
                                )}
                                {isQuarantined && (
                                  <span className="text-[10px] sm:text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded">
                                    Karantina
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] sm:text-xs text-slate-600 flex items-center gap-1.5 font-mono">
                                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>SKT: {b.expiryDate}</span>
                              </div>
                              <div className="text-[11px] sm:text-xs text-slate-600 flex items-center gap-1.5 font-mono">
                                <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                                <span className="truncate">{b.shelfLocation}</span>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <span className="text-base sm:text-lg font-bold font-mono text-teal-800 block">
                                {b.quantity}
                              </span>
                              <span className="text-[11px] text-slate-500">{selectedProduct.unit}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Quick Transition Buttons in SORGULAMA Mode */}
                {mode === 'SORGULAMA' && (
                  <div className="pt-3.5 border-t border-slate-100 space-y-2.5">
                    {isLockedForCurrentWorker && pendingExitLock ? (
                      <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-2.5">
                        <Lock className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div className="text-xs leading-relaxed">
                          <strong className="block text-rose-900 mb-0.5">
                            Ürün İşleme Kilitli ({pendingExitLock.id})
                          </strong>
                          {pendingExitLock.requestedByName} ({pendingExitLock.requestedByCode}) bu ürün için{' '}
                          <strong>{pendingExitLock.amount} Koli</strong> çıkış onayı istedi. Depo Sorumlusu onay veya ret vermeden başka bir depo çalışanı bu ürün üzerinde işlem yapamaz.
                        </div>
                      </div>
                    ) : (
                      <>
                        <span className="text-xs font-semibold text-slate-500 block">
                          Bu ürünle hızlı işlem başlat:
                        </span>
                        <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar sm:flex-wrap">
                          <button
                            type="button"
                            onClick={() => onSwitchMode('STOK_GİRİŞİ')}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold cursor-pointer shrink-0"
                          >
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                            <span>Stok Girişi</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSwitchMode('STOK_ÇIKIŞI')}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold cursor-pointer shrink-0"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                            <span>FEFO Çıkış</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSwitchMode('TRANSFER')}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-semibold cursor-pointer shrink-0"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            <span>Raf / Ambar Transferi</span>
                          </button>
                          {(currentRole === 'Depo Sorumlusu' || currentRole === 'Admin') && (
                            <button
                              type="button"
                              onClick={() => onSwitchMode('SAYIM_DÜZELTME')}
                              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold cursor-pointer shrink-0"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              <span>Sayım Düzeltme</span>
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Operational Form (When mode is NOT SORGULAMA) */}
              {mode !== 'SORGULAMA' && (
                <div className="w-full bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-2xs">
                  {isLockedForCurrentWorker && pendingExitLock ? (
                    <div className="py-6 px-4 text-center space-y-4">
                      <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
                        <Lock className="w-7 h-7" />
                      </div>
                      <div className="space-y-1.5 max-w-lg mx-auto">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          Aktif Çıkış Kilidi • {pendingExitLock.id}
                        </span>
                        <h3 className="text-base sm:text-lg font-bold text-slate-900">
                          Bu Ürün Şu Anda İşleme Kilitlidir
                        </h3>
                        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                          <strong className="text-slate-900">
                            {pendingExitLock.requestedByName} ({pendingExitLock.requestedByCode})
                          </strong>{' '}
                          tarafından bu ürün için{' '}
                          <strong className="text-rose-700 font-mono">
                            {pendingExitLock.amount} Koli
                          </strong>{' '}
                          ürün çıkışı talebi gönderilmiştir. Depo Sorumlusu bu talebi onaylayana veya reddedene kadar başka bir depo çalışanı bu ürün üzerinde giriş, çıkış veya transfer işlemi yapamaz.
                        </p>
                      </div>
                    </div>
                  ) : (
                  <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <h3 className="text-base font-bold text-slate-900">
                        {meta.title}{' '}
                        {isWorkerApprovalMode
                          ? 'Onay Talebi Formu'
                          : isAssigningToWorker
                          ? '— Çalışana İş Emri Atama'
                          : 'Kayıt Formu'}
                      </h3>
                      <span className="text-xs font-mono font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded border border-teal-200">
                        {mode === 'STOK_ÇIKIŞI'
                          ? 'Otomatik FEFO Tahsisi'
                          : `Parti: ${mode === 'STOK_GİRİŞİ' ? entryLotNumber : activeBatch?.lotNumber}`}
                      </span>
                    </div>

                    {/* DEPO SORUMLUSU: İŞLEM YÜRÜTME YÖNTEMİ & ÇALIŞAN ATAMA KARTI */}
                    {canAssignFromOperation && (
                      <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <UserCheck className="w-4 h-4 text-teal-700" />
                            <span>İşlem Yürütme Yöntemi</span>
                          </span>
                          {onOpenWorkOrders && (
                            <button
                              type="button"
                              onClick={onOpenWorkOrders}
                              className="self-start sm:self-auto inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:text-teal-900 hover:underline cursor-pointer"
                            >
                              <ClipboardList className="w-3.5 h-3.5" />
                              <span>Tüm İş Emirlerini Gör ({workOrders.filter((w) => w.status === 'ATANDI' || w.status === 'İŞLEMDE').length} Aktif)</span>
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setExecutionMethod('ASSIGN_WORKER');
                              setValidationError(null);
                            }}
                            className={`min-h-11 px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                              executionMethod === 'ASSIGN_WORKER'
                                ? 'bg-teal-700 text-white border-teal-700 shadow-2xs'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <UserCheck className="w-4 h-4 shrink-0" />
                            <span>
                              {mode === 'SAYIM_DÜZELTME'
                                ? 'Çalışana Sayım Emri Ata'
                                : 'Depo Çalışanına İş Emri Ata'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setExecutionMethod('DIRECT');
                              setValidationError(null);
                            }}
                            className={`min-h-11 px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                              executionMethod === 'DIRECT'
                                ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>Doğrudan Kendim Uygula</span>
                          </button>
                        </div>

                        {isAssigningToWorker && (
                          <div className="pt-2 border-t border-slate-200/80 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <label className="text-xs font-bold text-slate-800">
                                Görevlendirilecek Depo Çalışanını Seçin *
                              </label>
                              <span className="text-[11px] font-mono text-slate-500">
                                Aktif Ambar: <strong className="text-slate-800">{activeSourceZone}</strong>
                              </span>
                            </div>

                            {assignableWorkers.length === 0 ? (
                              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                                Sistemde aktif <strong>Depo Çalışanı</strong> hesabı bulunamadı. Lütfen veritabanında{' '}
                                <code className="font-mono">supabase_work_orders_migration.sql</code> betiğini çalıştırın veya Admin panelinden Depo Çalışanı ekleyin.
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {assignableWorkers.map((worker) => {
                                  const isPicked = worker.id === selectedWorkerId;
                                  const activeTasks = activeWorkerLoadMap[worker.id] || 0;
                                  const zoneMatches =
                                    worker.assignedZone.toUpperCase().includes(activeSourceZone) ||
                                    worker.assignedZone.toLowerCase().includes('tüm');

                                  return (
                                    <button
                                      key={worker.id}
                                      type="button"
                                      onClick={() => {
                                        setSelectedWorkerId(worker.id);
                                        setValidationError(null);
                                      }}
                                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                                        isPicked
                                          ? 'bg-teal-50 border-teal-600 ring-1 ring-teal-600'
                                          : 'bg-white hover:bg-slate-50 border-slate-200'
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <User
                                            className={`w-3.5 h-3.5 shrink-0 ${
                                              isPicked ? 'text-teal-700' : 'text-slate-400'
                                            }`}
                                          />
                                          <span className="text-xs font-bold text-slate-900 truncate">
                                            {worker.name}
                                          </span>
                                        </div>
                                        <div className="mt-0.5 text-[11px] font-mono text-slate-500 truncate">
                                          {worker.employeeCode} • {worker.assignedZone}
                                        </div>
                                      </div>

                                      <div className="flex flex-col items-end gap-0.5 shrink-0">
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border tabular-nums ${
                                            activeTasks > 0
                                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                          }`}
                                        >
                                          {activeTasks} Görev
                                        </span>
                                        {zoneMatches && (
                                          <span className="text-[10px] font-semibold text-teal-700">
                                            Bölge Uygun
                                          </span>
                                        )}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                  İş Emri Önceliği
                                </label>
                                <div className="grid grid-cols-3 gap-1.5">
                                  {(['NORMAL', 'YÜKSEK', 'ACİL'] as WorkOrderPriority[]).map(
                                    (prio) => {
                                      const active = assignPriority === prio;
                                      return (
                                        <button
                                          key={prio}
                                          type="button"
                                          onClick={() => setAssignPriority(prio)}
                                          className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                                            active
                                              ? prio === 'ACİL'
                                                ? 'bg-rose-600 text-white border-rose-600'
                                                : prio === 'YÜKSEK'
                                                ? 'bg-amber-600 text-white border-amber-600'
                                                : 'bg-slate-900 text-white border-slate-900'
                                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                          }`}
                                        >
                                          {prio}
                                        </button>
                                      );
                                    }
                                  )}
                                </div>
                              </div>

                              <div>
                                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                  Hedef Tamamlama Zamanı (Opsiyonel)
                                </label>
                                <input
                                  type="datetime-local"
                                  value={assignDueAt}
                                  onChange={(e) => setAssignDueAt(e.target.value)}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:border-teal-600"
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Own Pending Exit Info */}
                    {isOwnPendingExit && pendingExitLock && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
                        <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div>
                          <strong className="block text-amber-900">
                            Onay Bekleyen Çıkış Talebiniz Var ({pendingExitLock.id})
                          </strong>
                          Bu ürün için gönderdiğiniz <strong>{pendingExitLock.amount} Koli</strong> çıkış talebi Depo Sorumlusu onayını bekliyor. Onay alınana kadar diğer depo çalışanları bu ürün üzerinde işlem yapamaz.
                        </div>
                      </div>
                    )}

                    {/* Supervisor Info when product has a pending exit request */}
                    {(currentRole === 'Depo Sorumlusu' || currentRole === 'Admin') && pendingExitLock && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-start gap-2">
                          <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                          <span>
                            <strong>{pendingExitLock.requestedByName}</strong> bu ürün için{' '}
                            <strong>{pendingExitLock.amount} Koli</strong> çıkış onayı bekliyor ({pendingExitLock.id}). Yetkiniz gereği doğrudan işlem yapabilir veya onay ekranından talebi sonuçlandırabilirsiniz.
                          </span>
                        </div>
                        {onOpenApprovals && (
                          <button
                            type="button"
                            onClick={onOpenApprovals}
                            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 cursor-pointer"
                          >
                            Onay Taleplerine Git
                          </button>
                        )}
                      </div>
                    )}

                    {/* Worker Hierarchical Approval Notice */}
                    {isWorkerApprovalMode && (
                      <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-900 flex items-start gap-2">
                        <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                        <span>
                          <strong>Hiyerarşik Onay Akışı:</strong> Depo Çalışanı rolünde gönderdiğiniz bu işlem doğrudan stok bakiyesini değiştirmez; <strong>Depo Sorumlusu</strong> onayına iletilir.
                          {mode === 'STOK_ÇIKIŞI' &&
                            ' Çıkış talebi gönderildiğinde onay alınana kadar bu ürün diğer çalışanların işlemlerine kilitlenir.'}
                        </span>
                      </div>
                    )}

                    {/* Natural Operational Validation / Error Banner */}
                    {validationError && (
                      <div className="p-3.5 sm:p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 space-y-2.5">
                        <div className="flex items-start gap-2.5">
                          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <h4 className="text-xs sm:text-sm font-bold text-rose-900">
                              {validationError.title}
                            </h4>
                            <p className="text-xs text-rose-800 leading-relaxed">
                              {validationError.message}
                            </p>
                          </div>
                        </div>

                        {validationError.canRedirectQuarantine && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setValidationError(null);
                                const zoneQuarantine = activeShelves.find(
                                  (s) => s.zone === activeSourceZone && isQuarantineShelf(s)
                                );
                                const fallbackQuarantine = activeShelves.find((s) =>
                                  isQuarantineShelf(s)
                                );
                                setTargetShelf(
                                  zoneQuarantine?.code || fallbackQuarantine?.code || 'KARANTINA-01'
                                );
                                setNote('SKT süresi yaklaştığı için Karantina alanına alındı.');
                                onSwitchMode('TRANSFER');
                              }}
                              className="w-full sm:w-auto px-3.5 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer text-center"
                            >
                              Karantina Transfer Ekranına Geç
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Success Banner */}
                    {successBanner && (
                      <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm font-medium text-emerald-800 flex items-center gap-2.5">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span>{successBanner}</span>
                      </div>
                    )}

                    {/* Automatic FEFO Multi-Batch Allocation Summary */}
                    {mode === 'STOK_ÇIKIŞI' && fefoAllocations.length > 0 && (
                      <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-900 space-y-1">
                        <div className="font-bold text-emerald-800">
                          Otomatik FEFO Düşüm Planı:
                        </div>
                        <div className="font-mono text-[11px] sm:text-xs flex flex-wrap items-center gap-1.5">
                          {fefoAllocations.map((alloc, idx) => (
                            <React.Fragment key={alloc.lotNumber}>
                              {idx > 0 && <span className="text-emerald-500">→</span>}
                              <span className="bg-white border border-emerald-200 px-2 py-0.5 rounded font-semibold">
                                {alloc.lotNumber}: -{alloc.amount} {selectedProduct.unit}
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    )}

                    {mode === 'STOK_GİRİŞİ' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            Gelen Parti (Lot) Numarası *
                          </label>
                          <input
                            type="text"
                            required
                            value={entryLotNumber}
                            onChange={(e) => setEntryLotNumber(e.target.value)}
                            placeholder="Örn: LOT-26-001"
                            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-base sm:text-sm text-slate-900 font-mono focus:outline-none focus:border-teal-600 focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            Son Kullanma Tarihi (SKT) *
                          </label>
                          <input
                            type="date"
                            required
                            value={entryExpiryDate}
                            onChange={(e) => setEntryExpiryDate(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-base sm:text-sm text-slate-900 font-mono focus:outline-none focus:border-teal-600 focus:bg-white"
                          />
                        </div>
                      </div>
                    )}

                    <div className={mode === 'TRANSFER' ? 'space-y-4' : 'grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4'}>
                      {!(isAssigningToWorker && mode === 'SAYIM_DÜZELTME') ? (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {mode === 'SAYIM_DÜZELTME'
                            ? 'Fiziksel Sayılan Net Miktar (Koli) *'
                            : isAssigningToWorker
                            ? 'İş Emri Miktarı (Koli) *'
                            : 'İşlem Miktarı (Koli) *'}
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setAmount(Math.max(mode === 'SAYIM_DÜZELTME' ? 0 : 1, amount - 1))}
                            className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 font-bold flex items-center justify-center shrink-0 active:scale-95"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={mode === 'SAYIM_DÜZELTME' ? '0' : '1'}
                            required
                            value={amount}
                            onChange={(e) => {
                              setAmount(Number(e.target.value));
                              setValidationError(null);
                            }}
                            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-base sm:text-sm text-slate-900 font-mono font-bold text-center focus:outline-none focus:border-teal-600 focus:bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => setAmount(amount + 1)}
                            className="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 font-bold flex items-center justify-center shrink-0 active:scale-95"
                          >
                            +
                          </button>
                        </div>

                        {/* Quick Presets */}
                        <div className="flex gap-1.5 mt-2">
                          {[5, 10, 25, 50].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setAmount(preset)}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-mono font-semibold"
                            >
                              +{preset}
                            </button>
                          ))}
                          {mode === 'STOK_ÇIKIŞI' ? (
                            totalEligibleFefoStock > 0 && (
                              <button
                                type="button"
                                onClick={() => setAmount(totalEligibleFefoStock)}
                                className="px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-semibold border border-teal-200"
                              >
                                Tümü ({totalEligibleFefoStock})
                              </button>
                            )
                          ) : (
                            activeBatch &&
                            mode !== 'STOK_GİRİŞİ' && (
                              <button
                                type="button"
                                onClick={() => setAmount(activeBatch.quantity)}
                                className="px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 text-[11px] font-semibold border border-teal-200"
                              >
                                Tümü ({activeBatch.quantity})
                              </button>
                            )
                          )}
                        </div>

                        {mode === 'STOK_ÇIKIŞI' ? (
                          <span className="text-[11px] sm:text-xs text-slate-500 mt-1.5 block">
                            Sevkiyata uygun toplam FEFO stok:{' '}
                            <strong className="text-slate-800 font-mono">
                              {totalEligibleFefoStock} {selectedProduct.unit}
                            </strong>{' '}
                            ({eligibleFefoBatches.length} uygun parti)
                          </span>
                        ) : (
                          activeBatch &&
                          mode !== 'STOK_GİRİŞİ' && (
                            <span className="text-[11px] sm:text-xs text-slate-500 mt-1.5 block">
                              Seçili partide mevcut:{' '}
                              <strong className="text-slate-800 font-mono">
                                {activeBatch.quantity} {selectedProduct.unit}
                              </strong>{' '}
                              (Kalan SKT: {diffDays} gün • Mevcut Ambar:{' '}
                              <strong className="text-slate-800 font-mono">{activeSourceZone}</strong>)
                            </span>
                          )
                        )}
                      </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                          Seçtiğiniz depo çalışanı <strong>{activeBatch?.shelfLocation || '-'}</strong> rafındaki{' '}
                          <strong className="font-mono">{activeBatch?.lotNumber || '-'}</strong> partisini sahada sayarak fiziksel koli adedini bildirecektir.
                        </div>
                      )}

                      {mode === 'TRANSFER' ? (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="block text-xs font-semibold text-slate-700">
                              Hedef Transfer Konumu Seçimi (2 Liste) *
                            </label>
                            <span className="text-[11px] font-mono text-slate-500">
                              Kaynak: <strong className="text-slate-800">{activeBatch?.shelfLocation || '-'}</strong> ({activeSourceZone})
                            </span>
                          </div>

                          {isActiveBatchQuarantined && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                              <span>
                                {isSourceAbcQuarantine ? (
                                  <>
                                    <strong>Karantina İzolasyon Kuralı (A / B / C):</strong>{' '}
                                    <strong>{activeSourceZone}</strong> ambarının karantina bölümündeki bu parti yalnızca{' '}
                                    <strong>A1, B2 ve C1</strong> ambarlarının karantina bölümleri arasında transfer edilebilir. Normal raflara aktarım kapalıdır.
                                  </>
                                ) : (
                                  <>
                                    <strong>Karantina İzolasyon Kuralı:</strong> Karantinada bulunan bu parti yalnızca Karantina bölümleri arasında taşınabilir; aktif depo raflarına aktarım kapalıdır.
                                  </>
                                )}
                              </span>
                            </div>
                          )}

                          {/* 2 Farklı Transfer Listesi: 1) Ambar İçi Raf Transferi, 2) Ambarlar Arası Transfer */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {/* LİSTE 1: AMBAR İÇİ RAF TRANSFERİ */}
                            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex flex-col gap-2.5">
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-5 h-5 rounded-md bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold flex items-center justify-center shrink-0">
                                      1
                                    </span>
                                    <h4 className="text-xs font-bold text-slate-900 truncate">
                                      {isActiveBatchQuarantined
                                        ? 'Ambar İçi Karantina Rafları'
                                        : 'Ambar İçi Raf Transferi'}
                                    </h4>
                                  </div>
                                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                    {WAREHOUSE_ZONE_LABELS[activeSourceZone]}
                                  </p>
                                </div>
                                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0">
                                  {sameWarehouseTransferShelves.length} Raf
                                </span>
                              </div>

                              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                                {sameWarehouseTransferShelves.length === 0 ? (
                                  <div className="p-3 rounded-lg bg-white border border-dashed border-slate-200 text-[11px] text-slate-500 text-center leading-relaxed">
                                    {isActiveBatchQuarantined
                                      ? `${activeSourceZone} ambarında başka karantina rafı bulunmuyor. Sağdaki listeden diğer ambarların karantina bölümlerini seçebilirsiniz.`
                                      : `${activeSourceZone} ambarında taşınabilecek başka aktif raf bulunmuyor.`}
                                  </div>
                                ) : (
                                  sameWarehouseTransferShelves.map((s) => {
                                    const isSelected = targetShelf === s.code;
                                    const shelfIsKarantina = isQuarantineShelf(s);
                                    const occ = getShelfOccupancy(s.code, products);
                                    const rem = Math.max(0, SHELF_CAPACITY_CARTONS - occ);
                                    const hasSameProd = selectedProduct.batches.some(
                                      (b) => b.shelfLocation === s.code && b.quantity > 0
                                    );
                                    return (
                                      <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => {
                                          setTargetShelf(s.code);
                                          setValidationError(null);
                                        }}
                                        className={`w-full text-left p-2.5 rounded-lg border transition-all cursor-pointer flex items-start justify-between gap-2 ${
                                          isSelected
                                            ? shelfIsKarantina
                                              ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400/60 shadow-2xs'
                                              : 'bg-indigo-50 border-indigo-600 ring-1 ring-indigo-500/40 shadow-2xs'
                                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                                        }`}
                                      >
                                        <div className="min-w-0 space-y-0.5">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono text-xs font-bold text-slate-900">
                                              {s.code}
                                            </span>
                                            <span
                                              className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded border ${
                                                rem === 0
                                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                  : rem <= 5
                                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                              }`}
                                            >
                                              {occ}/{SHELF_CAPACITY_CARTONS} Koli
                                            </span>
                                            {hasSameProd && rem > 0 && (
                                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-teal-50 text-teal-800 border border-teal-200">
                                                Aynı Ürün Var
                                              </span>
                                            )}
                                            {shelfIsKarantina && (
                                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300">
                                                Karantina
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-[11px] text-slate-600 line-clamp-2 leading-snug">
                                            {s.label}
                                          </p>
                                        </div>
                                        {isSelected && (
                                          <CheckCircle2
                                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                                              shelfIsKarantina ? 'text-amber-600' : 'text-indigo-600'
                                            }`}
                                          />
                                        )}
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>

                            {/* LİSTE 2: AMBARLAR ARASI TRANSFER */}
                            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex flex-col gap-2.5">
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-5 h-5 rounded-md bg-teal-100 text-teal-800 border border-teal-200 text-[11px] font-bold flex items-center justify-center shrink-0">
                                      2
                                    </span>
                                    <h4 className="text-xs font-bold text-slate-900 truncate">
                                      {isActiveBatchQuarantined
                                        ? 'Ambarlar Arası Karantina Transferi'
                                        : 'Ambarlar Arası Transfer'}
                                    </h4>
                                  </div>
                                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                                    {isSourceAbcQuarantine
                                      ? 'Yalnızca A1, B2 ve C1 karantina bölümleri'
                                      : isActiveBatchQuarantined
                                      ? 'Diğer ambarların karantina bölümleri'
                                      : 'Farklı ambarlara (A1, B2, C1, Karantina) taşı'}
                                  </p>
                                </div>
                                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                                  {crossWarehouseTransferShelves.length} Raf
                                </span>
                              </div>

                              {/* Hedef Ambar Filtresi */}
                              {crossWarehouseFilterZones.length > 1 && (
                                <div className="flex flex-wrap gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setTargetWarehouseFilter('ALL')}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                                      targetWarehouseFilter === 'ALL'
                                        ? 'bg-teal-700 text-white border-teal-700'
                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                    }`}
                                  >
                                    Tümü
                                  </button>
                                  {crossWarehouseFilterZones.map((z) => (
                                    <button
                                      key={z}
                                      type="button"
                                      onClick={() => setTargetWarehouseFilter(z)}
                                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                                        targetWarehouseFilter === z
                                          ? 'bg-teal-700 text-white border-teal-700'
                                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      {z}
                                    </button>
                                  ))}
                                </div>
                              )}

                              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                                {filteredCrossWarehouseShelves.length === 0 ? (
                                  <div className="p-3 rounded-lg bg-white border border-dashed border-slate-200 text-[11px] text-slate-500 text-center leading-relaxed">
                                    {isActiveBatchQuarantined
                                      ? 'Diğer ambarlarda tanımlı aktif karantina bölümü bulunamadı.'
                                      : 'Diğer ambarlarda tanımlı aktif raf bulunamadı.'}
                                  </div>
                                ) : (
                                  filteredCrossWarehouseShelves.map((s) => {
                                    const isSelected = targetShelf === s.code;
                                    const shelfIsKarantina = isQuarantineShelf(s);
                                    const occ = getShelfOccupancy(s.code, products);
                                    const rem = Math.max(0, SHELF_CAPACITY_CARTONS - occ);
                                    const hasSameProd = selectedProduct.batches.some(
                                      (b) => b.shelfLocation === s.code && b.quantity > 0
                                    );
                                    return (
                                      <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => {
                                          setTargetShelf(s.code);
                                          setValidationError(null);
                                        }}
                                        className={`w-full text-left p-2.5 rounded-lg border transition-all cursor-pointer flex items-start justify-between gap-2 ${
                                          isSelected
                                            ? shelfIsKarantina
                                              ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400/60 shadow-2xs'
                                              : 'bg-teal-50 border-teal-600 ring-1 ring-teal-500/40 shadow-2xs'
                                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                                        }`}
                                      >
                                        <div className="min-w-0 space-y-0.5">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                              {s.zone}
                                            </span>
                                            <span className="font-mono text-xs font-bold text-slate-900">
                                              {s.code}
                                            </span>
                                            <span
                                              className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded border ${
                                                rem === 0
                                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                  : rem <= 5
                                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                              }`}
                                            >
                                              {occ}/{SHELF_CAPACITY_CARTONS} Koli
                                            </span>
                                            {hasSameProd && rem > 0 && (
                                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-teal-50 text-teal-800 border border-teal-200">
                                                Aynı Ürün Var
                                              </span>
                                            )}
                                            {shelfIsKarantina && (
                                              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300">
                                                Karantina
                                              </span>
                                            )}
                                          </div>
                                          <p className="text-[11px] text-slate-600 line-clamp-2 leading-snug">
                                            {s.label}
                                          </p>
                                        </div>
                                        {isSelected && (
                                          <CheckCircle2
                                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                                              shelfIsKarantina ? 'text-amber-600' : 'text-teal-600'
                                            }`}
                                          />
                                        )}
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Seçili Transfer Rota Özeti */}
                          {targetShelf && activeBatch && (
                            <div className="p-3 rounded-xl bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5 font-mono">
                                <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200">
                                  {activeBatch.shelfLocation} ({activeSourceZone})
                                </span>
                                <ArrowLeftRight className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                                <span className="px-2 py-0.5 rounded bg-teal-900/70 border border-teal-500/40 text-teal-200 font-bold">
                                  {targetShelf} ({targetZone})
                                </span>
                              </div>
                              <span
                                className={`self-start sm:self-auto text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 ${
                                  isCrossWarehouseTransfer
                                    ? 'bg-teal-500/20 text-teal-200 border-teal-400/40'
                                    : 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
                                }`}
                              >
                                {isCrossWarehouseTransfer
                                  ? isActiveBatchQuarantined
                                    ? 'Ambarlar Arası Karantina Transferi'
                                    : 'Ambarlar Arası Transfer'
                                  : isActiveBatchQuarantined
                                  ? 'Ambar İçi Karantina Transferi'
                                  : 'Ambar İçi Raf Transferi'}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            {mode === 'STOK_GİRİŞİ'
                              ? 'Hedef Raf Konumu *'
                              : 'İşlem Noktası'}
                          </label>
                          {mode === 'STOK_GİRİŞİ' ? (
                            <div className="space-y-2">
                              {/* Özgür Ambar Seçim Filtresi */}
                              {entryFilterZones.length > 1 && (
                                <div className="flex flex-wrap items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setEntryWarehouseFilter('ALL')}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                                      entryWarehouseFilter === 'ALL'
                                        ? 'bg-teal-700 text-white border-teal-700'
                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                    }`}
                                  >
                                    Tüm Ambarlar
                                  </button>
                                  {entryFilterZones.map((z) => (
                                    <button
                                      key={z}
                                      type="button"
                                      onClick={() => setEntryWarehouseFilter(z)}
                                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                                        entryWarehouseFilter === z
                                          ? 'bg-teal-700 text-white border-teal-700'
                                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      {z}
                                    </button>
                                  ))}
                                </div>
                              )}

                              <select
                                value={targetShelf}
                                onChange={(e) => setTargetShelf(e.target.value)}
                                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-base sm:text-sm text-slate-900 font-mono focus:outline-none focus:border-teal-600 focus:bg-white"
                              >
                                {availableShelves.length === 0 ? (
                                  <option value="">
                                    Tanımlı aktif raf yok — Önce Admin Panelinden Raf Ekleyin
                                  </option>
                                ) : (
                                  availableShelves.map((s) => {
                                    const occ = getShelfOccupancy(s.code, products);
                                    const rem = Math.max(0, SHELF_CAPACITY_CARTONS - occ);
                                    return (
                                      <option key={s.id} value={s.code}>
                                        [{s.zone}] {s.code} — {occ}/{SHELF_CAPACITY_CARTONS} Koli ({rem} boş) • {s.label}
                                      </option>
                                    );
                                  })
                                )}
                              </select>

                              {targetShelf && (
                                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="font-semibold text-slate-600">
                                      Raf Doluluğu ({targetShelf})
                                    </span>
                                    <span
                                      className={`font-mono font-bold ${
                                        isExceedingSelectedShelfCapacity
                                          ? 'text-amber-700'
                                          : selectedShelfRemaining === 0
                                          ? 'text-rose-700'
                                          : 'text-emerald-700'
                                      }`}
                                    >
                                      {selectedShelfOccupied}/{SHELF_CAPACITY_CARTONS} Koli • {selectedShelfRemaining} boş
                                    </span>
                                  </div>
                                  <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all ${
                                        selectedShelfRemaining === 0
                                          ? 'bg-rose-500'
                                          : isExceedingSelectedShelfCapacity
                                          ? 'bg-amber-500'
                                          : 'bg-teal-600'
                                      }`}
                                      style={{
                                        width: `${Math.min(
                                          100,
                                          Math.round((selectedShelfOccupied / SHELF_CAPACITY_CARTONS) * 100)
                                        )}%`,
                                      }}
                                    />
                                  </div>
                                  {isExceedingSelectedShelfCapacity && (
                                    <p className="text-[11px] text-amber-800 font-medium">
                                      Girilen {amount} koli bu rafın kalan {selectedShelfRemaining} koli kapasitesini aşıyor. Kaydettiğinizde ambar içi sonraki raflara dağıtım önerisi açılacaktır.
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <input
                              type="text"
                              disabled
                              value={
                                mode === 'STOK_ÇIKIŞI'
                                  ? 'SEVKİYAT ÇIKIŞ RAMPASI'
                                  : activeBatch?.shelfLocation || ''
                              }
                              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-base sm:text-sm text-slate-600 font-mono"
                            />
                          )}
                        </div>
                      )}
                    </div>

                    {/* Akıllı Konsolidasyon Öneri Baloncuğu: Aynı ürün başka rafta varsa ve boşluk varsa */}
                    {(mode === 'STOK_GİRİŞİ' || mode === 'TRANSFER') &&
                      topConsolidationCandidate &&
                      !distributionSuggestion && (
                        <div className="relative p-3.5 sm:p-4 rounded-2xl bg-teal-50/90 border-2 border-teal-200 shadow-xs space-y-2.5">
                          <div className="flex items-start gap-2.5">
                            <div className="p-2 rounded-xl bg-teal-600 text-white shrink-0 shadow-2xs">
                              <Sparkles className="w-4 h-4" />
                            </div>
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-teal-800 bg-white px-2 py-0.5 rounded-full border border-teal-200">
                                  Akıllı Konsolidasyon Önerisi
                                </span>
                                <span className="text-[11px] font-mono font-bold text-teal-900">
                                  {topConsolidationCandidate.shelf.code} ({topConsolidationCandidate.totalOccupied}/{SHELF_CAPACITY_CARTONS} Koli)
                                </span>
                              </div>
                              <p className="text-xs text-teal-950 leading-relaxed">
                                Bu üründen{' '}
                                <strong className="font-mono text-teal-900">
                                  {topConsolidationCandidate.shelf.code}
                                </strong>{' '}
                                rafında halihazırda{' '}
                                <strong>{topConsolidationCandidate.productCartonsOnShelf} Koli</strong>{' '}
                                bulunuyor ve rafta{' '}
                                <strong>{topConsolidationCandidate.remainingCapacity} Koli</strong> boşluk var.
                                Aynı ürünü tek rafta toplamak ister misiniz?
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pl-0 sm:pl-11">
                            <button
                              type="button"
                              onClick={() => {
                                setTargetShelf(topConsolidationCandidate.shelf.code);
                                setValidationError(null);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition-colors cursor-pointer shadow-2xs"
                            >
                              {topConsolidationCandidate.shelf.code} Rafına Yönlendir
                            </button>

                            {amount > topConsolidationCandidate.remainingCapacity && (
                              <button
                                type="button"
                                onClick={() => {
                                  const pool =
                                    mode === 'STOK_GİRİŞİ'
                                      ? sortShelvesNormalFirst(
                                          activeShelves.filter(
                                            (s) =>
                                              s.zone === topConsolidationCandidate.shelf.zone &&
                                              !isQuarantineShelf(s)
                                          )
                                        )
                                      : targetWarehouseDistributionShelves;
                                  const plan = planShelfDistribution({
                                    amount: Number(amount),
                                    primaryShelfCode: topConsolidationCandidate.shelf.code,
                                    candidateShelves: pool,
                                    products,
                                    product: selectedProduct,
                                    prioritizeConsolidationFirst: true,
                                    capacity: SHELF_CAPACITY_CARTONS,
                                  });
                                  setTargetShelf(topConsolidationCandidate.shelf.code);
                                  setDistributionSuggestion({
                                    plan,
                                    targetZone: topConsolidationCandidate.shelf.zone,
                                    sourceReason: 'CONSOLIDATION_SPLIT',
                                  });
                                  setValidationError(null);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-white hover:bg-teal-100 text-teal-900 border border-teal-300 text-xs font-semibold transition-colors cursor-pointer"
                              >
                                Önce Buraya (+{topConsolidationCandidate.remainingCapacity}), Kalanı Sonraki Rafa Dağıt
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                    {/* Kapasite Aşımı (20 Koli) — Akıllı Çoklu Raf Dağıtım Öneri Baloncuğu (Suggestion Bubble) */}
                    {distributionSuggestion && (
                      <div className="relative p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-amber-50 via-white to-indigo-50/60 border-2 border-amber-300 shadow-md space-y-3.5">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-start gap-2.5">
                            <div className="p-2 rounded-xl bg-amber-500 text-white shrink-0 shadow-xs">
                              <Layers className="w-4 h-4" />
                            </div>
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-300">
                                  Raf Kapasitesi Öneri Baloncuğu • Maks {SHELF_CAPACITY_CARTONS} Koli/Raf
                                </span>
                                <span className="text-[11px] font-mono font-bold text-slate-700">
                                  {WAREHOUSE_ZONE_LABELS[distributionSuggestion.targetZone]}
                                </span>
                              </div>
                              <h4 className="text-sm font-bold text-slate-900">
                                {distributionSuggestion.plan.canFitAll
                                  ? `${distributionSuggestion.plan.requestedAmount} Koli ürün ${distributionSuggestion.plan.steps.length} rafa otomatik dağıtılabilir`
                                  : `Ambar kapasitesi yetersiz (${distributionSuggestion.plan.allocatedTotal}/${distributionSuggestion.plan.requestedAmount} Koli sığıyor)`}
                              </h4>
                              <p className="text-xs text-slate-600 leading-relaxed">
                                {distributionSuggestion.plan.canFitAll
                                  ? `Seçili rafın kalan kapasitesi (${selectedShelfRemaining} Koli) aşıldığı için ambar içindeki sıradaki uygun raflara dağıtım planı hazırlandı. Onayladığınızda ürünler aşağıdaki raflara yerleştirilecektir.`
                                  : `${distributionSuggestion.targetZone} ambarındaki tüm uygun raflarda toplam ${distributionSuggestion.plan.allocatedTotal} Koli boşluk bulunuyor. ${distributionSuggestion.plan.overflowRemaining} Koli açıkta kalıyor; miktarı azaltabilir veya farklı bir ambar seçebilirsiniz.`}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setDistributionSuggestion(null)}
                            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                            title="Öneriyi kapat"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Dağıtım Planı Adımları */}
                        {distributionSuggestion.plan.steps.length > 0 && (
                          <div className="space-y-1.5">
                            {distributionSuggestion.plan.steps.map((step, idx) => (
                              <div
                                key={`${step.shelfCode}-${idx}`}
                                className="p-2.5 rounded-xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                  <span className="w-5 h-5 rounded-md bg-slate-900 text-white font-mono text-[11px] font-bold flex items-center justify-center shrink-0">
                                    {idx + 1}
                                  </span>
                                  <span className="font-mono font-bold text-slate-900">
                                    {step.shelfCode}
                                  </span>
                                  <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                      step.reason === 'CONSOLIDATION'
                                        ? 'bg-teal-50 text-teal-800 border-teal-200'
                                        : step.reason === 'SELECTED'
                                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    {step.reason === 'CONSOLIDATION'
                                      ? 'Aynı Ürün Mevcut'
                                      : step.reason === 'SELECTED'
                                      ? 'Seçili Raf'
                                      : 'Sonraki Boş Raf'}
                                  </span>
                                </div>

                                <div className="flex items-center gap-2 font-mono shrink-0">
                                  <span className="text-[11px] text-slate-500">
                                    {step.currentOccupied}/{SHELF_CAPACITY_CARTONS} →{' '}
                                    <strong className="text-slate-800">
                                      {step.newOccupied}/{SHELF_CAPACITY_CARTONS}
                                    </strong>
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                                    +{step.amount} Koli
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setDistributionSuggestion(null)}
                            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold cursor-pointer"
                          >
                            Vazgeç
                          </button>

                          {distributionSuggestion.plan.canFitAll ? (
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={handleConfirmDistributionSuggestion}
                              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-sm cursor-pointer disabled:opacity-50 flex items-center gap-1.5 active:scale-95 transition-all"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>
                                {isWorkerApprovalMode
                                  ? 'Öneriyi Onayla ve Dağıtım Talebi Gönder'
                                  : isAssigningToWorker
                                  ? 'Öneriyi Onayla ve Çalışana İş Emri Ata'
                                  : 'Öneriyi Onayla ve Raflara Yerleştir'}
                              </span>
                            </button>
                          ) : (
                            distributionSuggestion.plan.allocatedTotal > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAmount(distributionSuggestion.plan.allocatedTotal);
                                  setDistributionSuggestion(null);
                                }}
                                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm cursor-pointer"
                              >
                                Miktarı Sığan {distributionSuggestion.plan.allocatedTotal} Koliye Ayarla
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {isAssigningToWorker
                          ? 'Çalışana İletilecek İş Emri Talimatı / Notu'
                          : mode === 'SAYIM_DÜZELTME'
                          ? 'Sayım Farkı Gerekçesi (Zorunlu) *'
                          : 'İrsaliye / İşlem Açıklaması'}
                      </label>
                      <input
                        type="text"
                        required={!isAssigningToWorker && mode === 'SAYIM_DÜZELTME' && systemRules.requireCountNote}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder={
                          isAssigningToWorker
                            ? 'Örn: Partiyi B2 serin depo rafına taşıyıp barkod etiketini doğrulayın...'
                            : mode === 'SAYIM_DÜZELTME'
                            ? 'Örn: Raf sayımında 2 kutu hasarlı ambalaj tespit edildi.'
                            : 'İsteğe bağlı sipariş veya sevkiyat notu...'
                        }
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white"
                      />
                    </div>

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={
                          isSubmitting ||
                          (isOwnPendingExit && mode === 'STOK_ÇIKIŞI') ||
                          (isAssigningToWorker && assignableWorkers.length === 0)
                        }
                        className={`w-full py-3.5 rounded-xl text-sm sm:text-base font-bold ${
                          isAssigningToWorker
                            ? 'bg-teal-700 hover:bg-teal-800 text-white'
                            : meta.btnClass
                        } transition-all shadow-md cursor-pointer disabled:opacity-50 active:scale-[0.99] flex items-center justify-center gap-2`}
                      >
                        {isWorkerApprovalMode ? (
                          <>
                            <Send className="w-4 h-4" />
                            <span>
                              {isSubmitting
                                ? 'Onay İsteği Gönderiliyor...'
                                : 'Depo Sorumlusuna Onay İsteği Gönder'}
                            </span>
                          </>
                        ) : isAssigningToWorker ? (
                          <>
                            <UserCheck className="w-4 h-4" />
                            <span>
                              {isSubmitting
                                ? 'İş Emri Atanıyor...'
                                : (() => {
                                    const picked = assignableWorkers.find(
                                      (w) => w.id === selectedWorkerId
                                    );
                                    return picked
                                      ? `İş Emrini ${picked.name} Personeline Ata`
                                      : 'Seçili Çalışana İş Emri Ata';
                                  })()}
                            </span>
                          </>
                        ) : isSubmitting ? (
                          'İşlem Kaydediliyor...'
                        ) : (
                          `${meta.title} Kaydını Tamamla`
                        )}
                      </button>
                    </div>
                  </form>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Fotoğraf Büyütme (Lightbox) Modalı */}
      {isImageModalOpen && selectedProduct?.imageUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsImageModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 p-4 sm:p-5 space-y-4 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="min-w-0 pr-2">
                <h3 className="font-bold text-slate-900 text-sm sm:text-base truncate">
                  {selectedProduct.name}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  {selectedProduct.sku} • EAN: {selectedProduct.barcode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsImageModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-xl p-2 border border-slate-100 flex items-center justify-center max-h-[70vh] overflow-hidden">
              <img
                src={selectedProduct.imageUrl}
                alt={selectedProduct.name}
                className="max-h-[60vh] max-w-full object-contain rounded-lg"
              />
            </div>

            <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
              <span>{selectedProduct.category} • {selectedProduct.form}</span>
              <button
                type="button"
                onClick={() => setIsImageModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
