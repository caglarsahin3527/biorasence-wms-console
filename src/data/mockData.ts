export interface Batch {
  batchId: string;
  lotNumber: string;
  expiryDate: string; // YYYY-MM-DD
  quantity: number;
  shelfLocation: string;
  isQuarantine: boolean;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  subtitle: string;
  form: 'Tablet' | 'Softjel' | 'Pastil' | 'Sıvı/Damla';
  unit: 'Kutu' | 'Şişe';
  servingsPerUnit: number; // Kutu/Şişe içi tablet, softjel, pastil veya ölçek/servis sayısı
  unitsPerCarton: number; // 1 Kolideki kutu/şişe adedi
  category: 'Vitamin & Mineral' | 'Omega & Yağ Asitleri' | 'Pastil & Bitkisel' | 'Bağışıklık';
  minCriticalStock: number; // Kritik stok eşiği (KOLİ cinsinden)
  zone: 'A1' | 'B2' | 'C1' | 'KARANTINA';
  storageCondition: string;
  imageUrl?: string;
  batches: Batch[];
}

/**
 * Ürünün formuna göre kutu/şişe içi servis birimini döndürür.
 */
export function getServingLabel(form: Product['form']): string {
  switch (form) {
    case 'Tablet':
      return 'Tablet';
    case 'Softjel':
      return 'Softjel';
    case 'Pastil':
      return 'Pastil';
    case 'Sıvı/Damla':
      return 'Ölçek/Servis';
    default:
      return 'Servis';
  }
}

/**
 * Ürünün toplam stoğunu KOLİ cinsinden döndürür.
 * Ecza deposunda tüm partiler ve stok hareketleri Koli bazında takip edilir.
 */
export function getTotalStockInCartons(product: Pick<Product, 'batches'>): number {
  return product.batches.reduce((sum, b) => sum + b.quantity, 0);
}

/**
 * Ürünün koli bazlı kritik stok eşiğinin altında veya eşit olup olmadığını kontrol eder.
 * Hesaplama doğrudan Koli Stoğu <= Kritik Koli Eşiği olarak yapılır.
 */
export function isProductCriticalStock(product: Pick<Product, 'batches' | 'minCriticalStock'>): boolean {
  const totalCartons = getTotalStockInCartons(product);
  return totalCartons <= (product.minCriticalStock || 0);
}

/**
 * Koli miktarının kutu/şişe karşılığını hesaplar.
 */
export function cartonsToUnits(cartons: number, unitsPerCarton: number): number {
  return cartons * Math.max(1, unitsPerCarton || 1);
}

/**
 * Ürünün kutu içi servis/tablet sayısına göre SKT imha/karantina gün eşiğini hesaplar.
 * Formül: Kutu İçi Servis (Tablet/Ölçek) Sayısı + 30 Gün Güvenlik/Lojistik Marjı.
 * Örn: 30 tablet -> 30 + 30 = 60 gün kala imhaya/karantinaya yönlendirilir.
 * Örn: 60 tablet -> 60 + 30 = 90 gün kala imhaya/karantinaya yönlendirilir.
 */
export function getProductDisposalDays(
  product: Pick<Product, 'servingsPerUnit'>,
  bufferDays: number = 30
): number {
  const servings = Math.max(1, product.servingsPerUnit || 30);
  return servings + Math.max(1, bufferDays);
}

/**
 * Sistem genelinde tutarlı SKT gün hesaplaması için güncel takvim tarihini (YYYY-MM-DD) döndürür.
 */
export function getWarehouseReferenceDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const WAREHOUSE_REFERENCE_DATE = getWarehouseReferenceDate();

export function getDaysUntilExpiry(
  expiryDate: string,
  referenceDate: string = getWarehouseReferenceDate()
): number {
  return Math.ceil(
    (new Date(expiryDate).getTime() - new Date(referenceDate).getTime()) /
      (1000 * 60 * 60 * 24)
  );
}

export type QuarantineCategory =
  | 'EXPIRED'
  | 'SKT_PLUS_30'
  | 'RULE_30_60'
  | 'PHYSICAL_OVER_60';

export interface QuarantineBatchItem {
  product: Product;
  batch: Batch;
  daysRemaining: number;
  minBufferDays: number;
  disposalThresholdDays: number;
  isPhysicallyQuarantined: boolean;
  isRuleTriggered: boolean;
  category: QuarantineCategory;
}

