'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  ClipboardCheck,
  ClipboardList,
  CheckCircle2,
  Clock,
  AlertTriangle,
  AlertCircle,
  UserCheck,
  User,
  Package,
  MapPin,
  Calendar,
  Plus,
  X,
  Play,
  XCircle,
  RefreshCw,
  Search,
  Layers,
} from 'lucide-react';
import {
  Product,
  ShelfLocation,
  WarehouseUser,
  SystemRules,
  UserRole,
  WorkOrder,
  WorkOrderType,
  WorkOrderPriority,
  OperationAllocation,
  SHELF_CAPACITY_CARTONS,
  WAREHOUSE_ZONES,
  WAREHOUSE_REFERENCE_DATE,
  cartonsToUnits,
  getProductDisposalDays,
  getShelfRemainingCapacity,
  isQuarantineShelf,
  resolveShelfZone,
  planShelfDistribution,
  buildSplitLotAllocations,
} from '../data/mockData';

interface CreateWorkOrderInput {
  type: WorkOrderType;
  priority: WorkOrderPriority;
  product: Product;
  lotNumber: string;
  amount: number;
  sourceShelf: string;
  targetShelf: string;
  expiryDate?: string;
  allocations?: OperationAllocation[];
  assignedWorker: WarehouseUser;
  instructionNote: string;
  dueAt?: string;
}

interface WorkOrdersPanelProps {
  workOrders: WorkOrder[];
  products: Product[];
  shelves: ShelfLocation[];
  users: WarehouseUser[];
  systemRules: SystemRules;
  currentUser: WarehouseUser;
  currentRole: UserRole;
  initialProduct?: Product | null;
  initialLot?: string | null;
  initialType?: WorkOrderType | null;
  focusedWorkOrderId?: string | null;
  onClearFocusedWorkOrder?: () => void;
  onCreateWorkOrder: (
    input: CreateWorkOrderInput
  ) => { success: boolean; error?: string; workOrderId?: string };
  onStartWorkOrder: (workOrderId: string) => { success: boolean; error?: string };
  onCompleteWorkOrder: (
    workOrderId: string,
    params: { workerNote?: string; countedQuantity?: number }
  ) => { success: boolean; error?: string };
  onCancelWorkOrder: (
    workOrderId: string,
    cancelReason?: string
  ) => { success: boolean; error?: string };
  onOpenCountAdjustment?: (product: Product, lotNumber: string) => void;
  onRefresh?: () => Promise<void> | void;
  onBackHome: () => void;
}

const WORK_ORDER_TYPE_META: Record<
  WorkOrderType,
  {
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeClass: string;
    activeTabClass: string;
  }
> = {
  TRANSFER: {
    label: 'Raf / Ambar Transferi',
    shortLabel: 'Transfer',
    icon: ArrowLeftRight,
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    activeTabClass: 'bg-indigo-600 text-white border-indigo-600',
  },
  STOK_ÇIKIŞI: {
    label: 'Stok Çıkışı (FEFO Sevkiyat)',
    shortLabel: 'Stok Çıkışı',
    icon: ArrowUpRight,
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    activeTabClass: 'bg-emerald-600 text-white border-emerald-600',
  },
  STOK_GİRİŞİ: {
    label: 'Mal Kabul & Rafa Yerleştirme',
    shortLabel: 'Mal Kabul',
    icon: ArrowDownLeft,
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    activeTabClass: 'bg-blue-600 text-white border-blue-600',
  },
  SAYIM_KONTROLÜ: {
    label: 'Fiziksel Raf Sayım Kontrolü',
    shortLabel: 'Sayım Kontrolü',
    icon: ClipboardCheck,
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    activeTabClass: 'bg-amber-600 text-white border-amber-600',
  },
};

const PRIORITY_META: Record<
  WorkOrderPriority,
  { label: string; badgeClass: string; rank: number }
> = {
  ACİL: {
    label: 'Acil Öncelik',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
    rank: 3,
  },
  YÜKSEK: {
    label: 'Yüksek Öncelik',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
    rank: 2,
  },
  NORMAL: {
    label: 'Normal',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    rank: 1,
  },
};

