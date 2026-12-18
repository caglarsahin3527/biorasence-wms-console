import {
  OperationRequest,
  Transaction,
  UserRole,
  WorkOrder,
  WorkOrderStatus,
} from '@/data/mockData';

export type NetworkSimulationMode =
  | 'NORMAL'
  | 'SLOW_SERVER'
  | 'DROP_ON_SAVE'
  | 'OFFLINE';

export type OutboxItemStatus = 'PENDING' | 'SYNCING' | 'FAILED_CONFLICT';

export interface BatchSyncPayload {
  batchId: string;
  productId: string;
  lotNumber: string;
  expiryDate: string;
  quantity: number;
  expectedQuantity?: number | null;
  shelfLocation: string;
  isQuarantine: boolean;
}

export type DurableOperationPayload =
  | {
      kind: 'STOCK_OPERATION';
      batches: BatchSyncPayload[];
      transactions: Transaction[];
      reverseTransactionId?: string;
      reopenRequest?: {
        requestId: string;
        reviewNote: string;
        role: UserRole;
      };
    }
  | {
      kind: 'OPERATION_REQUEST_CREATE';
      request: OperationRequest;
      role: UserRole;
    }
  | {
      kind: 'OPERATION_REQUEST_UPDATE';
      requestId: string;
      updates: {
        status: 'BEKLEMEDE' | 'ONAYLANDI' | 'REDDEDİLDİ';
        reviewedById?: string;
        reviewedByName?: string;
        reviewedByRole?: UserRole;
        reviewNote?: string;
      };
      role: UserRole;
      rejectionLog?: Transaction;
    }
  | {
      kind: 'WORK_ORDER_CREATE';
      workOrder: WorkOrder;
    }
  | {
      kind: 'WORK_ORDER_UPDATE';
      workOrderId: string;
      updates: {
        status: WorkOrderStatus;
        workerNote?: string;
        countedQuantity?: number;
        linkedTransactionId?: string;
      };
    };

export interface OutboxItem {
  id: string;
  ownerUserId: string;
  type: DurableOperationPayload['kind'];
  label: string;
  payload: DurableOperationPayload;
  relatedTransactionIds?: string[];
  status: OutboxItemStatus;
  attempts: number;
  createdAt: string;
  lastAttemptAt?: string;
  nextRetryAt?: number;
  lastError?: string;
}

export class NetworkTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkTransientError';
  }
}

const OUTBOX_STORAGE_KEY = 'careup_sync_outbox_v1';

/**
 * Mükerrer kaydı engellemek için her işlemde benzersiz istemci istek kimliği (UUID) üretir.
 */
export function generateClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `req-${crypto.randomUUID()}`;
  }
  return `req-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
}

/**
 * Tüm kullanıcıların kalıcı Outbox kayıtlarını localStorage'dan güvenli okur.
 */
export function loadAllOutboxItems(): OutboxItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: OutboxItem) => ({
      ...item,
      // Sayfa yeniden açıldığında yarım kalmış SYNCING durumunu tekrar gönderilebilir PENDING'e çevir
      status: item.status === 'SYNCING' ? 'PENDING' : item.status,
    }));
  } catch {
    return [];
  }
}

/**
 * Aktif kullanıcıya ait kalıcı Outbox kayıtlarını yükler.
 */
export function loadOutboxFromStorage(ownerUserId?: string): OutboxItem[] {
  if (!ownerUserId) return [];
  return loadAllOutboxItems().filter((item) => item.ownerUserId === ownerUserId);
}

/**
 * Aktif kullanıcının Outbox listesini diğer kullanıcıların kayıtlarını ezmeden localStorage'a kaydeder.
 */
export function saveOutboxForUser(ownerUserId: string, userItems: OutboxItem[]): void {
  if (typeof window === 'undefined' || !ownerUserId) return;
  try {
    const others = loadAllOutboxItems().filter((item) => item.ownerUserId !== ownerUserId);
    const merged = [...others, ...userItems];
    if (merged.length === 0) {
      window.localStorage.removeItem(OUTBOX_STORAGE_KEY);
    } else {
      window.localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(merged));
    }
  } catch (err) {
    console.warn('Outbox localStorage save warning:', err);
  }
}

/**
 * İstekleri zaman aşımı, yavaş yanıt algılama ve ağ simülasyonu ile çalıştırır.
 */
export async function withNetworkTimeout<T>(
  task: () => Promise<T>,
  options: {
    slowThresholdMs?: number;
    timeoutMs?: number;
    onSlow?: () => void;
    simulationMode?: NetworkSimulationMode;
  } = {}
): Promise<T> {
  const {
    slowThresholdMs = 2000,
    timeoutMs = 8500,
    onSlow,
    simulationMode = 'NORMAL',
  } = options;

  if (simulationMode === 'OFFLINE') {
    throw new NetworkTransientError(
      'Cihaz çevrimdışı modda. İşlem yerel kuyrukta güvenle saklandı.'
    );
  }

  if (simulationMode === 'DROP_ON_SAVE') {
    const slowTimer = setTimeout(() => {
      onSlow?.();
    }, Math.min(1500, slowThresholdMs));
    try {
      await new Promise((resolve) => setTimeout(resolve, 2400));
    } finally {
      clearTimeout(slowTimer);
    }
    throw new NetworkTransientError(
      'Kayıt sırasında internet bağlantısı kesildi (Simülasyon). İşlem yerel kuyruğa alındı.'
    );
  }

  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

  const runner = (async () => {
    if (simulationMode === 'SLOW_SERVER') {
      await new Promise((resolve) => setTimeout(resolve, 3200));
    }
    return await task();
  })();

  try {
    slowTimer = setTimeout(() => {
      onSlow?.();
    }, slowThresholdMs);

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutTimer = setTimeout(() => {
        reject(
          new NetworkTransientError(
            `Sunucu yanıt süresi zaman aşımına uğradı (${Math.round(timeoutMs / 1000)} sn). İşlem kuyruğa alındı.`
          )
        );
      }, timeoutMs);
    });

    return await Promise.race([runner, timeoutPromise]);
  } finally {
    if (slowTimer) clearTimeout(slowTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
  }
}

/**
 * Hatanın geçici ağ/gecikme kaynaklı mı yoksa veri/yetki çakışması mı olduğunu sınıflandırır.
 */
export function classifySyncError(errorMessage?: string): 'TRANSIENT' | 'CONFLICT' {
  const msg = (errorMessage || '').toLowerCase();
  if (!msg) return 'TRANSIENT';

  const transientPatterns = [
    'failed to fetch',
    'load failed',
    'networkerror',
    'network request failed',
    'fetch',
    'timeout',
    'timed out',
    'zaman aşımı',
    'bağlantı kesildi',
    'çevrimdışı',
    'offline',
    'abort',
    'econnreset',
    'econnrefused',
    '502',
    '503',
    '504',
    'gateway',
    'temporarily unavailable',
    'rate limit',
  ];

  if (transientPatterns.some((pattern) => msg.includes(pattern))) {
    return 'TRANSIENT';
  }

  return 'CONFLICT';
}

/**
 * Üstel geri çekilme (Exponential Backoff) ile bir sonraki otomatik deneme zamanını hesaplar.
 */
export function computeNextRetryTimestamp(attempts: number): number {
  const delayMs = Math.min(30000, 2000 * Math.pow(2, Math.max(0, attempts - 1)));
  return Date.now() + delayMs;
}