/**
 * Tüm ürün partilerini Admin Karantina Listesi için ayrı kategorilere ayırır:
 * - EXPIRED: SKT'si geçmiş ürünler (daysRemaining <= 0)
 * - SKT_PLUS_30: SKT +30 günlük veriler (0 < daysRemaining <= minBufferDays)
 * - RULE_30_60: SKT +30 ile +60 arasındaki kural mekanizması (minBufferDays < daysRemaining <= 60)
 * - PHYSICAL_OVER_60: 60 günden fazla miadı olup fiziksel karantinada veya yüksek servis eşiğinde olanlar
 */
export function buildQuarantineList(
  products: Product[],
  minBufferDays: number = 30
): QuarantineBatchItem[] {
  const safeBuffer = Math.max(1, minBufferDays || 30);
  const ruleUpperBound = Math.max(60, safeBuffer + 30);
  const items: QuarantineBatchItem[] = [];

  for (const product of products) {
    const disposalThresholdDays = getProductDisposalDays(product, safeBuffer);
    for (const batch of product.batches) {
      if (batch.quantity <= 0) continue;
      const daysRemaining = getDaysUntilExpiry(batch.expiryDate);
      const isPhysicallyQuarantined =
        batch.isQuarantine || batch.shelfLocation.toUpperCase().includes('KARANTINA');
      const isRuleTriggered = daysRemaining <= disposalThresholdDays;

      let category: QuarantineCategory | null = null;
      if (daysRemaining <= 0) {
        category = 'EXPIRED';
      } else if (daysRemaining <= safeBuffer) {
        category = 'SKT_PLUS_30';
      } else if (daysRemaining <= ruleUpperBound) {
        category = 'RULE_30_60';
      } else if (isPhysicallyQuarantined || isRuleTriggered) {
        category = 'PHYSICAL_OVER_60';
      }

      if (category) {
        items.push({
          product,
          batch,
          daysRemaining,
          minBufferDays: safeBuffer,
          disposalThresholdDays,
          isPhysicallyQuarantined,
          isRuleTriggered,
          category,
        });
      }
    }
  }

  return items.sort((a, b) => a.daysRemaining - b.daysRemaining);
}

export type UserRole = 'Depo Çalışanı' | 'Depo Sorumlusu' | 'Admin';

export type OperationRequestType = 'STOK_GİRİŞİ' | 'STOK_ÇIKIŞI' | 'TRANSFER';
export type OperationRequestStatus = 'BEKLEMEDE' | 'ONAYLANDI' | 'REDDEDİLDİ';

export interface OperationAllocation {
  lotNumber: string;
  amount: number;
  sourceShelf: string;
  targetShelf?: string;
  expiryDate?: string;
}

export interface OperationRequest {
  id: string;
  type: OperationRequestType;
  status: OperationRequestStatus;
  productId: string;
  productSku: string;
  productName: string;
  productUnit: string;
  lotNumber: string;
  amount: number;
  sourceShelf: string;
  targetShelf: string;
  expiryDate?: string;
  allocations?: OperationAllocation[];
  note: string;
  requestedById: string;
  requestedByName: string;
  requestedByCode: string;
  requestedByRole: UserRole;
  createdAt: string;
  reviewedById?: string;
  reviewedByName?: string;
  reviewedByRole?: UserRole;
  reviewedAt?: string;
  reviewNote?: string;
}

export type WorkOrderType = 'TRANSFER' | 'STOK_ÇIKIŞI' | 'STOK_GİRİŞİ' | 'SAYIM_KONTROLÜ';
export type WorkOrderPriority = 'NORMAL' | 'YÜKSEK' | 'ACİL';
export type WorkOrderStatus = 'ATANDI' | 'İŞLEMDE' | 'TAMAMLANDI' | 'İPTAL_EDİLDİ';

export interface WorkOrder {
  id: string;
  type: WorkOrderType;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  productId: string;
  productSku: string;
  productName: string;
  productUnit: string;
  lotNumber: string;
  amount: number;
  sourceShelf: string;
  targetShelf: string;
  expiryDate?: string;
  allocations?: OperationAllocation[];
  assignedToId: string;
  assignedToName: string;
  assignedToCode: string;
  assignedToZone: string;
  assignedById: string;
  assignedByName: string;
  assignedByCode: string;
  assignedByRole: UserRole;
  instructionNote: string;
  workerNote?: string;
  countedQuantity?: number;
  linkedTransactionId?: string;
  dueAt?: string;
  startedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  createdAt: string;
}

