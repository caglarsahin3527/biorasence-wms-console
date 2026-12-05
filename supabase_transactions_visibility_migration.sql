-- =============================================================================
-- CAREUP WMS - HAREKET GEÇMİŞİ ROL BAZLI GÖRÜNÜRLÜK MİGRASYON BETİĞİ
-- Mevcut verilerinizi silmeden public.transactions tablosuna işlemi yapan /
-- talep eden kullanıcı sütunlarını ekler ve rol bazlı SELECT (RLS) politikasını
-- günceller:
--   • Depo Çalışanı  : Sadece kendi hareketlerini görebilir.
--   • Depo Sorumlusu : Kendi hareketlerini ve depo çalışanlarının hareketlerini görebilir.
--   • Admin          : Herkesin ve kendisinin tüm hareket kayıtlarını görebilir.
-- =============================================================================

BEGIN;

-- 1. transactions tablosuna kullanıcı izleme sütunlarını ekle
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS performed_by_id TEXT,
  ADD COLUMN IF NOT EXISTS performed_by_name TEXT,
  ADD COLUMN IF NOT EXISTS performed_by_code TEXT,
  ADD COLUMN IF NOT EXISTS requested_by_id TEXT,
  ADD COLUMN IF NOT EXISTS requested_by_name TEXT,
  ADD COLUMN IF NOT EXISTS requested_by_code TEXT,
  ADD COLUMN IF NOT EXISTS requested_by_role TEXT;

-- requested_by_role için rol kısıtını güvenli şekilde ekle
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'transactions_requested_by_role_check'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_requested_by_role_check
      CHECK (
        requested_by_role IS NULL
        OR requested_by_role IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin')
      );
  END IF;
END $$;

-- Sorgu ve RLS performansı için indeksler
CREATE INDEX IF NOT EXISTS idx_transactions_performed_by_id
  ON public.transactions(performed_by_id);

CREATE INDEX IF NOT EXISTS idx_transactions_requested_by_id
  ON public.transactions(requested_by_id);

CREATE INDEX IF NOT EXISTS idx_transactions_user_role
  ON public.transactions(user_role);

CREATE INDEX IF NOT EXISTS idx_transactions_requested_by_role
  ON public.transactions(requested_by_role);

-- 2. Mevcut talep kaynaklı hareket kayıtlarını operation_requests üzerinden geriye dönük eşle
UPDATE public.transactions t
SET
  requested_by_id = COALESCE(t.requested_by_id, r.requested_by_id),
  requested_by_name = COALESCE(t.requested_by_name, r.requested_by_name),
  requested_by_code = COALESCE(t.requested_by_code, r.requested_by_code),
  requested_by_role = COALESCE(t.requested_by_role, r.requested_by_role),
  performed_by_id = COALESCE(t.performed_by_id, r.reviewed_by_id),
  performed_by_name = COALESCE(t.performed_by_name, r.reviewed_by_name)
FROM public.operation_requests r
WHERE t.note LIKE '%[Talep #' || r.id || '%'
  AND (t.requested_by_id IS NULL OR t.performed_by_id IS NULL);

-- 3. Aktif kullanıcının warehouse_users.id bilgisini yalnızca auth.uid() üzerinden çözen yardımcı fonksiyon
CREATE OR REPLACE FUNCTION public.get_current_warehouse_user_id()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_id TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_user_id
  FROM public.warehouse_users
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  RETURN v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_current_warehouse_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_current_warehouse_user_id() TO authenticated;

-- 4. transactions tablosu için rol bazlı SELECT (RLS) politikasını güncelle
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tum_Roller_Okuma_Transactions" ON public.transactions;
DROP POLICY IF EXISTS "Rol_Bazli_Okuma_Transactions" ON public.transactions;

CREATE POLICY "Rol_Bazli_Okuma_Transactions" ON public.transactions
  FOR SELECT TO authenticated USING (
    -- Admin: herkesin ve kendisinin hareket geçmişindeki kayıtları görebilir
    public.get_current_user_role() = 'Admin'
    OR
    -- Depo Sorumlusu: kendi hareketlerini ve depo çalışanlarının hareketlerini görebilir
    (
      public.get_current_user_role() = 'Depo Sorumlusu'
      AND (
        (
          public.get_current_warehouse_user_id() IS NOT NULL
          AND (
            performed_by_id = public.get_current_warehouse_user_id()
            OR requested_by_id = public.get_current_warehouse_user_id()
          )
        )
        OR user_role = 'Depo Çalışanı'
        OR requested_by_role = 'Depo Çalışanı'
        OR (performed_by_id IS NULL AND user_role = 'Depo Sorumlusu')
      )
    )
    OR
    -- Depo Çalışanı: sadece kendi hareketlerini görebilir
    (
      public.get_current_user_role() = 'Depo Çalışanı'
      AND public.get_current_warehouse_user_id() IS NOT NULL
      AND (
        performed_by_id = public.get_current_warehouse_user_id()
        OR requested_by_id = public.get_current_warehouse_user_id()
      )
    )
  );

COMMIT;
