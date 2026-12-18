import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  Product,
  Batch,
  Transaction,
  ShelfLocation,
  WarehouseUser,
  SystemRules,
  UserRole,
  OperationRequest,
  WorkOrder,
  WorkOrderStatus,
} from '@/data/mockData';
import type { BatchSyncPayload } from '@/lib/networkSync';

/**
 * Ortam değişkenlerinden Supabase yapılandırmasını okur.
 * GÜVENLİK: Kaynak kodda hiçbir URL veya API anahtarı sabit (hardcoded) olarak tutulmaz.
 */
function resolveSupabaseConfig(): { url: string; anonKey: string } {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const anonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();

  if (!url || !anonKey) {
    throw new Error(
      'Supabase yapılandırması eksik. NEXT_PUBLIC_SUPABASE_URL ve NEXT_PUBLIC_SUPABASE_ANON_KEY ortam değişkenlerini (.env.local / Vercel) tanımlayınız.'
    );
  }

  const isAllowedOrigin =
    url.startsWith('https://') ||
    url.startsWith('http://localhost') ||
    url.startsWith('http://127.0.0.1');

  if (!isAllowedOrigin) {
    throw new Error('Geçersiz NEXT_PUBLIC_SUPABASE_URL: HTTPS protokolü zorunludur.');
  }

  return { url, anonKey };
}

let cachedClient: SupabaseClient | null = null;

/**
 * Tekil (singleton) Supabase istemcisini döndürür.
 * GÜVENLİK: Kimlik ve rol doğrulaması manipüle edilebilir özel HTTP başlıklarıyla
 * değil, yalnızca Supabase Auth JWT oturumu (auth.uid()) üzerinden yapılır.
 */
export function getSupabaseClient(
  _role?: UserRole,
  _userId?: string
): SupabaseClient {
  if (!cachedClient) {
    const { url, anonKey } = resolveSupabaseConfig();
    cachedClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedClient;
}

/**
 * Yüklenen ürün görselleri için sıkı MIME tipi ve boyut doğrulaması.
 * SVG (image/svg+xml) XSS riski nedeniyle bilinçli olarak engellenir.
 */
export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function validateImageFile(file: File): { valid: boolean; error?: string } {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type as any)) {
    return {
      valid: false,
      error: 'Yalnızca JPG, PNG veya WEBP formatında görsel yüklenebilir (SVG/HTML engellenir).',
    };
  }
  if (file.size <= 0 || file.size > MAX_IMAGE_SIZE_BYTES) {
    return {
      valid: false,
      error: "Seçilen görsel 5 MB'dan küçük olmalıdır.",
    };
  }
  return { valid: true };
}

/**
 * Personel hesapları için güçlü parola politikası doğrulaması.
 */
export function validateStrongPassword(password: string): { valid: boolean; error?: string } {
  const pw = password.trim();
  if (pw.length < 8) {
    return { valid: false, error: 'Şifre en az 8 karakter uzunluğunda olmalıdır.' };
  }
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw)) {
    return {
      valid: false,
      error: 'Şifre en az 1 büyük harf, 1 küçük harf ve 1 rakam içermelidir.',
    };
  }
  return { valid: true };
}

/**
 * Giriş ekranındaki "Hızlı Seçim" listesi için aktif personel özetini getirir.
 * Önce sıkılaştırılmış RPC (list_quick_login_staff) denenir; henüz migre edilmemişse
 * mevcut tablodan yalnızca aktif personel alanları okunur.
 */
export async function fetchQuickLoginStaff(): Promise<WarehouseUser[]> {
  try {
    const client = getSupabaseClient();
    const { data: rpcData, error: rpcError } = await client.rpc('list_quick_login_staff');

    if (!rpcError && Array.isArray(rpcData)) {
      return rpcData.map((u: any) => ({
        id: u.id,
        name: u.name,
        employeeCode: u.employee_code,
        email: u.email,
        role: u.role as UserRole,
        assignedZone: u.assigned_zone,
        isActive: u.is_active !== false,
      }));
    }

    const { data, error } = await client
      .from('warehouse_users')
      .select('id, name, employee_code, email, role, assigned_zone, is_active')
      .eq('is_active', true)
      .order('created_at', { ascending: true });

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data.map((u: any) => ({
      id: u.id,
      name: u.name,
      employeeCode: u.employee_code,
      email: u.email,
      role: u.role as UserRole,
      assignedZone: u.assigned_zone,
      isActive: u.is_active !== false,
    }));
  } catch {
    return [];
  }
}