export interface Transaction {
  id: string;
  timestamp: string;
  type: 'STOK_GİRİŞİ' | 'STOK_ÇIKIŞI' | 'TRANSFER' | 'SAYIM_DÜZELTME' | 'TERS_KAYIT';
  productSku: string;
  productName: string;
  lotNumber: string;
  amount: number;
  unit: string;
  sourceShelf: string;
  targetShelf: string;
  userRole: UserRole;
  performedById?: string;
  performedByName?: string;
  performedByCode?: string;
  requestedById?: string;
  requestedByName?: string;
  requestedByCode?: string;
  requestedByRole?: UserRole;
  note: string;
  isReversed?: boolean;
}

/**
 * Hareket geçmişi görünürlük kuralları:
 * - Admin: Herkesin ve kendisinin tüm hareket kayıtlarını görebilir.
 * - Depo Sorumlusu: Kendi hareketlerini ve depo çalışanlarının hareketlerini görebilir.
 * - Depo Çalışanı: Yalnızca kendi hareketlerini (doğrudan yaptığı veya talebini oluşturduğu) görebilir.
 */
export function canUserViewTransaction(
  trx: Transaction,
  currentUser: WarehouseUser | null
): boolean {
  if (!currentUser) return false;

  if (currentUser.role === 'Admin') {
    return true;
  }

  // Eski (migrasyon öncesi) talep kayıtları için not içerisinden sicil kodu yedek eşleştirmesi
  const requesterCodeMatch = trx.note?.match(/Talep Eden:\s*[^(]+\(([^)]+)\)/i);
  const parsedRequesterCode = requesterCodeMatch?.[1]?.trim();

  const isOwnByPerformed =
    (Boolean(trx.performedById) && trx.performedById === currentUser.id) ||
    (!trx.performedById &&
      Boolean(trx.performedByCode) &&
      trx.performedByCode === currentUser.employeeCode);

  const isOwnByRequested =
    (Boolean(trx.requestedById) && trx.requestedById === currentUser.id) ||
    (!trx.requestedById &&
      Boolean(trx.requestedByCode) &&
      trx.requestedByCode === currentUser.employeeCode) ||
    (!trx.requestedById &&
      Boolean(parsedRequesterCode) &&
      parsedRequesterCode === currentUser.employeeCode);

  if (currentUser.role === 'Depo Çalışanı') {
    return isOwnByPerformed || isOwnByRequested;
  }

  if (currentUser.role === 'Depo Sorumlusu') {
    if (isOwnByPerformed || isOwnByRequested) {
      return true;
    }

    // Depo çalışanlarının hareketleri (doğrudan veya onay talebi kaynaklı)
    if (trx.userRole === 'Depo Çalışanı' || trx.requestedByRole === 'Depo Çalışanı') {
      return true;
    }

    // Migrasyon öncesi talep kayıtları
    if (!trx.requestedByRole && Boolean(parsedRequesterCode)) {
      return true;
    }

    // Migrasyon öncesi performedById olmayan Depo Sorumlusu kayıtları
    if (!trx.performedById && trx.userRole === 'Depo Sorumlusu') {
      return true;
    }

    return false;
  }

  return false;
}

export interface ShelfLocation {
  id: string;
  code: string;
  zone: 'A1' | 'B2' | 'C1' | 'KARANTINA';
  label: string;
  temperatureRule: string;
  isActive: boolean;
}

export const WAREHOUSE_ZONES: Array<'A1' | 'B2' | 'C1'> = ['A1', 'B2', 'C1'];

/** Her rafın sabit maksimum kapasitesi (KOLİ cinsinden) */
export const SHELF_CAPACITY_CARTONS = 20;

export const WAREHOUSE_ZONE_LABELS: Record<ShelfLocation['zone'], string> = {
  A1: 'A1 Ambarı (Ana Depo)',
  B2: 'B2 Ambarı (Serin Depo)',
  C1: 'C1 Ambarı (Pastil & Bitkisel)',
  KARANTINA: 'Merkez Karantina',
};

