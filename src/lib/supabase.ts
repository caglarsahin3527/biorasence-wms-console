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
} from '@/data/mockData';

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

/**
 * Supabase'den kimliği doğrulanmış oturum kapsamında depo verilerini çeker.
 * Tüm filtrelemeler PostgreSQL RLS (auth.uid() + rol) tarafından sunucu tarafında zorunlu kılınır.
 */
export async function fetchAllWarehouseData(
  _role?: UserRole,
  _userId?: string
) {
  const client = getSupabaseClient();

  const [productsRes, batchesRes, transactionsRes, shelvesRes, usersRes, rulesRes, requestsRes] =
    await Promise.all([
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

  const users: WarehouseUser[] = (usersRes.data || []).map((u: any) => ({
    id: u.id,
    authUserId: u.auth_user_id,
    name: u.name,
    employeeCode: u.employee_code,
    email: u.email,
    role: u.role,
    assignedZone: u.assigned_zone,
    isActive: u.is_active,
  }));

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

  return {
    products,
    transactions,
    shelves,
    users,
    systemRules,
    operationRequests,
  };
}

/**
 * Supabase'e yeni bir stok hareketi kaydeder.
 * Yeni actor/requester sütunları henüz migre edilmemişse geriye dönük uyumlu kayıt dener.
 */
export async function insertTransactionToSupabase(
  trx: Transaction,
  _role?: UserRole,
  _userId?: string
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

    const extendedPayload = {
      ...basePayload,
      performed_by_id: trx.performedById || null,
      performed_by_name: trx.performedByName || null,
      performed_by_code: trx.performedByCode || null,
      requested_by_id: trx.requestedById || null,
      requested_by_name: trx.requestedByName || null,
      requested_by_code: trx.requestedByCode || null,
      requested_by_role: trx.requestedByRole || null,
    };

    const { error } = await sb.from('transactions').insert(extendedPayload);
    if (!error) {
      return { success: true };
    }

    if (error.code === 'PGRST204' || error.code === '42703' || /column/i.test(error.message || '')) {
      const { error: fallbackError } = await sb.from('transactions').insert(basePayload);
      if (!fallbackError) {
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
 */
export async function insertOperationRequest(
  req: OperationRequest,
  _role?: UserRole
): Promise<{ success: boolean; error?: string }> {
  try {
    const sb = getSupabaseClient();
    const { error } = await sb.from('operation_requests').insert({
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
    });
    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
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
    const { error } = await sb
      .from('operation_requests')
      .update({
        status: updates.status,
        reviewed_by_id: isReopening ? null : updates.reviewedById || null,
        reviewed_by_name: isReopening ? null : updates.reviewedByName || null,
        reviewed_by_role: isReopening ? null : updates.reviewedByRole || null,
        reviewed_at: isReopening ? null : new Date().toISOString(),
        review_note: updates.reviewNote || null,
      })
      .eq('id', reqId);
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