/**
 * Sicil kodu ile giriş yapılmak istendiğinde, warehouse_users tablosunu anonim
 * erişime açmadan yalnızca ilgili aktif personelin e-postasını güvenli RPC ile çözer.
 */
export async function resolveLoginEmail(
  identifier: string
): Promise<{ email: string | null; rpcMissing?: boolean }> {
  const cleaned = identifier.trim();
  if (!cleaned) return { email: null };
  if (cleaned.includes('@')) {
    return { email: cleaned.toLowerCase() };
  }

  const client = getSupabaseClient();
  const { data, error } = await client.rpc('resolve_login_email', {
    p_identifier: cleaned.toUpperCase(),
  });

  if (error) {
    const isMissingFn =
      error.code === 'PGRST202' ||
      error.code === '42883' ||
      /resolve_login_email/i.test(error.message || '');
    return { email: null, rpcMissing: isMissingFn };
  }

  return { email: typeof data === 'string' && data.includes('@') ? data.toLowerCase() : null };
}

/**
 * Aktif Supabase Auth JWT oturumunu sunucu tarafında doğrular (getUser) ve
 * veritabanındaki aktif warehouse_users profilini döndürür.
 */
export async function getAuthenticatedWarehouseUser(): Promise<{
  user: WarehouseUser | null;
  inactive?: boolean;
}> {
  const client = getSupabaseClient();
  const { data: authData, error: authError } = await client.auth.getUser();

  if (authError || !authData?.user) {
    return { user: null };
  }

  const authUser = authData.user;

  // 1. Öncelik: auth_user_id ile kesin eşleşme (parametrik, enjeksiyona kapalı)
  let { data: profile } = await client
    .from('warehouse_users')
    .select('id, auth_user_id, name, employee_code, email, role, assigned_zone, is_active')
    .eq('auth_user_id', authUser.id)
    .maybeSingle();

  // 2. Yedek: auth_user_id henüz bağlanmamışsa e-posta ile kesin eşleşme
  if (!profile && authUser.email) {
    const byEmail = await client
      .from('warehouse_users')
      .select('id, auth_user_id, name, employee_code, email, role, assigned_zone, is_active')
      .eq('email', authUser.email.toLowerCase())
      .maybeSingle();
    profile = byEmail.data;
  }

  if (!profile) {
    return { user: null };
  }

  if (!profile.is_active) {
    await client.auth.signOut();
    return { user: null, inactive: true };
  }

  return {
    user: {
      id: profile.id,
      authUserId: profile.auth_user_id || authUser.id,
      name: profile.name,
      employeeCode: profile.employee_code,
      email: profile.email,
      role: profile.role as UserRole,
      assignedZone: profile.assigned_zone,
      isActive: profile.is_active,
    },
  };
}

function formatIsoDisplay(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  try {
    return new Date(iso).toISOString().replace('T', ' ').substring(0, 16);
  } catch {
    return undefined;
  }
}

function mapWorkOrderRow(r: any): WorkOrder {
  return {
    id: r.id,
    type: r.type,
    priority: r.priority || 'NORMAL',
    status: r.status,
    productId: r.product_id,
    productSku: r.product_sku,
    productName: r.product_name,
    productUnit: r.product_unit,
    lotNumber: r.lot_number,
    amount: r.amount,
    sourceShelf: r.source_shelf,
    targetShelf: r.target_shelf,
    expiryDate: r.expiry_date || undefined,
    allocations: Array.isArray(r.allocations) ? r.allocations : undefined,
    assignedToId: r.assigned_to_id,
    assignedToName: r.assigned_to_name,
    assignedToCode: r.assigned_to_code,
    assignedToZone: r.assigned_to_zone || 'Tüm Ambarlar',
    assignedById: r.assigned_by_id,
    assignedByName: r.assigned_by_name,
    assignedByCode: r.assigned_by_code,
    assignedByRole: r.assigned_by_role,
    instructionNote: r.instruction_note || '',
    workerNote: r.worker_note || undefined,
    countedQuantity:
      typeof r.counted_quantity === 'number' ? r.counted_quantity : undefined,
    linkedTransactionId: r.linked_transaction_id || undefined,
    dueAt: formatIsoDisplay(r.due_at),
    startedAt: formatIsoDisplay(r.started_at),
    completedAt: formatIsoDisplay(r.completed_at),
    cancelledAt: formatIsoDisplay(r.cancelled_at),
    createdAt: formatIsoDisplay(r.created_at) || '',
  };
}