/** Belirtilen raftaki toplam mevcut koli doluluğunu tüm ürünler üzerinden hesaplar. */
export function getShelfOccupancy(shelfCode: string, products: Product[]): number {
  if (!shelfCode) return 0;
  let total = 0;
  for (const prod of products) {
    for (const batch of prod.batches) {
      if (batch.shelfLocation === shelfCode && batch.quantity > 0) {
        total += batch.quantity;
      }
    }
  }
  return total;
}

/** Belirtilen raftaki kalan boş koli kapasitesini hesaplar. */
export function getShelfRemainingCapacity(
  shelfCode: string,
  products: Product[],
  capacity: number = SHELF_CAPACITY_CARTONS
): number {
  return Math.max(0, capacity - getShelfOccupancy(shelfCode, products));
}

export interface ConsolidationShelfCandidate {
  shelf: ShelfLocation;
  productCartonsOnShelf: number;
  totalOccupied: number;
  remainingCapacity: number;
}

/**
 * Seçili ürünün halihazırda bulunduğu ve boş kapasitesi (< 20 koli) olan rafları bulur.
 * Akıllı konsolidasyon önerisi için kullanılır.
 */
export function findSameProductConsolidationShelves(params: {
  product: Product;
  products: Product[];
  candidateShelves: ShelfLocation[];
  excludeShelfCode?: string;
  capacity?: number;
}): ConsolidationShelfCandidate[] {
  const {
    product,
    products,
    candidateShelves,
    excludeShelfCode,
    capacity = SHELF_CAPACITY_CARTONS,
  } = params;

  const productQtyByShelf = new Map<string, number>();
  for (const b of product.batches) {
    if (b.quantity > 0) {
      productQtyByShelf.set(
        b.shelfLocation,
        (productQtyByShelf.get(b.shelfLocation) || 0) + b.quantity
      );
    }
  }

  const results: ConsolidationShelfCandidate[] = [];
  for (const shelf of candidateShelves) {
    if (excludeShelfCode && shelf.code === excludeShelfCode) continue;
    const productCartonsOnShelf = productQtyByShelf.get(shelf.code) || 0;
    if (productCartonsOnShelf <= 0) continue;

    const totalOccupied = getShelfOccupancy(shelf.code, products);
    const remainingCapacity = Math.max(0, capacity - totalOccupied);
    if (remainingCapacity <= 0) continue;

    results.push({
      shelf,
      productCartonsOnShelf,
      totalOccupied,
      remainingCapacity,
    });
  }

  return results.sort((a, b) => {
    if (b.productCartonsOnShelf !== a.productCartonsOnShelf) {
      return b.productCartonsOnShelf - a.productCartonsOnShelf;
    }
    return b.remainingCapacity - a.remainingCapacity;
  });
}

export interface ShelfPlacementStep {
  shelfCode: string;
  shelfLabel: string;
  zone: ShelfLocation['zone'];
  amount: number;
  currentOccupied: number;
  newOccupied: number;
  reason: 'SELECTED' | 'CONSOLIDATION' | 'NEXT_SHELF';
}

export interface ShelfDistributionPlan {
  canFitAll: boolean;
  requestedAmount: number;
  allocatedTotal: number;
  overflowRemaining: number;
  steps: ShelfPlacementStep[];
}

/**
 * Bir rafın 20 koli kapasitesini aşan giriş/transfer işlemlerinde aynı ambar içindeki
 * uygun sonraki raflara (önce seçili raf, sonra aynı ürünün bulunduğu boşluklu raflar,
 * ardından ambar içindeki sıradaki boş raflar) otomatik dağıtım planı oluşturur.
 */