const STATUS_META = {
  ATANDI: {
    label: 'Atandı (Bekliyor)',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  İŞLEMDE: {
    label: 'Sahada İşlemde',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-300',
  },
  TAMAMLANDI: {
    label: 'Tamamlandı',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  İPTAL_EDİLDİ: {
    label: 'İptal Edildi',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-300',
  },
} as const;

export const WorkOrdersPanel: React.FC<WorkOrdersPanelProps> = ({
  workOrders,
  products,
  shelves,
  users,
  systemRules,
  currentUser,
  currentRole,
  initialProduct,
  initialLot,
  initialType,
  focusedWorkOrderId,
  onClearFocusedWorkOrder,
  onCreateWorkOrder,
  onStartWorkOrder,
  onCompleteWorkOrder,
  onCancelWorkOrder,
  onOpenCountAdjustment,
  onRefresh,
  onBackHome,
}) => {
  const canAssign = currentRole === 'Depo Sorumlusu' || currentRole === 'Admin';
  const activeShelves = useMemo(() => shelves.filter((s) => s.isActive), [shelves]);

  // Atanabilir aktif Depo Çalışanları listesi
  const assignableWorkers = useMemo(
    () => users.filter((u) => u.role === 'Depo Çalışanı' && u.isActive !== false),
    [users]
  );

  // Rol bazlı görünür iş emirleri (RLS ile birebir uyumlu istemci filtresi)
  const visibleOrders = useMemo(() => {
    if (canAssign) return workOrders;
    return workOrders.filter((wo) => wo.assignedToId === currentUser.id);
  }, [canAssign, workOrders, currentUser.id]);

  // Form açılış durumu (Sorumlu ürün seçerek geldiyse veya hiç aktif emir yoksa açık başlar)
  const [isComposerOpen, setIsComposerOpen] = useState<boolean>(
    Boolean(initialProduct) || (canAssign && workOrders.length === 0)
  );

  // Atama Formu State'leri
  const [orderType, setOrderType] = useState<WorkOrderType>(initialType || 'TRANSFER');
  const [priority, setPriority] = useState<WorkOrderPriority>('NORMAL');
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [productQuery, setProductQuery] = useState<string>('');
  const [selectedProductId, setSelectedProductId] = useState<string>(
    initialProduct?.id || products[0]?.id || ''
  );
  const [selectedLot, setSelectedLot] = useState<string>(initialLot || '');
  const [entryLotNumber, setEntryLotNumber] = useState<string>('');
  const [entryExpiryDate, setEntryExpiryDate] = useState<string>('2027-12-31');
  const [amount, setAmount] = useState<number>(1);
  const [shelfZoneFilter, setShelfZoneFilter] = useState<'ALL' | ShelfLocation['zone']>('ALL');
  const [targetShelf, setTargetShelf] = useState<string>('');
  const [dispatchDestination, setDispatchDestination] = useState<string>('SEVKİYAT-PERON-01');
  const [instructionNote, setInstructionNote] = useState<string>('');
  const [dueAtInput, setDueAtInput] = useState<string>('');

  // Liste Filtre ve Geri Bildirim State'leri
  const [statusFilter, setStatusFilter] = useState<
    'AKTİF' | 'TAMAMLANDI' | 'İPTAL_EDİLDİ' | 'TÜMÜ'
  >('AKTİF');
  const [workerFilter, setWorkerFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | WorkOrderType>('ALL');
  const [workerNotes, setWorkerNotes] = useState<Record<string, string>>({});
  const [countedInputs, setCountedInputs] = useState<Record<string, string>>({});
  const [cancelNotes, setCancelNotes] = useState<Record<string, string>>({});
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // İlk çalışan seçimini otomatik doldur
  useEffect(() => {
    if (!selectedWorkerId && assignableWorkers.length > 0) {
      setSelectedWorkerId(assignableWorkers[0].id);
    }
  }, [assignableWorkers, selectedWorkerId]);

  // Dışarıdan ön-seçili ürün veya lot gelirse formu aç ve eşle
  useEffect(() => {
    if (initialProduct) {
      setSelectedProductId(initialProduct.id);
      setIsComposerOpen(true);
    }
    if (initialLot) {
      setSelectedLot(initialLot);
    }
    if (initialType) {
      setOrderType(initialType);
    }
  }, [initialProduct, initialLot, initialType]);

  // Bildirimden belirli bir iş emrine odaklanma
  useEffect(() => {
    if (!focusedWorkOrderId) return;
    const targetOrder = visibleOrders.find((o) => o.id === focusedWorkOrderId);
    if (targetOrder) {
      if (targetOrder.status === 'ATANDI' || targetOrder.status === 'İŞLEMDE') {
        setStatusFilter('AKTİF');
      } else {
        setStatusFilter('TÜMÜ');
      }
    }
    setHighlightedId(focusedWorkOrderId);

    const scrollTimer = window.setTimeout(() => {
      const el = document.getElementById(`work-order-${focusedWorkOrderId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);

    const clearTimer = window.setTimeout(() => {
      setHighlightedId(null);
      onClearFocusedWorkOrder?.();
    }, 3200);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [focusedWorkOrderId, visibleOrders, onClearFocusedWorkOrder]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || products[0] || null,
    [products, selectedProductId]
  );

  // Ürün arama filtresi
  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
    );
  }, [products, productQuery]);

  // Seçili ürünün pozitif stoklu partileri
  const availableBatches = useMemo(() => {
    if (!selectedProduct) return [];
    return [...selectedProduct.batches]
      .filter((b) => b.quantity > 0)
      .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
  }, [selectedProduct]);

  // FEFO sevkiyata uygun partiler (STOK_ÇIKIŞI için)
  const fefoEligibleBatches = useMemo(() => {
    if (!selectedProduct) return [];
    const refDate = new Date(WAREHOUSE_REFERENCE_DATE);
    const disposalDays = getProductDisposalDays(
      selectedProduct,
      systemRules.minExpiryDaysForExit
    );
    return availableBatches.filter((b) => {
      const daysLeft = Math.ceil(
        (new Date(b.expiryDate).getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24)
      );
      return (
        !b.isQuarantine &&
        !isQuarantineShelf(b.shelfLocation) &&
        daysLeft > disposalDays
      );
    });
  }, [selectedProduct, availableBatches, systemRules.minExpiryDaysForExit]);

  const totalFefoAvailable = useMemo(
    () => fefoEligibleBatches.reduce((sum, b) => sum + b.quantity, 0),
    [fefoEligibleBatches]
  );

  // Ürün veya mod değiştiğinde varsayılan parti ve hedef rafı güncelle
  useEffect(() => {
    if (!selectedProduct) return;
    if (orderType === 'TRANSFER' || orderType === 'SAYIM_KONTROLÜ') {
      const stillValid = availableBatches.some((b) => b.lotNumber === selectedLot);
      if (!stillValid) {
        setSelectedLot(availableBatches[0]?.lotNumber || '');
      }
    } else if (orderType === 'STOK_ÇIKIŞI') {
      setSelectedLot(fefoEligibleBatches[0]?.lotNumber || '');
    }
  }, [selectedProduct, orderType, availableBatches, fefoEligibleBatches, selectedLot]);

  const activeSourceBatch = useMemo(
    () => availableBatches.find((b) => b.lotNumber === selectedLot) || availableBatches[0] || null,
    [availableBatches, selectedLot]
  );

  // Sayım kontrolünde miktarı sistem bakiyesine eşitle
  useEffect(() => {
    if (orderType === 'SAYIM_KONTROLÜ' && activeSourceBatch) {
      setAmount(Math.max(1, activeSourceBatch.quantity));
    }
  }, [orderType, activeSourceBatch]);

  // Hedef raf adayları (Karantina izolasyon kurallarına uyumlu)
  const candidateTargetShelves = useMemo(() => {
    let list = activeShelves;

    if (orderType === 'TRANSFER' && activeSourceBatch && selectedProduct) {
      const srcCode = activeSourceBatch.shelfLocation;
      const srcZone = resolveShelfZone(srcCode, shelves, selectedProduct.zone);
      const srcIsQuarantine =
        activeSourceBatch.isQuarantine || isQuarantineShelf(srcCode);

      list = list.filter((s) => {
        if (s.code === srcCode) return false;
        const destIsQuarantine = isQuarantineShelf(s);
        if (srcIsQuarantine && !destIsQuarantine) return false;
        if (
          srcIsQuarantine &&
          WAREHOUSE_ZONES.includes(srcZone as 'A1' | 'B2' | 'C1') &&
          (!destIsQuarantine || !WAREHOUSE_ZONES.includes(s.zone as 'A1' | 'B2' | 'C1'))
        ) {
          return false;
        }
        return true;
      });
    }

    if (shelfZoneFilter !== 'ALL') {
      list = list.filter((s) => s.zone === shelfZoneFilter);
    }

    return list;
  }, [activeShelves, orderType, activeSourceBatch, selectedProduct, shelves, shelfZoneFilter]);

  useEffect(() => {
    if (candidateTargetShelves.length === 0) {
      setTargetShelf('');
      return;
    }
    if (!candidateTargetShelves.some((s) => s.code === targetShelf)) {
      const preferred =
        (selectedProduct &&
          candidateTargetShelves.find((s) => s.zone === selectedProduct.zone)) ||
        candidateTargetShelves[0];
      setTargetShelf(preferred.code);
    }
  }, [candidateTargetShelves, targetShelf, selectedProduct]);

  // FEFO otomatik parti tahsis önizlemesi (STOK_ÇIKIŞI iş emirleri için)
  const fefoExitAllocations = useMemo<OperationAllocation[]>(() => {
    if (orderType !== 'STOK_ÇIKIŞI' || amount <= 0) return [];
    let remaining = amount;
    const plan: OperationAllocation[] = [];
    for (const batch of fefoEligibleBatches) {
      if (remaining <= 0) break;
      const take = Math.min(batch.quantity, remaining);
      if (take > 0) {
        plan.push({
          lotNumber: batch.lotNumber,
          amount: take,
          sourceShelf: batch.shelfLocation,
          targetShelf: dispatchDestination.trim() || 'SEVKİYAT-ÇIKIŞ',
          expiryDate: batch.expiryDate,
        });
        remaining -= take;
      }
    }
    return plan;
  }, [orderType, amount, fefoEligibleBatches, dispatchDestination]);

  // Çoklu rafa kapasite aşımı dağıtım planı (STOK_GİRİŞİ ve TRANSFER için)
  const shelfDistributionPlan = useMemo(() => {
    if (
      !selectedProduct ||
      !targetShelf ||
      amount <= 0 ||
      (orderType !== 'TRANSFER' && orderType !== 'STOK_GİRİŞİ')
    ) {
      return null;
    }
    const targetObj = shelves.find((s) => s.code === targetShelf);
    const sameZoneCandidates = targetObj
      ? candidateTargetShelves.filter((s) => s.zone === targetObj.zone)
      : candidateTargetShelves;

    return planShelfDistribution({
      amount,
      primaryShelfCode: targetShelf,
      candidateShelves: sameZoneCandidates,
      products,
      product: selectedProduct,
      capacity: SHELF_CAPACITY_CARTONS,
    });
  }, [
    selectedProduct,
    targetShelf,
    amount,
    orderType,
    shelves,
    candidateTargetShelves,
    products,
  ]);

  // Her çalışanın üzerindeki aktif iş emri yükü
  const activeLoadByWorker = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const wo of workOrders) {
      if (wo.status === 'ATANDI' || wo.status === 'İŞLEMDE') {
        counts[wo.assignedToId] = (counts[wo.assignedToId] || 0) + 1;
      }
    }
    return counts;
  }, [workOrders]);

  // İşlemin ilgili olduğu ambar bölgesi (çalışan bölge uyumu göstergesi için)
  const operationZone = useMemo(() => {
    if (!selectedProduct) return null;
    if (
      (orderType === 'TRANSFER' || orderType === 'SAYIM_KONTROLÜ') &&
      activeSourceBatch
    ) {
      return resolveShelfZone(activeSourceBatch.shelfLocation, shelves, selectedProduct.zone);
    }
    if (orderType === 'STOK_ÇIKIŞI' && fefoEligibleBatches[0]) {
      return resolveShelfZone(
        fefoEligibleBatches[0].shelfLocation,
        shelves,
        selectedProduct.zone
      );
    }
    if (targetShelf) {
      return resolveShelfZone(targetShelf, shelves, selectedProduct.zone);
    }
    return selectedProduct.zone;
  }, [selectedProduct, orderType, activeSourceBatch, fefoEligibleBatches, targetShelf, shelves]);

  // Özet Metrikler
  const assignedCount = visibleOrders.filter((o) => o.status === 'ATANDI').length;
  const inProgressCount = visibleOrders.filter((o) => o.status === 'İŞLEMDE').length;
  const urgentActiveCount = visibleOrders.filter(
    (o) => (o.status === 'ATANDI' || o.status === 'İŞLEMDE') && o.priority === 'ACİL'
  ).length;
  const completedCount = visibleOrders.filter((o) => o.status === 'TAMAMLANDI').length;
  const cancelledCount = visibleOrders.filter((o) => o.status === 'İPTAL_EDİLDİ').length;

  // Sıralanmış ve filtrelenmiş iş emirleri listesi
  const filteredOrders = useMemo(() => {
    return visibleOrders
      .filter((wo) => {
        if (statusFilter === 'AKTİF') {
          if (wo.status !== 'ATANDI' && wo.status !== 'İŞLEMDE') return false;
        } else if (statusFilter !== 'TÜMÜ' && wo.status !== statusFilter) {
          return false;
        }
        if (canAssign && workerFilter !== 'ALL' && wo.assignedToId !== workerFilter) {
          return false;
        }
        if (typeFilter !== 'ALL' && wo.type !== typeFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aActive = a.status === 'İŞLEMDE' ? 2 : a.status === 'ATANDI' ? 1 : 0;
        const bActive = b.status === 'İŞLEMDE' ? 2 : b.status === 'ATANDI' ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;

        const aPrio = PRIORITY_META[a.priority]?.rank || 1;
        const bPrio = PRIORITY_META[b.priority]?.rank || 1;
        if (aPrio !== bPrio) return bPrio - aPrio;

        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [visibleOrders, statusFilter, canAssign, workerFilter, typeFilter]);

  const handleRefresh = async () => {
    if (!onRefresh || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      window.setTimeout(() => setIsRefreshing(false), 300);
    }
  };

  const handleAssignSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!canAssign) {
      setFeedback({
        type: 'error',
        message: 'Yetkisiz İşlem: Yalnızca Depo Sorumlusu veya Admin iş emri atayabilir.',
      });
      return;
    }

    const worker = assignableWorkers.find((w) => w.id === selectedWorkerId);
    if (!worker) {
      setFeedback({
        type: 'error',
        message: 'Lütfen iş emrinin atanacağı aktif bir Depo Çalışanı seçin.',
      });
      return;
    }

    if (!selectedProduct) {
      setFeedback({
        type: 'error',
        message: 'Lütfen iş emri oluşturulacak ürünü seçin.',
      });
      return;
    }

    if (!Number.isInteger(amount) || amount <= 0) {
      setFeedback({
        type: 'error',
        message: 'İş emri miktarı en az 1 Koli (tam sayı) olmalıdır.',
      });
      return;
    }

    let resolvedLot = '';
    let resolvedSource = '';
    let resolvedTarget = '';
    let resolvedExpiry: string | undefined;
    let resolvedAllocations: OperationAllocation[] | undefined;

    if (orderType === 'TRANSFER') {
      if (!activeSourceBatch) {
        setFeedback({
          type: 'error',
          message: 'Seçili üründe transfer edilebilecek stoklu bir parti bulunmuyor.',
        });
        return;
      }
      if (amount > activeSourceBatch.quantity) {
        setFeedback({
          type: 'error',
          message: `Yetersiz Parti Bakiyesi: ${activeSourceBatch.lotNumber} partisinde en fazla ${activeSourceBatch.quantity} Koli transfer edilebilir.`,
        });
        return;
      }
      if (!targetShelf) {
        setFeedback({
          type: 'error',
          message: 'Lütfen geçerli bir hedef raf konumu seçin.',
        });
        return;
      }
      if (!shelfDistributionPlan || !shelfDistributionPlan.canFitAll) {
        setFeedback({
          type: 'error',
          message: `Raf Kapasitesi Yetersiz: Seçili ambar raflarında yalnızca ${
            shelfDistributionPlan?.allocatedTotal || 0
          } Koli boş yer bulunuyor (Talep: ${amount} Koli).`,
        });
        return;
      }

      resolvedLot = activeSourceBatch.lotNumber;
      resolvedSource = activeSourceBatch.shelfLocation;
      resolvedTarget = targetShelf;
      resolvedExpiry = activeSourceBatch.expiryDate;

      if (shelfDistributionPlan.steps.length > 1) {
        resolvedAllocations = buildSplitLotAllocations({
          baseLotNumber: activeSourceBatch.lotNumber,
          steps: shelfDistributionPlan.steps,
          existingBatches: selectedProduct.batches,
          sourceShelf: activeSourceBatch.shelfLocation,
          expiryDate: activeSourceBatch.expiryDate,
        });
      }
    } else if (orderType === 'STOK_ÇIKIŞI') {
      if (totalFefoAvailable <= 0) {
        setFeedback({
          type: 'error',
          message:
            'Sevkiyata Uygun Stok Yok: Bu ürünün aktif partileri karantinada veya SKT güvenlik sınırının altında.',
        });
        return;
      }
      if (amount > totalFefoAvailable) {
        setFeedback({
          type: 'error',
          message: `Yetersiz Sevkiyat Stoğu: FEFO kurallarına uygun toplam ${totalFefoAvailable} Koli çıkış yapılabilir.`,
        });
        return;
      }

      resolvedAllocations = fefoExitAllocations;
      resolvedLot = fefoExitAllocations.map((a) => a.lotNumber).join(', ');
      resolvedSource =
        fefoExitAllocations.length > 1
          ? `${fefoExitAllocations[0].sourceShelf} (+${fefoExitAllocations.length - 1} Raf)`
          : fefoExitAllocations[0]?.sourceShelf || '-';
      resolvedTarget = dispatchDestination.trim() || 'SEVKİYAT-PERON-01';
      resolvedExpiry = fefoExitAllocations[0]?.expiryDate;
    } else if (orderType === 'STOK_GİRİŞİ') {
      const cleanLot = entryLotNumber.trim().toUpperCase();
      if (!cleanLot) {
        setFeedback({
          type: 'error',
          message: 'Mal kabul iş emri için beklenecek Parti (Lot) numarasını girin.',
        });
        return;
      }
      if (!entryExpiryDate) {
        setFeedback({
          type: 'error',
          message: 'Mal kabul iş emri için Son Kullanma Tarihi (SKT) bilgisini seçin.',
        });
        return;
      }
      if (!targetShelf) {
        setFeedback({
          type: 'error',
          message: 'Ürünlerin yerleştirileceği hedef rafı seçin.',
        });
        return;
      }
      if (!shelfDistributionPlan || !shelfDistributionPlan.canFitAll) {
        setFeedback({
          type: 'error',
          message: `Raf Kapasitesi Yetersiz: Seçili ambar raflarında toplam ${
            shelfDistributionPlan?.allocatedTotal || 0
          } Koli boş kapasite mevcut.`,
        });
        return;
      }

      resolvedLot = cleanLot;
      resolvedSource = 'MAL-KABUL-ALANI';
      resolvedTarget = targetShelf;
      resolvedExpiry = entryExpiryDate;

      if (shelfDistributionPlan.steps.length > 1) {
        resolvedAllocations = buildSplitLotAllocations({
          baseLotNumber: cleanLot,
          steps: shelfDistributionPlan.steps,
          existingBatches: selectedProduct.batches,
          sourceShelf: 'MAL-KABUL-ALANI',
          expiryDate: entryExpiryDate,
        });
      }
    } else if (orderType === 'SAYIM_KONTROLÜ') {
      if (!activeSourceBatch) {
        setFeedback({
          type: 'error',
          message: 'Sayım kontrolü atanacak aktif bir parti bulunamadı.',
        });
        return;
      }
      resolvedLot = activeSourceBatch.lotNumber;
      resolvedSource = activeSourceBatch.shelfLocation;
      resolvedTarget = activeSourceBatch.shelfLocation;
      resolvedExpiry = activeSourceBatch.expiryDate;
    }

    const formattedDueAt = dueAtInput
      ? dueAtInput.replace('T', ' ').substring(0, 16)
      : undefined;

    const result = onCreateWorkOrder({
      type: orderType,
      priority,
      product: selectedProduct,
      lotNumber: resolvedLot,
      amount:
        orderType === 'SAYIM_KONTROLÜ' && activeSourceBatch
          ? Math.max(1, activeSourceBatch.quantity)
          : amount,
      sourceShelf: resolvedSource,
      targetShelf: resolvedTarget,
      expiryDate: resolvedExpiry,
      allocations: resolvedAllocations,
      assignedWorker: worker,
      instructionNote:
        instructionNote.trim() ||
        `${WORK_ORDER_TYPE_META[orderType].label} görevi (${selectedProduct.name})`,
      dueAt: formattedDueAt,
    });

    if (result.success) {
      setFeedback({
        type: 'success',
        message: `${result.workOrderId} kodlu iş emri oluşturuldu ve ${worker.name} (${worker.employeeCode}) personeline atandı.`,
      });
      setInstructionNote('');
      setEntryLotNumber('');
      setDueAtInput('');
      setStatusFilter('AKTİF');
      setIsComposerOpen(false);
    } else {
      setFeedback({
        type: 'error',
        message: result.error || 'İş emri oluşturulurken bir hata meydana geldi.',
      });
    }
  };

  const handleWorkerStart = (wo: WorkOrder) => {
    setFeedback(null);
    const res = onStartWorkOrder(wo.id);
    if (res.success) {
      setFeedback({
        type: 'success',
        message: `${wo.id} nolu iş emri teslim alındı ve saha uygulaması başlatıldı.`,
      });
    } else {
      setFeedback({
        type: 'error',
        message: res.error || 'İş emri başlatılamadı.',
      });
    }
  };

  const handleWorkerComplete = (wo: WorkOrder) => {
    setFeedback(null);
    const note = (workerNotes[wo.id] || '').trim();
    let countedQty: number | undefined;

    if (wo.type === 'SAYIM_KONTROLÜ') {
      const rawCount = (countedInputs[wo.id] ?? '').trim();
      if (rawCount === '' || Number.isNaN(Number(rawCount)) || Number(rawCount) < 0) {
        setFeedback({
          type: 'error',
          message: 'Sayım kontrolü emrini tamamlamak için rafta saydığınız fiziksel koli adedini girin.',
        });
        return;
      }
      countedQty = Math.floor(Number(rawCount));
    }

    const res = onCompleteWorkOrder(wo.id, {
      workerNote: note || undefined,
      countedQuantity: countedQty,
    });

    if (res.success) {
      setFeedback({
        type: 'success',
        message:
          wo.type === 'SAYIM_KONTROLÜ'
            ? `${wo.id} nolu fiziksel sayım kontrolü tamamlandı ve sayım sonucu (${countedQty} Koli) Depo Sorumlusuna iletildi.`
            : `${wo.id} nolu iş emri başarıyla tamamlandı ve stok hareketi denetim izine kaydedildi.`,
      });
      setWorkerNotes((prev) => {
        const next = { ...prev };
        delete next[wo.id];
        return next;
      });
    } else {
      setFeedback({
        type: 'error',
        message: res.error || 'İş emri tamamlanırken stok doğrulama hatası oluştu.',
      });
    }
  };

  const handleSupervisorCancel = (wo: WorkOrder) => {
    setFeedback(null);
    const reason = (cancelNotes[wo.id] || '').trim();
    const res = onCancelWorkOrder(wo.id, reason || undefined);
    if (res.success) {
      setFeedback({
        type: 'success',
        message: `${wo.id} nolu iş emri iptal edildi.`,
      });
      setCancellingOrderId(null);
      setCancelNotes((prev) => {
        const next = { ...prev };
        delete next[wo.id];
        return next;
      });
    } else {
      setFeedback({
        type: 'error',
        message: res.error || 'İş emri iptal edilemedi.',
      });
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Üst Başlık ve Hızlı Aksiyon Barı */}
      <div className="w-full bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="min-h-11 flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 active:scale-95"
          >
            <ArrowLeft className="w-4 h-4 text-teal-700" />
            <span>Ana Ekran</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              {canAssign
                ? 'İş Emri Atama ve Saha Görev Yönetimi'
                : 'Bana Atanan Saha İş Emirleri'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {canAssign
                ? 'Depo çalışanlarına ürün transferi, FEFO sevkiyat çıkışı, mal kabul veya raf sayım görevi atayın ve anlık ilerlemeyi izleyin.'
                : 'Depo Sorumlusu tarafından size atanan transfer, sevkiyat, mal kabul ve sayım görevlerini sırasıyla yürütün.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          {onRefresh && (
            <button
              type="button"
              onClick={handleRefresh}
              className="min-h-10 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-semibold transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Yenile</span>
            </button>
          )}

          {canAssign && (
            <button
              type="button"
              onClick={() => setIsComposerOpen((prev) => !prev)}
              className={`min-h-10 flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border transition-all cursor-pointer ${
                isComposerOpen
                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
                  : 'bg-teal-700 hover:bg-teal-800 text-white border-teal-700 shadow-2xs'
              }`}
            >
              {isComposerOpen ? (
                <>
                  <X className="w-4 h-4" />
                  <span>Atama Formunu Kapat</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Yeni İş Emri Ata</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Tabular Operasyonel Özet Şeridi (Bölünmüş Ledger Yapısı) */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-3.5 sm:p-4 flex items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-slate-500 block">
                {canAssign ? 'Atanan (Bekleyen)' : 'Bekleyen Görevim'}
              </span>
              <strong className="text-lg sm:text-xl font-bold text-amber-800 font-mono tabular-nums">
                {assignedCount}
              </strong>
            </div>
            <span className="p-2.5 rounded-xl bg-amber-50 text-amber-700 border border-amber-200">
              <Clock className="w-4 h-4 sm:w-5 sm:h-5" />
            </span>
          </div>

          <div className="p-3.5 sm:p-4 flex items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-slate-500 block">
                {canAssign ? 'Sahada İşlemde' : 'Üzerimde İşlemde'}
              </span>
              <strong className="text-lg sm:text-xl font-bold text-teal-800 font-mono tabular-nums">
                {inProgressCount}
              </strong>
            </div>
            <span className="p-2.5 rounded-xl bg-teal-50 text-teal-700 border border-teal-200">
              <Play className="w-4 h-4 sm:w-5 sm:h-5" />
            </span>
          </div>

          <div className="p-3.5 sm:p-4 flex items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-slate-500 block">
                Acil Öncelikli Aktif
              </span>
              <strong className="text-lg sm:text-xl font-bold text-rose-700 font-mono tabular-nums">
                {urgentActiveCount}
              </strong>
            </div>
            <span className="p-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200">
              <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" />
            </span>
          </div>

          <div className="p-3.5 sm:p-4 flex items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-slate-500 block">
                {canAssign ? 'Tamamlanan Emirler' : 'Tamamladıklarım'}
              </span>
              <strong className="text-lg sm:text-xl font-bold text-emerald-800 font-mono tabular-nums">
                {completedCount}
              </strong>
            </div>
            <span className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
              <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" />
            </span>
          </div>
        </div>
      </div>

      {/* Sistem Geri Bildirim Mesajı */}
      {feedback && (
        <div
          className={`p-3.5 sm:p-4 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-bold hover:underline cursor-pointer shrink-0"
          >
            Kapat
          </button>
        </div>
      )}

      {/* DEPO SORUMLUSU: İŞ EMRİ OLUŞTURMA VE ÇALIŞANA ATAMA TEZGAHI */}
      {canAssign && isComposerOpen && (
        <form
          onSubmit={handleAssignSubmit}
          className="bg-white border border-teal-300 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                Depo Çalışanına Yeni İş Emri Ata
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Görev tipini, sahada uygulayacak personeli, parti/miktar bilgisini ve raf rotasını belirleyin.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 text-xs font-semibold self-start sm:self-auto">
              <UserCheck className="w-3.5 h-3.5" />
              <span>Atayan: {currentUser.name}</span>
            </span>
          </div>

          {/* 1. İş Emri Tipi ve Öncelik */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 space-y-2">
              <label className="block text-xs font-bold text-slate-700">
                İş Emri Operasyon Tipi
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(Object.keys(WORK_ORDER_TYPE_META) as WorkOrderType[]).map((tKey) => {
                  const meta = WORK_ORDER_TYPE_META[tKey];
                  const IconComp = meta.icon;
                  const isSelected = orderType === tKey;
                  return (
                    <button
                      key={tKey}
                      type="button"
                      onClick={() => setOrderType(tKey)}
                      className={`min-h-11 px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        isSelected
                          ? meta.activeTabClass
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      <IconComp className="w-4 h-4 shrink-0" />
                      <span>{meta.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">
                Görev Önceliği
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['NORMAL', 'YÜKSEK', 'ACİL'] as WorkOrderPriority[]).map((pKey) => {
                  const active = priority === pKey;
                  return (
                    <button
                      key={pKey}
                      type="button"
                      onClick={() => setPriority(pKey)}
                      className={`min-h-11 px-2.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        active
                          ? pKey === 'ACİL'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : pKey === 'YÜKSEK'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {pKey}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. Görevlendirilecek Depo Çalışanı Seçimi */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700">
                Atanacak Depo Çalışanı ({assignableWorkers.length} Aktif Personel)
              </label>
              {operationZone && (
                <span className="text-[11px] font-mono text-slate-500">
                  Operasyon Bölgesi: <strong className="text-slate-800">{operationZone}</strong>
                </span>
              )}
            </div>

            {assignableWorkers.length === 0 ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <strong className="block">Aktif Depo Çalışanı Bulunamadı</strong>
                  <span>
                    İş emri atayabilmek için sistemde en az bir aktif &quot;Depo Çalışanı&quot; hesabı kayıtlı olmalıdır (veya veritabanında{' '}
                    <code className="font-mono">supabase_work_orders_migration.sql</code> betiği çalıştırılmalıdır).
                  </span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {assignableWorkers.map((worker) => {
                  const isSelected = worker.id === selectedWorkerId;
                  const activeTasks = activeLoadByWorker[worker.id] || 0;
                  const zoneMatches =
                    operationZone &&
                    (worker.assignedZone.toUpperCase().includes(operationZone) ||
                      worker.assignedZone.toLowerCase().includes('tüm'));

                  return (
                    <button
                      key={worker.id}
                      type="button"
                      onClick={() => setSelectedWorkerId(worker.id)}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2.5 ${
                        isSelected
                          ? 'bg-teal-50/90 border-teal-600 ring-1 ring-teal-600'
                          : 'bg-slate-50/70 hover:bg-slate-100 border-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <User
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isSelected ? 'text-teal-700' : 'text-slate-500'
                            }`}
                          />
                          <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {worker.name}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-600">
                          <span>{worker.employeeCode}</span>
                          <span>•</span>
                          <span>{worker.assignedZone}</span>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border tabular-nums ${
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
          </div>

          {/* 3. Ürün, Parti, Miktar ve Konum Detayları */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            {/* Ürün Seçimi */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">
                Ürün Seçimi (SKU / Barkod / Ad)
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                  placeholder="Ürün ara (SKU, barkod veya ürün adı)..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white"
                />
              </div>
              <select
                value={selectedProduct?.id || ''}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:outline-none focus:border-teal-600"
              >
                {filteredProducts.length === 0 ? (
                  <option value="">Eşleşen ürün bulunamadı</option>
                ) : (
                  filteredProducts.map((prod) => {
                    const totalCartons = prod.batches.reduce((s, b) => s + b.quantity, 0);
                    return (
                      <option key={prod.id} value={prod.id}>
                        [{prod.sku}] {prod.name} — Mevcut: {totalCartons} Koli ({prod.zone})
                      </option>
                    );
                  })
                )}
              </select>
            </div>

            {/* Operasyon Tipine Göre Parti & Miktar Alanı */}
            <div className="space-y-2">
              {(orderType === 'TRANSFER' || orderType === 'SAYIM_KONTROLÜ') && (
                <>
                  <label className="block text-xs font-bold text-slate-700">
                    {orderType === 'TRANSFER'
                      ? 'Kaynak Parti (Lot) & Mevcut Raf'
                      : 'Sayım Yapılacak Parti (Lot) & Raf'}
                  </label>
                  <select
                    value={activeSourceBatch?.lotNumber || ''}
                    onChange={(e) => setSelectedLot(e.target.value)}
                    className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-600"
                  >
                    {availableBatches.length === 0 ? (
                      <option value="">Stokta aktif parti bulunmuyor</option>
                    ) : (
                      availableBatches.map((b) => (
                        <option key={b.batchId} value={b.lotNumber}>
                          {b.lotNumber} • Raf: {b.shelfLocation} • {b.quantity} Koli • SKT:{' '}
                          {b.expiryDate}
                        </option>
                      ))
                    )}
                  </select>
                </>
              )}

              {orderType === 'STOK_ÇIKIŞI' && (
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-emerald-900">
                      FEFO Otomatik Parti Seçimi Aktif
                    </span>
                    <span className="font-mono font-bold text-emerald-800 tabular-nums">
                      Uygun: {totalFefoAvailable} Koli
                    </span>
                  </div>
                  <p className="text-emerald-800/90">
                    Son kullanma tarihi en yakın uygun partiden başlayarak çalışan için toplama rotası oluşturulur.
                  </p>
                </div>
              )}

              {orderType === 'STOK_GİRİŞİ' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Gelen Parti (Lot) Kodu
                    </label>
                    <input
                      type="text"
                      value={entryLotNumber}
                      onChange={(e) => setEntryLotNumber(e.target.value.toUpperCase())}
                      placeholder="Örn: LOT-2027-A1"
                      className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Son Kullanma Tarihi (SKT)
                    </label>
                    <input
                      type="date"
                      value={entryExpiryDate}
                      onChange={(e) => setEntryExpiryDate(e.target.value)}
                      className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-600"
                    />
                  </div>
                </div>
              )}

              {/* Miktar Girişi (Sayım Kontrolünde sistem bakiyesi bilgi olarak gösterilir) */}
              {orderType !== 'SAYIM_KONTROLÜ' ? (
                <div className="pt-1">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    İşlem Miktarı (Koli)
                    {selectedProduct && (
                      <span className="font-normal text-slate-500 ml-1.5 font-mono">
                        (= {cartonsToUnits(amount || 0, selectedProduct.unitsPerCarton)}{' '}
                        {selectedProduct.unit})
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={
                      orderType === 'TRANSFER' && activeSourceBatch
                        ? activeSourceBatch.quantity
                        : orderType === 'STOK_ÇIKIŞI'
                        ? Math.max(1, totalFefoAvailable)
                        : 500
                    }
                    value={amount}
                    onChange={(e) => setAmount(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm font-mono font-bold text-slate-900 tabular-nums focus:outline-none focus:border-teal-600"
                  />
                </div>
              ) : (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Saha çalışanı <strong>{activeSourceBatch?.shelfLocation || '-'}</strong> rafındaki{' '}
                  <strong className="font-mono">{activeSourceBatch?.lotNumber || '-'}</strong> partisini fiziksel olarak sayıp adedini sisteme girecektir.
                </div>
              )}
            </div>
          </div>

          {/* 4. Hedef Raf / Sevkiyat Noktası ve Çoklu Raf / FEFO Planı Önizlemesi */}
          {orderType !== 'SAYIM_KONTROLÜ' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {orderType === 'STOK_ÇIKIŞI' ? (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Teslim / Sevkiyat Çıkış Noktası
                  </label>
                  <input
                    type="text"
                    value={dispatchDestination}
                    onChange={(e) => setDispatchDestination(e.target.value)}
                    placeholder="Örn: SEVKİYAT-PERON-01 veya Sipariş No"
                    className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label className="text-xs font-bold text-slate-700">
                      Hedef Raf Konumu (Maks. {SHELF_CAPACITY_CARTONS} Koli/Raf)
                    </label>
                    <div className="flex items-center gap-1">
                      {(['ALL', 'A1', 'B2', 'C1', 'KARANTINA'] as const).map((z) => (
                        <button
                          key={z}
                          type="button"
                          onClick={() => setShelfZoneFilter(z)}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border cursor-pointer ${
                            shelfZoneFilter === z
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {z === 'ALL' ? 'TÜMÜ' : z}
                        </button>
                      ))}
                    </div>
                  </div>
                  <select
                    value={targetShelf}
                    onChange={(e) => setTargetShelf(e.target.value)}
                    className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-600"
                  >
                    {candidateTargetShelves.length === 0 ? (
                      <option value="">Bu filtrede uygun hedef raf yok</option>
                    ) : (
                      candidateTargetShelves.map((sh) => {
                        const free = getShelfRemainingCapacity(
                          sh.code,
                          products,
                          SHELF_CAPACITY_CARTONS
                        );
                        return (
                          <option key={sh.id} value={sh.code}>
                            {sh.code} ({sh.zone}) — Boş Kapasite: {free}/{SHELF_CAPACITY_CARTONS} Koli
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>
              )}

              {/* Rota / Tahsis Önizleme Kutusu */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-center text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-800">
                  <Layers className="w-4 h-4 text-teal-700" />
                  <span>Saha Uygulama Rotası Önizlemesi</span>
                </div>

                {orderType === 'STOK_ÇIKIŞI' && fefoExitAllocations.length > 0 && (
                  <div className="space-y-1 font-mono text-[11px] text-slate-700">
                    {fefoExitAllocations.map((alloc) => (
                      <div key={alloc.lotNumber} className="flex items-center justify-between">
                        <span>
                          {alloc.sourceShelf} ({alloc.lotNumber})
                        </span>
                        <strong className="text-emerald-800 tabular-nums">
                          {alloc.amount} Koli Çıkış
                        </strong>
                      </div>
                    ))}
                  </div>
                )}

                {(orderType === 'TRANSFER' || orderType === 'STOK_GİRİŞİ') &&
                  shelfDistributionPlan && (
                    <div className="space-y-1 font-mono text-[11px] text-slate-700">
                      {shelfDistributionPlan.steps.map((st) => (
                        <div key={st.shelfCode} className="flex items-center justify-between">
                          <span>
                            {orderType === 'TRANSFER'
                              ? `${activeSourceBatch?.shelfLocation || '?'} -> ${st.shelfCode}`
                              : `MAL-KABUL -> ${st.shelfCode}`}
                          </span>
                          <strong className="text-teal-800 tabular-nums">
                            {st.amount} Koli ({st.newOccupied}/{SHELF_CAPACITY_CARTONS})
                          </strong>
                        </div>
                      ))}
                      {!shelfDistributionPlan.canFitAll && (
                        <span className="text-rose-700 font-sans font-semibold block pt-1">
                          Uyarı: {shelfDistributionPlan.overflowRemaining} Koli için bu ambarda boş raf kapasitesi kalmadı.
                        </span>
                      )}
                    </div>
                  )}
              </div>
            </div>
          )}

          {/* 5. Sorumlu Talimat Notu ve İsteğe Bağlı Termin */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Çalışana İletilecek İş Emri Talimatı
              </label>
              <input
                type="text"
                value={instructionNote}
                onChange={(e) => setInstructionNote(e.target.value)}
                placeholder="Örn: Palet etiketini doğrulayarak B2 serin depo rafına aktarın..."
                className="w-full min-h-11 px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Hedef Tamamlama Zamanı (İsteğe Bağlı)
              </label>
              <input
                type="datetime-local"
                value={dueAtInput}
                onChange={(e) => setDueAtInput(e.target.value)}
                className="w-full min-h-11 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-mono text-slate-900 focus:outline-none focus:border-teal-600"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setIsComposerOpen(false)}
              className="min-h-11 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={assignableWorkers.length === 0 || !selectedProduct}
              className="min-h-11 px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <UserCheck className="w-4 h-4" />
              <span>İş Emrini Oluştur ve Çalışana Ata</span>
            </button>
          </div>
        </form>
      )}

      {/* Filtreleme Çubuğu */}
      <div className="bg-white border border-slate-200 rounded-2xl p-2.5 sm:p-3 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {
                key: 'AKTİF',
                label: `Aktif İş Emirleri (${assignedCount + inProgressCount})`,
              },
              { key: 'TAMAMLANDI', label: `Tamamlananlar (${completedCount})` },
              { key: 'İPTAL_EDİLDİ', label: `İptal Edilenler (${cancelledCount})` },
              { key: 'TÜMÜ', label: `Tümü (${visibleOrders.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer tabular-nums ${
                statusFilter === tab.key
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | WorkOrderType)}
            aria-label="Operasyon tipine göre filtrele"
            className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:border-teal-600"
          >
            <option value="ALL">Tüm Görev Tipleri</option>
            <option value="TRANSFER">Raf / Ambar Transferi</option>
            <option value="STOK_ÇIKIŞI">Stok Çıkışı (FEFO)</option>
            <option value="STOK_GİRİŞİ">Mal Kabul &amp; Yerleştirme</option>
            <option value="SAYIM_KONTROLÜ">Fiziksel Sayım Kontrolü</option>
          </select>

          {canAssign && assignableWorkers.length > 0 && (
            <select
              value={workerFilter}
              onChange={(e) => setWorkerFilter(e.target.value)}
              aria-label="Çalışana göre filtrele"
              className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:border-teal-600"
            >
              <option value="ALL">Tüm Depo Çalışanları</option>
              {assignableWorkers.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.employeeCode})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* İş Emirleri Kuyruğu */}
      {filteredOrders.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center space-y-3 shadow-2xs">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400">
            <ClipboardList className="w-6 h-6" />
          </div>
          <h3 className="text-sm sm:text-base font-bold text-slate-800">
            Bu görünümde kayıtlı iş emri bulunmuyor
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {canAssign
              ? 'Depo çalışanlarına transfer, sevkiyat çıkışı veya sayım görevi atamak için "Yeni İş Emri Ata" butonunu kullanabilirsiniz.'
              : 'Depo Sorumlusu tarafından size yeni bir saha görevi atandığında bu ekranda anında listelenecektir.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredOrders.map((wo) => {
            const typeMeta = WORK_ORDER_TYPE_META[wo.type];
            const prioMeta = PRIORITY_META[wo.priority];
            const statMeta = STATUS_META[wo.status];
            const TypeIcon = typeMeta.icon;
            const isAssignedWorker = wo.assignedToId === currentUser.id;
            const isActive = wo.status === 'ATANDI' || wo.status === 'İŞLEMDE';
            const productObj = products.find((p) => p.id === wo.productId);
            const totalUnits = productObj
              ? cartonsToUnits(wo.amount, productObj.unitsPerCarton)
              : null;
            const hasCountDiscrepancy =
              wo.type === 'SAYIM_KONTROLÜ' &&
              wo.status === 'TAMAMLANDI' &&
              typeof wo.countedQuantity === 'number' &&
              wo.countedQuantity !== wo.amount;

            return (
              <div
                key={wo.id}
                id={`work-order-${wo.id}`}
                className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-2xs space-y-4 transition-all duration-300 ${
                  highlightedId === wo.id
                    ? 'border-teal-600 ring-2 ring-teal-500/50'
                    : isActive && wo.priority === 'ACİL'
                    ? 'border-rose-300 bg-rose-50/15'
                    : wo.status === 'İŞLEMDE'
                    ? 'border-teal-300'
                    : 'border-slate-200'
                }`}
              >
                {/* Üst Bilgi Satırı */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
                      {wo.id}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${typeMeta.badgeClass}`}
                    >
                      <TypeIcon className="w-3.5 h-3.5" />
                      <span>{typeMeta.label}</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${prioMeta.badgeClass}`}
                    >
                      {wo.priority === 'ACİL' && <AlertTriangle className="w-3.5 h-3.5" />}
                      <span>{prioMeta.label}</span>
                    </span>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${statMeta.badgeClass}`}
                  >
                    <span>{statMeta.label}</span>
                  </span>
                </div>

                {/* Rota & Görev Detay Şeridi (Bölünmüş Yapısal Düzen) */}
                <div className="rounded-xl bg-slate-50 border border-slate-200 divide-y md:divide-y-0 md:divide-x divide-slate-200 grid grid-cols-1 md:grid-cols-3">
                  {/* Ürün & Parti */}
                  <div className="p-3.5 space-y-1 text-xs">
                    <div className="flex items-center gap-1.5 text-slate-500 font-semibold">
                      <Package className="w-3.5 h-3.5 text-teal-700" />
                      <span>Ürün &amp; Parti</span>
                    </div>
                    <div className="text-sm font-bold text-slate-900">{wo.productName}</div>
                    <div className="font-mono text-slate-700">
                      SKU: <strong>{wo.productSku}</strong> • Lot: <strong>{wo.lotNumber}</strong>
                    </div>
                    {wo.expiryDate && (
                      <div className="font-mono text-slate-500 flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        <span>SKT: {wo.expiryDate}</span>
                      </div>
                    )}
                  </div>

                  {/* Konum Rotası & Miktar */}
                  <div className="p-3.5 space-y-1 text-xs">
                    <div className="flex items-center gap-1.5 text-slate-500 font-semibold">
                      <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                      <span>Raf Rotası &amp; Miktar</span>
                    </div>
                    <div className="font-mono font-bold text-sm text-teal-800 tabular-nums">
                      {wo.type === 'SAYIM_KONTROLÜ'
                        ? canAssign || wo.status === 'TAMAMLANDI'
                          ? `Sistem Bakiyesi: ${wo.amount} Koli`
                          : 'Fiziksel Koli Sayımı Yapılacak'
                        : `${wo.amount} Koli${
                            totalUnits ? ` (${totalUnits} ${wo.productUnit})` : ''
                          }`}
                    </div>
                    <div className="font-mono text-slate-800 flex flex-wrap items-center gap-1.5">
                      <span>{wo.sourceShelf}</span>
                      {wo.type !== 'SAYIM_KONTROLÜ' && (
                        <>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <strong>{wo.targetShelf}</strong>
                        </>
                      )}
                    </div>
                    {wo.allocations && wo.allocations.length > 1 && (
                      <div className="pt-1 space-y-0.5 font-mono text-[11px] text-slate-600">
                        {wo.allocations.map((a, idx) => (
                          <div key={`${a.lotNumber}-${idx}`}>
                            • {a.sourceShelf} ({a.lotNumber}) -&gt; {a.targetShelf || wo.targetShelf}:{' '}
                            <strong>{a.amount} Koli</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Atama & Zaman Bilgisi */}
                  <div className="p-3.5 space-y-1 text-xs">
                    <div className="flex items-center gap-1.5 text-slate-500 font-semibold">
                      <UserCheck className="w-3.5 h-3.5 text-slate-700" />
                      <span>Görevlendirme</span>
                    </div>
                    <div className="text-slate-900">
                      <span className="text-slate-500">Çalışan: </span>
                      <strong>{wo.assignedToName}</strong>{' '}
                      <span className="font-mono text-slate-600">({wo.assignedToCode})</span>
                    </div>
                    <div className="text-slate-700">
                      <span className="text-slate-500">Atayan: </span>
                      <span className="font-medium">{wo.assignedByName}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                      Atama: {wo.createdAt}
                      {wo.dueAt && (
                        <span className="block text-amber-800 font-semibold">
                          Termin: {wo.dueAt}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Sorumlu Talimatı */}
                {wo.instructionNote && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50/60 border border-amber-200/80 text-xs text-slate-800">
                    <span className="font-bold text-amber-900">Sorumlu Talimatı: </span>
                    <span>{wo.instructionNote}</span>
                  </div>
                )}

                {/* Sayım Kontrolü Sonucu Özeti */}
                {wo.type === 'SAYIM_KONTROLÜ' &&
                  wo.status === 'TAMAMLANDI' &&
                  typeof wo.countedQuantity === 'number' && (
                    <div
                      className={`px-3.5 py-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        hasCountDiscrepancy
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      <div className="space-y-0.5 font-mono tabular-nums">
                        <strong className="font-sans block">
                          {hasCountDiscrepancy
                            ? `Sayım Farkı Tespit Edildi (${
                                wo.countedQuantity - wo.amount > 0 ? '+' : ''
                              }${wo.countedQuantity - wo.amount} Koli)`
                            : 'Sayım Mutabık (Fark Yok)'}
                        </strong>
                        <span>
                          Sistem: {wo.amount} Koli • Sayılan Fiziksel: {wo.countedQuantity} Koli
                        </span>
                      </div>

                      {canAssign &&
                        hasCountDiscrepancy &&
                        productObj &&
                        onOpenCountAdjustment && (
                          <button
                            type="button"
                            onClick={() => onOpenCountAdjustment(productObj, wo.lotNumber)}
                            className="min-h-10 px-3.5 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            Sayım Düzeltme Ekranına Geç
                          </button>
                        )}
                    </div>
                  )}

                {/* Tamamlanma / İptal Özeti */}
                {(wo.status === 'TAMAMLANDI' || wo.status === 'İPTAL_EDİLDİ') && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      wo.status === 'TAMAMLANDI'
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div>
                      <strong className="font-semibold">
                        {wo.status === 'TAMAMLANDI'
                          ? 'Saha Görevi Tamamlandı'
                          : 'İş Emri İptal Edildi'}
                      </strong>
                      {wo.linkedTransactionId && (
                        <span className="ml-2 font-mono text-[11px] bg-white px-2 py-0.5 rounded border border-emerald-200">
                          Hareket: {wo.linkedTransactionId}
                        </span>
                      )}
                      {wo.workerNote && (
                        <span className="block mt-0.5">Açıklama: {wo.workerNote}</span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] tabular-nums shrink-0">
                      {wo.completedAt || wo.cancelledAt || ''}
                    </span>
                  </div>
                )}

                {/* DEPO ÇALIŞANI SAHA AKSİYON KONTROLLERİ */}
                {isAssignedWorker && isActive && (
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      {wo.type === 'SAYIM_KONTROLÜ' && (
                        <input
                          type="number"
                          min={0}
                          value={countedInputs[wo.id] ?? ''}
                          onChange={(e) =>
                            setCountedInputs((prev) => ({
                              ...prev,
                              [wo.id]: e.target.value,
                            }))
                          }
                          placeholder="Rafta sayılan koli adedi..."
                          className="sm:w-56 min-h-11 px-3.5 py-2 rounded-xl bg-amber-50/60 border border-amber-300 text-xs sm:text-sm font-mono font-bold text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-500 focus:outline-none focus:border-amber-600 focus:bg-white"
                        />
                      )}

                      <input
                        type="text"
                        value={workerNotes[wo.id] || ''}
                        onChange={(e) =>
                          setWorkerNotes((prev) => ({ ...prev, [wo.id]: e.target.value }))
                        }
                        placeholder="Saha uygulama notu (isteğe bağlı)..."
                        className="flex-1 min-h-11 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white"
                      />

                      <div className="flex items-center gap-2 shrink-0">
                        {wo.status === 'ATANDI' && (
                          <button
                            type="button"
                            onClick={() => handleWorkerStart(wo)}
                            className="flex-1 sm:flex-none min-h-11 px-4 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-300 text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>İşe Başla</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleWorkerComplete(wo)}
                          className="flex-1 sm:flex-none min-h-11 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            {wo.type === 'SAYIM_KONTROLÜ'
                              ? 'Sayımı Kaydet & Tamamla'
                              : 'Tamamla & Stoğa İşle'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* DEPO SORUMLUSU İPTAL KONTROLÜ */}
                {canAssign && isActive && (
                  <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-slate-500">
                      {wo.startedAt
                        ? `Çalışan sahada işleme başladı: ${wo.startedAt}`
                        : 'Çalışanın görevi teslim alması bekleniyor'}
                    </span>

                    {cancellingOrderId === wo.id ? (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 sm:max-w-md">
                        <input
                          type="text"
                          value={cancelNotes[wo.id] || ''}
                          onChange={(e) =>
                            setCancelNotes((prev) => ({ ...prev, [wo.id]: e.target.value }))
                          }
                          placeholder="İptal gerekçesi..."
                          className="flex-1 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-rose-500"
                        />
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSupervisorCancel(wo)}
                            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                          >
                            İptali Onayla
                          </button>
                          <button
                            type="button"
                            onClick={() => setCancellingOrderId(null)}
                            className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Vazgeç
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCancellingOrderId(wo.id)}
                        className="self-end sm:self-auto px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>İş Emrini İptal Et</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
