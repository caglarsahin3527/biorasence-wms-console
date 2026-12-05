-- =============================================================================
-- CAREUP WMS - HİYERARŞİK ONAY SİSTEMİ MİGRASYON BETİĞİ
-- Mevcut verilerinizi silmeden yalnızca operation_requests tablosunu ve
-- ilgili RLS politikalarını ekler.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.operation_requests (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('STOK_GİRİŞİ', 'STOK_ÇIKIŞI', 'TRANSFER')),
  status TEXT NOT NULL DEFAULT 'BEKLEMEDE' CHECK (status IN ('BEKLEMEDE', 'ONAYLANDI', 'REDDEDİLDİ')),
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
  note TEXT NOT NULL DEFAULT '',
  requested_by_id TEXT NOT NULL,
  requested_by_name TEXT NOT NULL,
  requested_by_code TEXT NOT NULL,
  requested_by_role TEXT NOT NULL CHECK (requested_by_role IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin')),
  reviewed_by_id TEXT,
  reviewed_by_name TEXT,
  reviewed_by_role TEXT CHECK (reviewed_by_role IS NULL OR reviewed_by_role IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin')),
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_operation_requests_status
  ON public.operation_requests(status);

CREATE INDEX IF NOT EXISTS idx_operation_requests_product_lock
  ON public.operation_requests(product_id, type, status);

ALTER TABLE public.operation_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tum_Roller_Okuma_OperationRequests" ON public.operation_requests;
DROP POLICY IF EXISTS "Aktif_Personel_Okuma_OperationRequests" ON public.operation_requests;
CREATE POLICY "Aktif_Personel_Okuma_OperationRequests" ON public.operation_requests
  FOR SELECT TO authenticated
  USING (auth.uid() IS NOT NULL AND public.get_current_user_role() IS NOT NULL);

DROP POLICY IF EXISTS "Personel_Talep_Olusturma" ON public.operation_requests;
CREATE POLICY "Personel_Talep_Olusturma" ON public.operation_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.get_current_user_role() IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin')
    AND requested_by_role = public.get_current_user_role()
    AND requested_by_id = public.get_current_warehouse_user_id()
  );

DROP POLICY IF EXISTS "Sorumlu_Ve_Admin_Talep_Onay_Red" ON public.operation_requests;
CREATE POLICY "Sorumlu_Ve_Admin_Talep_Onay_Red" ON public.operation_requests
  FOR UPDATE TO authenticated
  USING (public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin'))
  WITH CHECK (public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin'));

COMMIT;