export function planShelfDistribution(params: {
  amount: number;
  primaryShelfCode: string;
  candidateShelves: ShelfLocation[];
  products: Product[];
  product: Product;
  prioritizeConsolidationFirst?: boolean;
  capacity?: number;
}): ShelfDistributionPlan {
  const {
    amount,
    primaryShelfCode,
    candidateShelves,
    products,
    product,
    prioritizeConsolidationFirst = false,
    capacity = SHELF_CAPACITY_CARTONS,
  } = params;

  const productShelfCodes = new Set(
    product.batches.filter((b) => b.quantity > 0).map((b) => b.shelfLocation)
  );

  const primaryShelf = candidateShelves.find((s) => s.code === primaryShelfCode) || null;
  const otherShelves = candidateShelves.filter((s) => s.code !== primaryShelfCode);

  const sameProductOtherShelves = otherShelves.filter((s) => productShelfCodes.has(s.code));
  const regularOtherShelves = otherShelves.filter((s) => !productShelfCodes.has(s.code));

  const orderedCandidates: Array<{
    shelf: ShelfLocation;
    reason: ShelfPlacementStep['reason'];
  }> = [];

  if (prioritizeConsolidationFirst) {
    for (const s of sameProductOtherShelves) {
      orderedCandidates.push({ shelf: s, reason: 'CONSOLIDATION' });
    }
    if (primaryShelf) {
      orderedCandidates.push({ shelf: primaryShelf, reason: 'SELECTED' });
    }
    for (const s of regularOtherShelves) {
      orderedCandidates.push({ shelf: s, reason: 'NEXT_SHELF' });
    }
  } else {
    if (primaryShelf) {
      orderedCandidates.push({ shelf: primaryShelf, reason: 'SELECTED' });
    }
    for (const s of sameProductOtherShelves) {
      orderedCandidates.push({ shelf: s, reason: 'CONSOLIDATION' });
    }
    for (const s of regularOtherShelves) {
      orderedCandidates.push({ shelf: s, reason: 'NEXT_SHELF' });
    }
  }

  let remaining = Math.max(0, amount);
  const steps: ShelfPlacementStep[] = [];

  for (const candidate of orderedCandidates) {
    if (remaining <= 0) break;
    const currentOccupied = getShelfOccupancy(candidate.shelf.code, products);
    const freeSpace = Math.max(0, capacity - currentOccupied);
    if (freeSpace <= 0) continue;

    const take = Math.min(freeSpace, remaining);
    steps.push({
      shelfCode: candidate.shelf.code,
      shelfLabel: candidate.shelf.label,
      zone: candidate.shelf.zone,
      amount: take,
      currentOccupied,
      newOccupied: currentOccupied + take,
      reason: candidate.reason,
    });
    remaining -= take;
  }

  const allocatedTotal = steps.reduce((sum, st) => sum + st.amount, 0);
  return {
    canFitAll: remaining === 0 && allocatedTotal === amount && amount > 0,
    requestedAmount: amount,
    allocatedTotal,
    overflowRemaining: remaining,
    steps,
  };
}

/**
 * Çoklu rafa bölünmüş yerleştirme planını Supabase'in UNIQUE(product_id, lot_number)
 * kısıtıyla çakışmayacak şekilde benzersiz parti (lot) tahsislerine dönüştürür.
 */
export function buildSplitLotAllocations(params: {
  baseLotNumber: string;
  steps: ShelfPlacementStep[];
  existingBatches: Batch[];
  sourceShelf: string;
  expiryDate?: string;
}): OperationAllocation[] {
  const { baseLotNumber, steps, existingBatches, sourceShelf, expiryDate } = params;
  const cleanBase = baseLotNumber.trim().toUpperCase();
  const usedLots = new Set<string>();

  return steps.map((step, index) => {
    // Eğer bu rafta zaten aynı baseLot varsa üzerine eklenebilir (STOK_GİRİŞİ için)
    const exactMatchOnSameShelf = existingBatches.find(
      (b) => b.lotNumber === cleanBase && b.shelfLocation === step.shelfCode
    );
    const baseExistsElsewhere = existingBatches.some(
      (b) => b.lotNumber === cleanBase && b.shelfLocation !== step.shelfCode && b.quantity > 0
    );

    let candidateLot = cleanBase;
    if (index === 0 && !usedLots.has(cleanBase) && (exactMatchOnSameShelf || !baseExistsElsewhere)) {
      candidateLot = cleanBase;
    } else {
      let suffix = index + 1;
      candidateLot = `${cleanBase}-R${suffix}`;
      while (
        usedLots.has(candidateLot) ||
        existingBatches.some(
          (b) => b.lotNumber === candidateLot && b.shelfLocation !== step.shelfCode && b.quantity > 0
        )
      ) {
        suffix += 1;
        candidateLot = `${cleanBase}-R${suffix}`;
      }
    }

    usedLots.add(candidateLot);
    return {
      lotNumber: candidateLot,
      amount: step.amount,
      sourceShelf,
      targetShelf: step.shelfCode,
      expiryDate,
    };
  });
}