/**
 * Depo Sorumlusu veya Admin için iş emri atanabilecek aktif Depo Çalışanı listesini getirir.
 */
export async function fetchAssignableWorkers(): Promise<WarehouseUser[]> {
  try {
    const client = getSupabaseClient();
    const { data: rpcData, error: rpcErr } = await client.rpc(
      'list_assignable_warehouse_workers'
    );
    if (!rpcErr && Array.isArray(rpcData)) {
      return rpcData.map((u: any) => ({
        id: u.id,
        name: u.name,
        employeeCode: u.employee_code,
        role: u.role as UserRole,
        assignedZone: u.assigned_zone || 'Tüm Ambarlar',
        isActive: u.is_active !== false,
      }));
    }

    const staffFallback = await fetchQuickLoginStaff();
    return staffFallback.filter(
      (u) => u.role === 'Depo Çalışanı' && u.isActive !== false
    );
  } catch {
    return [];
  }
}

/**
 * Supabase'den kimliği doğrulanmış oturum kapsamında depo verilerini çeker.
 * Tüm filtrelemeler PostgreSQL RLS (auth.uid() + rol) tarafından sunucu tarafında zorunlu kılınır.
 */
export async function fetchAllWarehouseData(
  _role?: UserRole,
  _userId?: string
) {
  const client = getSupabaseClient();

  const [
    productsRes,
    batchesRes,
    transactionsRes,
    shelvesRes,
    usersRes,
    rulesRes,
    requestsRes,
    workOrdersRes,
  ] = await Promise.all([
    client.from('products').select('*').order('created_at', { ascending: true }),
    client.from('batches').select('*').order('expiry_date', { ascending: true }),
    client.from('transactions').select('*').order('created_at', { ascending: false }),
    client.from('shelf_locations').select('*').order('code', { ascending: true }),
    client
      .from('warehouse_users')
      .select('id, auth_user_id, name, employee_code, email, role, assigned_zone, is_active')
      .order('created_at', { ascending: true }),
    client.from('system_rules').select('*').eq('id', 1).maybeSingle(),
    client.from('operation_requests').select('*').order('created_at', { ascending: false }),
    client.from('work_orders').select('*').order('created_at', { ascending: false }),
  ]);

  if (productsRes.error) throw productsRes.error;
  if (batchesRes.error) throw batchesRes.error;
  if (transactionsRes.error) throw transactionsRes.error;
  if (shelvesRes.error) throw shelvesRes.error;
  if (usersRes.error) throw usersRes.error;

  const batchesByProduct: Record<string, Batch[]> = {};
  (batchesRes.data || []).forEach((b: any) => {
    const mappedBatch: Batch = {
      batchId: b.batch_id,
      lotNumber: b.lot_number,
      expiryDate: b.expiry_date,
      quantity: b.quantity,
      shelfLocation: b.shelf_location,
      isQuarantine: b.is_quarantine,
    };
    if (!batchesByProduct[b.product_id]) {
      batchesByProduct[b.product_id] = [];
    }
    batchesByProduct[b.product_id].push(mappedBatch);
  });

  const products: Product[] = (productsRes.data || []).map((p: any) => ({
    id: p.id,
    sku: p.sku,
    barcode: p.barcode,
    name: p.name,
    subtitle: p.subtitle,
    form: p.form,
    unit: p.unit,
    servingsPerUnit: p.servings_per_unit ?? 30,
    unitsPerCarton: p.units_per_carton,
    category: p.category,
    minCriticalStock: p.min_critical_stock,
    zone: p.zone,
    storageCondition: p.storage_condition,
    imageUrl: p.image_url || undefined,
    batches: batchesByProduct[p.id] || [],
  }));

  const transactions: Transaction[] = (transactionsRes.data || []).map((t: any) => ({
    id: t.id,
    timestamp: t.timestamp,
    type: t.type,
    productSku: t.product_sku,
    productName: t.product_name,
    lotNumber: t.lot_number,
    amount: t.amount,
    unit: t.unit,
    sourceShelf: t.source_shelf,
    targetShelf: t.target_shelf,
    userRole: t.user_role,
    performedById: t.performed_by_id || undefined,
    performedByName: t.performed_by_name || undefined,
    performedByCode: t.performed_by_code || undefined,
    requestedById: t.requested_by_id || undefined,
    requestedByName: t.requested_by_name || undefined,
    requestedByCode: t.requested_by_code || undefined,
    requestedByRole: t.requested_by_role || undefined,
    note: t.note,
    isReversed: t.is_reversed,
  }));

  const shelves: ShelfLocation[] = (shelvesRes.data || []).map((s: any) => ({
    id: s.id,
    code: s.code,
    zone: s.zone,
    label: s.label,
    temperatureRule: s.temperature_rule,
    isActive: s.is_active,
  }));

  let users: WarehouseUser[] = (usersRes.data || []).map((u: any) => ({
    id: u.id,
    authUserId: u.auth_user_id,
    name: u.name,
    employeeCode: u.employee_code,
    email: u.email,
    role: u.role,
    assignedZone: u.assigned_zone,
    isActive: u.is_active,
  }));

  if (
    (_role === 'Depo Sorumlusu' || _role === 'Admin') &&
    !users.some((u) => u.role === 'Depo Çalışanı')
  ) {
    const assignableWorkers = await fetchAssignableWorkers();
    const existingIds = new Set(users.map((u) => u.id));
    for (const worker of assignableWorkers) {
      if (!existingIds.has(worker.id)) {
        users = [...users, worker];
      }
    }
  }

  const systemRules: SystemRules | null = rulesRes.data
    ? {
        minExpiryDaysForExit: rulesRes.data.min_expiry_days_for_exit,
        enforceFefoPriority: rulesRes.data.enforce_fefo_priority,
        requireCountNote: rulesRes.data.require_count_note,
      }
    : null;

  const operationRequests: OperationRequest[] | null = requestsRes.error
    ? null
    : (requestsRes.data || []).map((r: any) => ({
        id: r.id,
        type: r.type,
        status: r.status,
        productId: r.product_id,
        productSku: r.product_sku,
        productName: r.product_name,
        productUnit: r.product_unit,
        lotNumber: r.lot_number,
        amount: r.amount,
        sourceShelf: r.source_shelf,
        targetShelf: r.target_shelf,
        expiryDate: r.expiry_date || undefined,
        allocations: Array.isArray(r.allocations) ? r.allocations : undefined,
        note: r.note || '',
        requestedById: r.requested_by_id,
        requestedByName: r.requested_by_name,
        requestedByCode: r.requested_by_code,
        requestedByRole: r.requested_by_role,
        createdAt: r.created_at
          ? new Date(r.created_at).toISOString().replace('T', ' ').substring(0, 16)
          : '',
        reviewedById: r.reviewed_by_id || undefined,
        reviewedByName: r.reviewed_by_name || undefined,
        reviewedByRole: r.reviewed_by_role || undefined,
        reviewedAt: r.reviewed_at
          ? new Date(r.reviewed_at).toISOString().replace('T', ' ').substring(0, 16)
          : undefined,
        reviewNote: r.review_note || undefined,
      }));

  const workOrders: WorkOrder[] | null = workOrdersRes.error
    ? null
    : (workOrdersRes.data || []).map(mapWorkOrderRow);

  return {
    products,
    transactions,
    shelves,
    users,
    systemRules,
    operationRequests,
    workOrders,
  };
}

