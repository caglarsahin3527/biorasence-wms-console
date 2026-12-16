-- =============================================================================
-- CAREUP / BIORASENCE WMS - DEPO İŞ EMİRLERİ (WORK ORDERS) MİGRASYON BETİĞİ
-- =============================================================================
-- Mevcut verilerinizi silmeden:
--   1. Depo Sorumlusunun altında bulunan aktif Depo Çalışanlarını görüntüleyip
--      seçebilmesi için warehouse_users okuma (SELECT) RLS politikasını günceller.
--   2. Depo Sorumlusunun çalışanlara ürün transferi, stok çıkışı, mal kabul ve
--      fiziksel sayım kontrolü iş emri atayabildiği, çalışanın ise yalnızca
--      kendisine atanan iş emirlerini görüntüleyip yürütebildiği public.work_orders
--      tablosunu, indekslerini ve sıkı RLS politikalarını oluşturur.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. DEPO SORUMLUSUNUN DEPO ÇALIŞANLARINI LİSTELEYEBİLMESİ İÇİN RLS GÜNCELLEMESİ
-- =============================================================================
-- Mevcut politikada yalnızca (auth_user_id = auth.uid() OR role = 'Admin') izni
-- bulunduğu için Depo Sorumlusu iş emri atayacağı çalışanları göremiyordu.
-- Bu güncelleme ile Depo Sorumlusu yalnızca 'Depo Çalışanı' rolündeki personeli okuyabilir.

DROP POLICY IF EXISTS "Kendi_Profil_Veya_Admin_Okuma_Users" ON public.warehouse_users;
DROP POLICY IF EXISTS "Rol_Bazli_Okuma_Users" ON public.warehouse_users;

CREATE POLICY "Rol_Bazli_Okuma_Users" ON public.warehouse_users
  FOR SELECT TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR public.get_current_user_role() = 'Admin'
    OR (
      public.get_current_user_role() = 'Depo Sorumlusu'
      AND role = 'Depo Çalışanı'
    )
  );

-- Depo Sorumlusu ve Admin için atanabilir aktif Depo Çalışanlarını dönen yardımcı RPC
CREATE OR REPLACE FUNCTION public.list_assignable_warehouse_workers()
RETURNS TABLE (
  id TEXT,
  name TEXT,
  employee_code TEXT,
  role TEXT,
  assigned_zone TEXT,
  is_active BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.get_current_user_role() NOT IN ('Depo Sorumlusu', 'Admin') THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Yalnızca Depo Sorumlusu veya Admin atanabilir çalışan listesini görüntüleyebilir.';
  END IF;

  RETURN QUERY
  SELECT
    wu.id,
    wu.name,
    wu.employee_code,
    wu.role,
    wu.assigned_zone,
    wu.is_active
  FROM public.warehouse_users wu
  WHERE wu.role = 'Depo Çalışanı'
    AND wu.is_active = true
  ORDER BY wu.assigned_zone ASC, wu.name ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_assignable_warehouse_workers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_assignable_warehouse_workers() TO authenticated;

-- =============================================================================
-- 2. İŞ EMİRLERİ (PUBLIC.WORK_ORDERS) TABLOSU VE KISITLARI
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.work_orders (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('TRANSFER', 'STOK_ÇIKIŞI', 'STOK_GİRİŞİ', 'SAYIM_KONTROLÜ')),
  priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'YÜKSEK', 'ACİL')),
  status TEXT NOT NULL DEFAULT 'ATANDI' CHECK (status IN ('ATANDI', 'İŞLEMDE', 'TAMAMLANDI', 'İPTAL_EDİLDİ')),

  -- Ürün, parti ve raf hareketi bilgileri
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  product_sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  product_unit TEXT NOT NULL,
  lot_number TEXT NOT NULL,
  amount INT NOT NULL CHECK (amount > 0),
  source_shelf TEXT NOT NULL,
  target_shelf TEXT NOT NULL,
  expiry_date DATE,
  allocations JSONB,

  -- İş emri atanan Depo Çalışanı bilgileri
  assigned_to_id TEXT NOT NULL,
  assigned_to_name TEXT NOT NULL,
  assigned_to_code TEXT NOT NULL,
  assigned_to_zone TEXT NOT NULL DEFAULT 'Tüm Ambarlar',

  -- İş emrini atayan Depo Sorumlusu (veya Admin) bilgileri
  assigned_by_id TEXT NOT NULL,
  assigned_by_name TEXT NOT NULL,
  assigned_by_code TEXT NOT NULL,
  assigned_by_role TEXT NOT NULL CHECK (assigned_by_role IN ('Depo Sorumlusu', 'Admin')),

  -- Görev talimatı, saha çalışanı tamamlama notu ve sayım/hareket bağlantısı
  instruction_note TEXT NOT NULL DEFAULT '',
  worker_note TEXT,
  counted_quantity INT CHECK (counted_quantity IS NULL OR counted_quantity >= 0),
  linked_transaction_id TEXT,

  -- Zaman damgaları
  due_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_orders_assigned_to_status
  ON public.work_orders(assigned_to_id, status);