export function isQuarantineShelf(
  shelfOrCode: Pick<ShelfLocation, 'code' | 'zone'> | string | null | undefined
): boolean {
  if (!shelfOrCode) return false;
  if (typeof shelfOrCode === 'string') {
    return shelfOrCode.toUpperCase().includes('KARANTINA');
  }
  return (
    shelfOrCode.zone === 'KARANTINA' ||
    shelfOrCode.code.toUpperCase().includes('KARANTINA')
  );
}

export function resolveShelfZone(
  shelfCode: string | null | undefined,
  shelves: ShelfLocation[],
  fallbackZone: ShelfLocation['zone'] = 'A1'
): ShelfLocation['zone'] {
  if (!shelfCode) return fallbackZone;
  const matched = shelves.find((s) => s.code === shelfCode);
  if (matched) return matched.zone;

  const upper = shelfCode.toUpperCase();
  if (upper.includes('-A1-') || upper.endsWith('-A1') || upper.startsWith('RAF-A1')) return 'A1';
  if (upper.includes('-B2-') || upper.endsWith('-B2') || upper.startsWith('RAF-B2')) return 'B2';
  if (upper.includes('-C1-') || upper.endsWith('-C1') || upper.startsWith('RAF-C1')) return 'C1';
  if (upper.includes('KARANTINA')) return 'KARANTINA';
  return fallbackZone;
}

export interface WarehouseUser {
  id: string;
  name: string;
  employeeCode: string;
  email?: string;
  authUserId?: string;
  role: UserRole;
  assignedZone: string;
  isActive: boolean;
}

export interface SystemRules {
  minExpiryDaysForExit: number;
  enforceFefoPriority: boolean;
  requireCountNote: boolean;
}

export const DEFAULT_SYSTEM_RULES: SystemRules = {
  minExpiryDaysForExit: 30,
  enforceFefoPriority: true,
  requireCountNote: true,
};

export const INITIAL_SYSTEM_RULES: SystemRules = DEFAULT_SYSTEM_RULES;

/**
 * CareUp Mobil Depo Yönetim Sistemi:
 * Kod içerisindeki tüm yapay/hazır veriler kaldırılmıştır.
 * Sistem %100 canlı Supabase PostgreSQL veritabanı ile çalışır.
 */
/**
 * Varsayılan Ambar & Raf Topolojisi:
 * Veritabanında hiç raf tanımı bulunmadığında (ilk kurulumda) A1, B2, C1 ve KARANTINA
 * bölgeleri için standart raf adreslerini otomatik oluşturmak üzere kullanılır.
 */
/**
 * A1, B2 ve C1 ambarlarına ait karantina bölümleri.
 * Mevcut veritabanında eksikse otomatik olarak eklenir.
 */
export const WAREHOUSE_QUARANTINE_SHELVES: ShelfLocation[] = [
  {
    id: 'sh-a1-kar-01',
    code: 'KARANTINA-A1-01',
    zone: 'A1',
    label: 'A1 Ambarı • Karantina Bölümü (İzolasyon & Kontrol)',
    temperatureRule: 'Oda Sıcaklığı İzolasyon (<25°C)',
    isActive: true,
  },
  {
    id: 'sh-b2-kar-01',
    code: 'KARANTINA-B2-01',
    zone: 'B2',
    label: 'B2 Ambarı • Karantina Bölümü (Serin İzolasyon)',
    temperatureRule: 'Serin Depo İzolasyon (15-22°C)',
    isActive: true,
  },
  {
    id: 'sh-c1-kar-01',
    code: 'KARANTINA-C1-01',
    zone: 'C1',
    label: 'C1 Ambarı • Karantina Bölümü (Kuru İzolasyon)',
    temperatureRule: 'Kuru Depo İzolasyon (<25°C, <%60 Nem)',
    isActive: true,
  },
];