/**
 * Supabase'e yeni bir stok hareketi kaydeder.
 * Yeni actor/requester veya client_request_id sütunları henüz migre edilmemişse geriye dönük uyumlu kayıt dener.
 */
export async function insertTransactionToSupabase(
  trx: Transaction,
  _role?: UserRole,
  _userId?: string,
  clientRequestId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const basePayload = {
      id: trx.id,
      timestamp: trx.timestamp,
      type: trx.type,
      product_sku: trx.productSku,
      product_name: trx.productName,
      lot_number: trx.lotNumber,
      amount: trx.amount,
      unit: trx.unit,
      source_shelf: trx.sourceShelf,
      target_shelf: trx.targetShelf,
      user_role: trx.userRole,
      note: trx.note,
      is_reversed: Boolean(trx.isReversed),
    };

    const extendedPayload: Record<string, any> = {
      ...basePayload,
      performed_by_id: trx.performedById || null,
      performed_by_name: trx.performedByName || null,
      performed_by_code: trx.performedByCode || null,
      requested_by_id: trx.requestedById || null,
      requested_by_name: trx.requestedByName || null,
      requested_by_code: trx.requestedByCode || null,
      requested_by_role: trx.requestedByRole || null,
    };

    if (clientRequestId) {
      extendedPayload.client_request_id = clientRequestId;
    }

    const { error } = await sb.from('transactions').insert(extendedPayload);
    if (!error || error.code === '23505') {
      return { success: true };
    }

    if (error.code === 'PGRST204' || error.code === '42703' || /column/i.test(error.message || '')) {
      const { client_request_id: _omitted, ...withoutClientReq } = extendedPayload;
      const { error: withoutClientErr } = await sb.from('transactions').insert(withoutClientReq);
      if (!withoutClientErr || withoutClientErr.code === '23505') {
        return { success: true };
      }

      const { error: fallbackError } = await sb.from('transactions').insert(basePayload);
      if (!fallbackError || fallbackError.code === '23505') {
        return { success: true };
      }
      return { success: false, error: fallbackError.message };
    }

    return { success: false, error: error.message };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Yalnızca operation_requests tablosunu Supabase'den çeker (hafif senkronizasyon için).
 */
export async function fetchOperationRequests(_role?: UserRole): Promise<OperationRequest[] | null> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from('operation_requests')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    return null;
  }

  return (data || []).map((r: any) => ({
    id: r.id,
    type: r.type,
    status: r.status,
    productId: r.product_id,
    productSku: r.product_sku,
    productName: r.product_name,
    productUnit: r.product_unit,
    lotNumber: r.lot_number,
    amount: r.amount,
    sourceShelf: r.source_shelf,
    targetShelf: r.target_shelf,
    expiryDate: r.expiry_date || undefined,
    allocations: Array.isArray(r.allocations) ? r.allocations : undefined,
    note: r.note || '',
    requestedById: r.requested_by_id,
    requestedByName: r.requested_by_name,
    requestedByCode: r.requested_by_code,
    requestedByRole: r.requested_by_role,
    createdAt: r.created_at
      ? new Date(r.created_at).toISOString().replace('T', ' ').substring(0, 16)
      : '',
    reviewedById: r.reviewed_by_id || undefined,
    reviewedByName: r.reviewed_by_name || undefined,
    reviewedByRole: r.reviewed_by_role || undefined,
    reviewedAt: r.reviewed_at
      ? new Date(r.reviewed_at).toISOString().replace('T', ' ').substring(0, 16)
      : undefined,
    reviewNote: r.review_note || undefined,
  }));
}