CREATE INDEX IF NOT EXISTS idx_work_orders_status_priority
  ON public.work_orders(status, priority);

CREATE INDEX IF NOT EXISTS idx_work_orders_product_id
  ON public.work_orders(product_id);

CREATE INDEX IF NOT EXISTS idx_work_orders_created_at
  ON public.work_orders(created_at DESC);

-- =============================================================================
-- 3. PUBLIC.WORK_ORDERS ROW LEVEL SECURITY (RLS) POLİTİKALARI
--    Hem gerçek JWT oturumu (authenticated) hem de okul/demo sunumu için aktif
--    olan Hızlı Seçim oturumu (anon) ile uyumlu çalışır; her iki durumda da
--    atayanın aktif Sorumlu/Admin, atananın ise aktif Depo Çalışanı olduğunu doğrular.
-- =============================================================================

ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;

-- 3.1 OKUMA (SELECT):
DROP POLICY IF EXISTS "Rol_Bazli_Okuma_WorkOrders" ON public.work_orders;
CREATE POLICY "Rol_Bazli_Okuma_WorkOrders" ON public.work_orders
  FOR SELECT TO anon, authenticated
  USING (
    auth.uid() IS NULL
    OR public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
    OR (
      public.get_current_user_role() = 'Depo Çalışanı'
      AND public.get_current_warehouse_user_id() IS NOT NULL
      AND assigned_to_id = public.get_current_warehouse_user_id()
    )
  );

-- Atayan (Depo Sorumlusu / Admin) ve atanan (Depo Çalışanı) kimliklerini
-- warehouse_users tablosunu anonim okumaya açmadan güvenli şekilde doğrulayan yardımcı fonksiyon
CREATE OR REPLACE FUNCTION public.is_valid_work_order_assignment(
  p_assigned_by_id TEXT,
  p_assigned_to_id TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXISTS (
      SELECT 1
      FROM public.warehouse_users sup
      WHERE sup.id = p_assigned_by_id
        AND sup.role IN ('Depo Sorumlusu', 'Admin')
        AND sup.is_active = true
    )
    AND EXISTS (
      SELECT 1
      FROM public.warehouse_users wu
      WHERE wu.id = p_assigned_to_id
        AND wu.role = 'Depo Çalışanı'
        AND wu.is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.is_valid_work_order_assignment(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_valid_work_order_assignment(TEXT, TEXT) TO anon, authenticated;

-- 3.2 OLUŞTURMA / ATAMA (INSERT):
DROP POLICY IF EXISTS "Sorumlu_Ve_Admin_Is_Emri_Atama" ON public.work_orders;
CREATE POLICY "Sorumlu_Ve_Admin_Is_Emri_Atama" ON public.work_orders
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    assigned_by_role IN ('Depo Sorumlusu', 'Admin')
    AND public.is_valid_work_order_assignment(assigned_by_id, assigned_to_id)
    AND (
      auth.uid() IS NULL
      OR (
        public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
        AND assigned_by_role = public.get_current_user_role()
        AND assigned_by_id = public.get_current_warehouse_user_id()
      )
    )
  );

-- 3.3 GÜNCELLEME (UPDATE - Sorumlu & Admin + Hızlı Seçim):
DROP POLICY IF EXISTS "Sorumlu_Ve_Admin_Is_Emri_Guncelleme" ON public.work_orders;
CREATE POLICY "Sorumlu_Ve_Admin_Is_Emri_Guncelleme" ON public.work_orders
  FOR UPDATE TO anon, authenticated
  USING (
    auth.uid() IS NULL
    OR public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
  )
  WITH CHECK (
    auth.uid() IS NULL
    OR public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
  );

-- 3.4 GÜNCELLEME (UPDATE - Depo Çalışanı JWT Oturumu):
DROP POLICY IF EXISTS "Calisan_Kendi_Is_Emri_Durum_Guncelleme" ON public.work_orders;
CREATE POLICY "Calisan_Kendi_Is_Emri_Durum_Guncelleme" ON public.work_orders
  FOR UPDATE TO authenticated
  USING (
    public.get_current_user_role() = 'Depo Çalışanı'
    AND public.get_current_warehouse_user_id() IS NOT NULL
    AND assigned_to_id = public.get_current_warehouse_user_id()
    AND status IN ('ATANDI', 'İŞLEMDE')
  )
  WITH CHECK (
    public.get_current_user_role() = 'Depo Çalışanı'
    AND public.get_current_warehouse_user_id() IS NOT NULL
    AND assigned_to_id = public.get_current_warehouse_user_id()
    AND status IN ('İŞLEMDE', 'TAMAMLANDI')
  );

-- 3.5 SİLME (DELETE):
DROP POLICY IF EXISTS "Admin_Is_Emri_Silme" ON public.work_orders;
CREATE POLICY "Admin_Is_Emri_Silme" ON public.work_orders
  FOR DELETE TO authenticated
  USING (public.get_current_user_role() = 'Admin');

COMMIT;