export const DEFAULT_SHELVES: ShelfLocation[] = [
  // A1 - Ana Raf (Oda Sıcaklığı)
  {
    id: 'sh-a1-01-01',
    code: 'RAF-A1-01-01',
    zone: 'A1',
    label: 'A1 Koridor • 1. Raf • 1. Göz (Ana Stok)',
    temperatureRule: 'Oda Sıcaklığı (<25°C)',
    isActive: true,
  },
  {
    id: 'sh-a1-01-02',
    code: 'RAF-A1-01-02',
    zone: 'A1',
    label: 'A1 Koridor • 1. Raf • 2. Göz (Ana Stok)',
    temperatureRule: 'Oda Sıcaklığı (<25°C)',
    isActive: true,
  },
  {
    id: 'sh-a1-02-01',
    code: 'RAF-A1-02-01',
    zone: 'A1',
    label: 'A1 Koridor • 2. Raf • 1. Göz (Katı Dozaj Alanı)',
    temperatureRule: 'Oda Sıcaklığı (<25°C)',
    isActive: true,
  },
  {
    id: 'sh-a1-02-02',
    code: 'RAF-A1-02-02',
    zone: 'A1',
    label: 'A1 Koridor • 2. Raf • 2. Göz (Yedek Stok)',
    temperatureRule: 'Oda Sıcaklığı (<25°C)',
    isActive: true,
  },
  // B2 - Serin Depo (İklimlendirmeli)
  {
    id: 'sh-b2-01-01',
    code: 'RAF-B2-01-01',
    zone: 'B2',
    label: 'B2 Serin Depo • 1. Raf • 1. Göz (Omega & Softjel)',
    temperatureRule: 'Serin Depo (15-22°C)',
    isActive: true,
  },
  {
    id: 'sh-b2-01-02',
    code: 'RAF-B2-01-02',
    zone: 'B2',
    label: 'B2 Serin Depo • 1. Raf • 2. Göz (Sıvı & Damla)',
    temperatureRule: 'Serin Depo (15-22°C)',
    isActive: true,
  },
  {
    id: 'sh-b2-02-01',
    code: 'RAF-B2-02-01',
    zone: 'B2',
    label: 'B2 Serin Depo • 2. Raf • 1. Göz (Isıya Duyarlı)',
    temperatureRule: 'Serin Depo (15-22°C)',
    isActive: true,
  },
  // C1 - Pastil & Bitkisel Alanı
  {
    id: 'sh-c1-01-01',
    code: 'RAF-C1-01-01',
    zone: 'C1',
    label: 'C1 Pastil Alanı • 1. Raf • 1. Göz (Pastil & Bitkisel)',
    temperatureRule: 'Kuru Depo (<25°C, <%60 Nem)',
    isActive: true,
  },
  {
    id: 'sh-c1-01-02',
    code: 'RAF-C1-01-02',
    zone: 'C1',
    label: 'C1 Pastil Alanı • 1. Raf • 2. Göz (Bağışıklık Serisi)',
    temperatureRule: 'Kuru Depo (<25°C, <%60 Nem)',
    isActive: true,
  },
  {
    id: 'sh-c1-02-01',
    code: 'RAF-C1-02-01',
    zone: 'C1',
    label: 'C1 Pastil Alanı • 2. Raf • 1. Göz (Hızlı Tüketim)',
    temperatureRule: 'Kuru Depo (<25°C, <%60 Nem)',
    isActive: true,
  },
  // Ambar Bazlı Karantina Bölümleri (A1, B2, C1)
  ...WAREHOUSE_QUARANTINE_SHELVES,
  // KARANTINA - Merkez İzolasyon & Kontrol
  {
    id: 'sh-kar-01',
    code: 'KARANTINA-01',
    zone: 'KARANTINA',
    label: 'Karantina Alanı • 1. Bölüm (Miad & Kalite Kontrol)',
    temperatureRule: 'İzolasyon Alanı (<25°C)',
    isActive: true,
  },
  {
    id: 'sh-kar-02',
    code: 'KARANTINA-02',
    zone: 'KARANTINA',
    label: 'Karantina Alanı • 2. Bölüm (Hasarlı & İade İzolasyon)',
    temperatureRule: 'İzolasyon Alanı (<25°C)',
    isActive: true,
  },
];

export const INITIAL_SHELVES: ShelfLocation[] = DEFAULT_SHELVES;
export const INITIAL_USERS: WarehouseUser[] = [];
export const INITIAL_PRODUCTS: Product[] = [];
export const INITIAL_TRANSACTIONS: Transaction[] = [];