/**
 * Supabase'e yeni bir hiyerarşik operasyon onay talebi kaydeder.
 * clientRequestId desteğiyle mükerrer kaydı önler; sütun henüz migre edilmemişse geriye dönük uyumlu çalışır.
 */
export async function insertOperationRequest(
  req: OperationRequest,
  _role?: UserRole,
  clientRequestId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const basePayload: Record<string, any> = {
      id: req.id,
      type: req.type,
      status: req.status,
      product_id: req.productId,
      product_sku: req.productSku,
      product_name: req.productName,
      product_unit: req.productUnit,
      lot_number: req.lotNumber,
      amount: req.amount,
      source_shelf: req.sourceShelf,
      target_shelf: req.targetShelf,
      expiry_date: req.expiryDate || null,
      allocations: req.allocations || null,
      note: req.note,
      requested_by_id: req.requestedById,
      requested_by_name: req.requestedByName,
      requested_by_code: req.requestedByCode,
      requested_by_role: req.requestedByRole,
    };

    const payloadWithKey = clientRequestId
      ? { ...basePayload, client_request_id: clientRequestId }
      : basePayload;

    const { error } = await sb.from('operation_requests').insert(payloadWithKey);
    if (!error || error.code === '23505') {
      return { success: true };
    }

    if (
      clientRequestId &&
      (error.code === 'PGRST204' || error.code === '42703' || /client_request_id/i.test(error.message || ''))
    ) {
      const { error: fallbackError } = await sb.from('operation_requests').insert(basePayload);
      if (!fallbackError || fallbackError.code === '23505') {
        return { success: true };
      }
      return { success: false, error: fallbackError.message };
    }

    return { success: false, error: error.message };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Supabase'de bir operasyon talebinin onay/red durumunu günceller.
 */
export async function updateOperationRequestStatus(
  reqId: string,
  updates: {
    status: 'BEKLEMEDE' | 'ONAYLANDI' | 'REDDEDİLDİ';
    reviewedById?: string;
    reviewedByName?: string;
    reviewedByRole?: UserRole;
    reviewNote?: string;
  },
  _role?: UserRole
): Promise<{ success: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const isReopening = updates.status === 'BEKLEMEDE';
    const { data, error } = await sb
      .from('operation_requests')
      .update({
        status: updates.status,
        reviewed_by_id: isReopening ? null : updates.reviewedById || null,
        reviewed_by_name: isReopening ? null : updates.reviewedByName || null,
        reviewed_by_role: isReopening ? null : updates.reviewedByRole || null,
        reviewed_at: isReopening ? null : new Date().toISOString(),
        review_note: updates.reviewNote || null,
      })
      .eq('id', reqId)
      .select('id');
    if (error) {
      return { success: false, error: error.message };
    }
    if (!data || data.length === 0) {
      return {
        success: false,
        error:
          'Talep durumu veritabanında güncellenemedi (aktif oturum yetkisi doğrulanamadı). Lütfen Depo Sorumlusu veya Admin hesabınızla şifreli giriş yapıp tekrar deneyin.',
      };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Yalnızca work_orders tablosunu Supabase'den çeker (canlı görev senkronizasyonu için).
 */
export async function fetchWorkOrders(): Promise<WorkOrder[] | null> {
  try {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('work_orders')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return null;
    }

    return (data || []).map(mapWorkOrderRow);
  } catch {
    return null;
  }
}

/**
 * Supabase'e yeni bir depo iş emri (work_orders) kaydeder.
 * clientRequestId desteğiyle mükerrer kaydı önler; sütun henüz migre edilmemişse geriye dönük uyumlu çalışır.
 */
export async function insertWorkOrder(
  wo: WorkOrder,
  clientRequestId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const basePayload: Record<string, any> = {
      id: wo.id,
      type: wo.type,
      priority: wo.priority,
      status: wo.status,
      product_id: wo.productId,
      product_sku: wo.productSku,
      product_name: wo.productName,
      product_unit: wo.productUnit,
      lot_number: wo.lotNumber,
      amount: wo.amount,
      source_shelf: wo.sourceShelf,
      target_shelf: wo.targetShelf,
      expiry_date: wo.expiryDate || null,
      allocations: wo.allocations || null,
      assigned_to_id: wo.assignedToId,
      assigned_to_name: wo.assignedToName,
      assigned_to_code: wo.assignedToCode,
      assigned_to_zone: wo.assignedToZone,
      assigned_by_id: wo.assignedById,
      assigned_by_name: wo.assignedByName,
      assigned_by_code: wo.assignedByCode,
      assigned_by_role: wo.assignedByRole,
      instruction_note: wo.instructionNote,
      due_at: wo.dueAt ? new Date(wo.dueAt.replace(' ', 'T')).toISOString() : null,
    };

    const payloadWithKey = clientRequestId
      ? { ...basePayload, client_request_id: clientRequestId }
      : basePayload;

    const { error } = await sb.from('work_orders').insert(payloadWithKey);
    if (!error || error.code === '23505') {
      return { success: true };
    }

    if (
      clientRequestId &&
      (error.code === 'PGRST204' || error.code === '42703' || /client_request_id/i.test(error.message || ''))
    ) {
      const { error: fallbackError } = await sb.from('work_orders').insert(basePayload);
      if (!fallbackError || fallbackError.code === '23505') {
        return { success: true };
      }
      return { success: false, error: fallbackError.message };
    }

    return { success: false, error: error.message };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Supabase'de mevcut bir iş emrinin durumunu, saha notunu veya sayım sonucunu günceller.
 */
export async function updateWorkOrderStatus(
  woId: string,
  updates: {
    status: WorkOrderStatus;
    workerNote?: string;
    countedQuantity?: number;
    linkedTransactionId?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const nowIso = new Date().toISOString();
    const payload: Record<string, any> = {
      status: updates.status,
    };

    if (updates.workerNote !== undefined) {
      payload.worker_note = updates.workerNote || null;
    }
    if (updates.countedQuantity !== undefined) {
      payload.counted_quantity = updates.countedQuantity;
    }
    if (updates.linkedTransactionId !== undefined) {
      payload.linked_transaction_id = updates.linkedTransactionId || null;
    }
    if (updates.status === 'İŞLEMDE') {
      payload.started_at = nowIso;
    } else if (updates.status === 'TAMAMLANDI') {
      payload.completed_at = nowIso;
    } else if (updates.status === 'İPTAL_EDİLDİ') {
      payload.cancelled_at = nowIso;
    }

    const { error } = await sb.from('work_orders').update(payload).eq('id', woId);
    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}

/**
 * Admin: Depo Personeli veya Depo Sorumlusu için Supabase Auth log-in hesabı oluşturur.
 */
export async function adminCreateStaffAccount(params: {
  email: string;
  password: string;
  name: string;
  employeeCode: string;
  role: UserRole;
  assignedZone: string;
}) {
  const pwCheck = validateStrongPassword(params.password);
  if (!pwCheck.valid) {
    throw new Error(pwCheck.error);
  }

  const client = getSupabaseClient();
  const { data, error } = await client.rpc('admin_create_staff_account', {
    p_email: params.email.trim().toLowerCase(),
    p_password: params.password.trim(),
    p_name: params.name.trim(),
    p_employee_code: params.employeeCode.trim().toUpperCase(),
    p_role: params.role,
    p_assigned_zone: params.assignedZone.trim(),
  });

  if (error) throw error;
  return data;
}

/**
 * Admin: Personelin log-in şifresini sıfırlar.
 */
export async function adminResetStaffPassword(authUserId: string, newPassword: string) {
  const pwCheck = validateStrongPassword(newPassword);
  if (!pwCheck.valid) {
    throw new Error(pwCheck.error);
  }

  const client = getSupabaseClient();
  const { data, error } = await client.rpc('admin_reset_staff_password', {
    p_auth_user_id: authUserId,
    p_new_password: newPassword.trim(),
  });

  if (error) throw error;
  return data;
}

/**
 * Admin: Personeli ve log-in hesabını siler.
 */
export async function adminDeleteStaff(warehouseUserId: string) {
  const client = getSupabaseClient();
  const { data, error } = await client.rpc('admin_delete_staff', {
    p_warehouse_user_id: warehouseUserId,
  });

  if (error) throw error;
  return data;
}

/**
 * Ürün fotoğrafını sıkı MIME/boyut doğrulamasından geçirerek Supabase Storage 'product-images'
 * bucket'ına yükler. Storage erişimi kısıtlıysa güvenli Data URL yedeği döner.
 */
export async function uploadProductImage(
  file: File,
  _role?: UserRole
): Promise<{ url: string; isStorage: boolean; error?: string }> {
  const validation = validateImageFile(file);
  if (!validation.valid) {
    return { url: '', isStorage: false, error: validation.error };
  }

  const client = getSupabaseClient();
  const safeExt = MIME_TO_EXT[file.type] || 'jpg';
  const uniqueId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
  const filePath = `products/prod_${uniqueId}.${safeExt}`;

  try {
    const { data, error } = await client.storage
      .from('product-images')
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type,
      });

    if (!error && data?.path) {
      const { data: publicData } = client.storage
        .from('product-images')
        .getPublicUrl(data.path);

      if (publicData?.publicUrl) {
        return { url: publicData.publicUrl, isStorage: true };
      }
    }
  } catch {
    // Storage geçici olarak erişilemiyorsa yerel Data URL yedeğine düşülür
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!/^data:image\/(jpeg|png|webp);base64,/i.test(result)) {
        resolve({ url: '', isStorage: false, error: 'Desteklenmeyen görsel verisi.' });
        return;
      }
      resolve({ url: result, isStorage: false });
    };
    reader.onerror = () => {
      resolve({ url: '', isStorage: false, error: 'Fotoğraf okunamadı.' });
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Veritabanı bağlantısının canlı olup olmadığını hafif sağlık kontrolü RPC'si ile test eder.
 */
export async function pingSupabaseHealth(): Promise<{ ok: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const { error } = await sb.rpc('ping_warehouse_health');
    if (!error) {
      return { ok: true };
    }

    const isMissingFn =
      error.code === 'PGRST202' ||
      error.code === '42883' ||
      /ping_warehouse_health/i.test(error.message || '');

    if (isMissingFn) {
      const fallback = await sb.from('system_rules').select('id').limit(1);
      if (!fallback.error) {
        return { ok: true };
      }
      return { ok: false, error: fallback.error.message };
    }

    return { ok: false, error: error.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Stok partileri + hareket kayıtları (+ varsa ters kayıt işaretlemesi) işlemini tek ACID RPC
 * içinde idempotent olarak senkronize eder. RPC henüz kurulmamışsa mevcut tablo yazma
 * yöntemine geri düşer ve hataları sessizce yutmadan üst katmana iletir.
 */
export async function syncStockOperationAtomic(params: {
  clientRequestId: string;
  batches: BatchSyncPayload[];
  transactions: Transaction[];
  reverseTransactionId?: string;
}): Promise<{ success: boolean; alreadyProcessed?: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const { data, error } = await sb.rpc('sync_stock_operation_atomic', {
      p_client_request_id: params.clientRequestId,
      p_batches: params.batches,
      p_transactions: params.transactions,
      p_reverse_transaction_id: params.reverseTransactionId || null,
    });

    if (!error) {
      return {
        success: true,
        alreadyProcessed: Boolean((data as any)?.already_processed),
      };
    }

    const isMissingRpc =
      error.code === 'PGRST202' ||
      error.code === '42883' ||
      /sync_stock_operation_atomic/i.test(error.message || '');

    if (!isMissingRpc) {
      return { success: false, error: error.message };
    }

    // Geriye dönük uyumluluk: RPC henüz Supabase'e yüklenmemişse iyimser kilitli tablo yazma sırasını uygula
    for (const batch of params.batches) {
      if (typeof batch.expectedQuantity === 'number') {
        const { data: updatedRows, error: updErr } = await sb
          .from('batches')
          .update({
            expiry_date: batch.expiryDate,
            quantity: batch.quantity,
            shelf_location: batch.shelfLocation,
            is_quarantine: batch.isQuarantine,
          })
          .eq('product_id', batch.productId)
          .eq('lot_number', batch.lotNumber)
          .eq('quantity', batch.expectedQuantity)
          .select('batch_id');

        if (updErr) {
          return { success: false, error: updErr.message };
        }
        if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
          return {
            success: false,
            error: `Eşzamanlılık Çakışması (Lost Update): ${batch.lotNumber} partisi başka bir kullanıcı tarafından değiştirilmiş (Beklenen stok: ${batch.expectedQuantity}). Lütfen sayfayı yenileyip tekrar deneyin.`,
          };
        }
      } else {
        const { error: batchErr } = await sb.from('batches').upsert(
          {
            batch_id: batch.batchId,
            product_id: batch.productId,
            lot_number: batch.lotNumber,
            expiry_date: batch.expiryDate,
            quantity: batch.quantity,
            shelf_location: batch.shelfLocation,
            is_quarantine: batch.isQuarantine,
          },
          { onConflict: 'product_id,lot_number' }
        );
        if (batchErr) {
          return { success: false, error: batchErr.message };
        }
      }
    }

    if (params.reverseTransactionId) {
      const { error: revErr } = await sb
        .from('transactions')
        .update({ is_reversed: true })
        .eq('id', params.reverseTransactionId);
      if (revErr) {
        return { success: false, error: revErr.message };
      }
    }

    for (const trx of params.transactions) {
      const trxRes = await insertTransactionToSupabase(
        trx,
        trx.userRole,
        trx.performedById,
        params.clientRequestId
      );
      if (!trxRes.success) {
        return { success: false, error: trxRes.error || 'Hareket kaydı yazılamadı.' };
      }
    }

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  }
}
