-- =============================================================================
-- CAREUP / BIORASENCE WMS - 5 KRİTİK GÜVENLİK & VERİ TUTARLILIĞI DÜZELTMESİ
-- =============================================================================
-- Mevcut verilerinizi, tablolarınızı ve kayıtlarınızı KESİNLİKLE SİLMEZ.
-- %100 eklemeli (additive) ve tekrar çalıştırılabilir (idempotent) migrasyondur.
--
-- Kapatılan Açıklar:
--   1. Lost Update (Kayıp Güncelleme) & Atomik Olmayan Yazma:
--      sync_stock_operation_atomic() içine FOR UPDATE satır kilidi ve
--      expectedQuantity iyimser kilitleme doğrulaması eklendi.
--   2. work_orders Anonim (anon) Erişim Açığı:
--      auth.uid() IS NULL ve anon rol izinleri tamamen kaldırıldı (yalnızca JWT authenticated).
--   3. Veritabanı Seviyesinde SKT & Karantina Çıkış Engeli:
--      public.transactions üzerine BEFORE INSERT trigger eklenerek doğrudan API
--      üzerinden miadı geçmiş veya karantinadaki partiden çıkış engellendi.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 0. ÖN KOŞUL YARDIMCI FONKSİYONLAR VE İDEMPOTENCY ALTYAPISI (YOKSA OLUŞTUR)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_current_user_role()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT role INTO v_role
  FROM public.warehouse_users
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  RETURN v_role;
END;
$$;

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
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;

  RETURN v_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_active_warehouse_user()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT auth.uid() IS NOT NULL AND public.get_current_user_role() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_current_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_current_user_role() TO authenticated;

REVOKE ALL ON FUNCTION public.get_current_warehouse_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_current_warehouse_user_id() TO authenticated;

REVOKE ALL ON FUNCTION public.is_active_warehouse_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_warehouse_user() TO authenticated;

CREATE TABLE IF NOT EXISTS public.sync_idempotency_keys (
  request_id TEXT PRIMARY KEY,
  operation_type TEXT NOT NULL,
  user_id TEXT,
  response_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS client_request_id TEXT;

-- =============================================================================
-- 1. BULGU #1 & #3: ATOMİK + FOR UPDATE + EXPECTED_QUANTITY (LOST UPDATE ENGELİ)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.sync_stock_operation_atomic(
  p_client_request_id TEXT,
  p_batches JSONB DEFAULT '[]'::jsonb,
  p_transactions JSONB DEFAULT '[]'::jsonb,
  p_reverse_transaction_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role TEXT;
  v_user_id TEXT;
  v_batch JSONB;
  v_trx JSONB;
  v_qty INT;
  v_expected_qty INT;
  v_current_qty INT;
  v_found_batch BOOLEAN;
  v_trx_type TEXT;
  v_req_role TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Geçerli oturum bulunamadı.';
  END IF;

  v_role := public.get_current_user_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Aktif depo personeli profili bulunamadı.';
  END IF;
  v_user_id := public.get_current_warehouse_user_id();

  -- İdempotency kontrolü
  IF p_client_request_id IS NOT NULL AND BTRIM(p_client_request_id) <> '' THEN
    IF EXISTS (
      SELECT 1
      FROM public.sync_idempotency_keys
      WHERE request_id = p_client_request_id
    ) THEN
      RETURN jsonb_build_object(
        'success', true,
        'already_processed', true,
        'request_id', p_client_request_id
      );
    END IF;
  END IF;

  -- Ters kayıt durumunda orijinal hareketi işaretle
  IF p_reverse_transaction_id IS NOT NULL AND BTRIM(p_reverse_transaction_id) <> '' THEN
    IF v_role NOT IN ('Depo Sorumlusu', 'Admin') THEN
      RAISE EXCEPTION 'Yetkisiz İşlem: Ters kayıt yalnızca Depo Sorumlusu veya Admin tarafından yapılabilir.';
    END IF;

    UPDATE public.transactions
    SET is_reversed = true
    WHERE id = p_reverse_transaction_id;
  END IF;

  -- Etkilenen partileri satır kilidi (FOR UPDATE) ve iyimser kilitleme (expectedQuantity) ile güncelle
  IF p_batches IS NOT NULL AND jsonb_typeof(p_batches) = 'array' THEN
    FOR v_batch IN SELECT * FROM jsonb_array_elements(p_batches)
    LOOP
      v_qty := (v_batch->>'quantity')::INT;
      IF v_qty IS NULL OR v_qty < 0 THEN
        RAISE EXCEPTION 'Negatif stok hatası: Parti miktarı 0''dan küçük olamaz.';
      END IF;

      v_expected_qty := NULL;
      IF v_batch ? 'expectedQuantity' AND NULLIF(BTRIM(COALESCE(v_batch->>'expectedQuantity', '')), '') IS NOT NULL THEN
        v_expected_qty := (v_batch->>'expectedQuantity')::INT;
      END IF;

      SELECT quantity INTO v_current_qty
      FROM public.batches
      WHERE product_id = v_batch->>'productId'
        AND lot_number = v_batch->>'lotNumber'
      FOR UPDATE;

      v_found_batch := FOUND;

      IF v_expected_qty IS NOT NULL THEN
        IF NOT v_found_batch THEN
          RAISE EXCEPTION 'Eşzamanlılık Çakışması (Lost Update): % lotu veritabanında bulunamadı. Lütfen ekranı yenileyin.',
            v_batch->>'lotNumber';
        END IF;

        IF v_current_qty IS DISTINCT FROM v_expected_qty THEN
          RAISE EXCEPTION 'Eşzamanlılık Çakışması (Lost Update): % lotu başka bir kullanıcı tarafından güncellendi (Beklenen: %, Güncel: %). Lütfen ekranı yenileyip tekrar deneyin.',
            v_batch->>'lotNumber', v_expected_qty, v_current_qty;
        END IF;
      END IF;

      INSERT INTO public.batches (
        batch_id,
        product_id,
        lot_number,
        expiry_date,
        quantity,
        shelf_location,
        is_quarantine
      ) VALUES (
        v_batch->>'batchId',
        v_batch->>'productId',
        v_batch->>'lotNumber',
        (v_batch->>'expiryDate')::DATE,
        v_qty,
        v_batch->>'shelfLocation',
        COALESCE((v_batch->>'isQuarantine')::BOOLEAN, false)
      )
      ON CONFLICT (product_id, lot_number) DO UPDATE
      SET
        quantity = EXCLUDED.quantity,
        shelf_location = EXCLUDED.shelf_location,
        expiry_date = EXCLUDED.expiry_date,
        is_quarantine = EXCLUDED.is_quarantine;
    END LOOP;
  END IF;

  -- Hareket (denetim) kayıtlarını aynı ACID transaction içinde ekle
  IF p_transactions IS NOT NULL AND jsonb_typeof(p_transactions) = 'array' THEN
    FOR v_trx IN SELECT * FROM jsonb_array_elements(p_transactions)
    LOOP
      v_trx_type := v_trx->>'type';

      IF v_trx_type IN ('SAYIM_DÜZELTME', 'TERS_KAYIT') AND v_role NOT IN ('Depo Sorumlusu', 'Admin') THEN
        RAISE EXCEPTION 'Yetkisiz İşlem: % kaydı için Depo Sorumlusu veya Admin yetkisi gereklidir.', v_trx_type;
      END IF;

      v_req_role := NULLIF(v_trx->>'requestedByRole', '');
      IF v_req_role IS NOT NULL AND v_req_role NOT IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin') THEN
        v_req_role := NULL;
      END IF;

      INSERT INTO public.transactions (
        id,
        timestamp,
        type,
        product_sku,
        product_name,
        lot_number,
        amount,
        unit,
        source_shelf,
        target_shelf,
        user_role,
        performed_by_id,
        performed_by_name,
        performed_by_code,
        requested_by_id,
        requested_by_name,
        requested_by_code,
        requested_by_role,
        note,
        is_reversed,
        client_request_id
      ) VALUES (
        v_trx->>'id',
        v_trx->>'timestamp',
        v_trx_type,
        v_trx->>'productSku',
        v_trx->>'productName',
        v_trx->>'lotNumber',
        GREATEST(0, COALESCE((v_trx->>'amount')::INT, 0)),
        v_trx->>'unit',
        v_trx->>'sourceShelf',
        v_trx->>'targetShelf',
        v_role,
        NULLIF(v_trx->>'performedById', ''),
        NULLIF(v_trx->>'performedByName', ''),
        NULLIF(v_trx->>'performedByCode', ''),
        NULLIF(v_trx->>'requestedById', ''),
        NULLIF(v_trx->>'requestedByName', ''),
        NULLIF(v_trx->>'requestedByCode', ''),
        v_req_role,
        COALESCE(v_trx->>'note', ''),
        COALESCE((v_trx->>'isReversed')::BOOLEAN, false),
        NULLIF(p_client_request_id, '')
      )
      ON CONFLICT (id) DO NOTHING;
    END LOOP;
  END IF;

  -- İdempotency anahtarını kaydet
  IF p_client_request_id IS NOT NULL AND BTRIM(p_client_request_id) <> '' THEN
    INSERT INTO public.sync_idempotency_keys (
      request_id,
      operation_type,
      user_id,
      response_payload
    ) VALUES (
      p_client_request_id,
      CASE
        WHEN p_reverse_transaction_id IS NOT NULL THEN 'ROLLBACK'
        ELSE 'STOCK_OPERATION'
      END,
      v_user_id,
      jsonb_build_object('success', true)
    )
    ON CONFLICT (request_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'request_id', p_client_request_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_stock_operation_atomic(TEXT, JSONB, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_stock_operation_atomic(TEXT, JSONB, JSONB, TEXT) TO authenticated;

-- =============================================================================
-- 2. BULGU #2: WORK_ORDERS ANONİM (ANON) ERİŞİM AÇIĞINI TAMAMEN KAPAT
-- =============================================================================

REVOKE ALL ON FUNCTION public.is_valid_work_order_assignment(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_valid_work_order_assignment(TEXT, TEXT) TO authenticated;

ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Rol_Bazli_Okuma_WorkOrders" ON public.work_orders;
CREATE POLICY "Rol_Bazli_Okuma_WorkOrders" ON public.work_orders
  FOR SELECT TO authenticated
  USING (
    public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
    OR (
      public.get_current_user_role() = 'Depo Çalışanı'
      AND public.get_current_warehouse_user_id() IS NOT NULL
      AND assigned_to_id = public.get_current_warehouse_user_id()
    )
  );

DROP POLICY IF EXISTS "Sorumlu_Ve_Admin_Is_Emri_Atama" ON public.work_orders;
CREATE POLICY "Sorumlu_Ve_Admin_Is_Emri_Atama" ON public.work_orders
  FOR INSERT TO authenticated
  WITH CHECK (
    public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
    AND assigned_by_role = public.get_current_user_role()
    AND assigned_by_id = public.get_current_warehouse_user_id()
    AND public.is_valid_work_order_assignment(assigned_by_id, assigned_to_id)
  );

DROP POLICY IF EXISTS "Sorumlu_Ve_Admin_Is_Emri_Guncelleme" ON public.work_orders;
CREATE POLICY "Sorumlu_Ve_Admin_Is_Emri_Guncelleme" ON public.work_orders
  FOR UPDATE TO authenticated
  USING (public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin'))
  WITH CHECK (public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin'));

-- =============================================================================
-- 3. BULGU #4: VERİTABANI SEVİYESİNDE SKT & KARANTİNA ÇIKIŞ ENGELİ (TRIGGER)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.enforce_stock_exit_expiry_rule()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expiry DATE;
  v_is_quarantine BOOLEAN;
  v_min_days INT := 30;
  v_days_left INT;
BEGIN
  IF NEW.type IS DISTINCT FROM 'STOK_ÇIKIŞI' THEN
    RETURN NEW;
  END IF;

  SELECT b.expiry_date, b.is_quarantine
  INTO v_expiry, v_is_quarantine
  FROM public.batches b
  JOIN public.products p ON p.id = b.product_id
  WHERE p.sku = NEW.product_sku
    AND b.lot_number = NEW.lot_number
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF COALESCE(v_is_quarantine, false) THEN
    RAISE EXCEPTION 'Karantina Kısıtı (DB): Karantinadaki partiden (% / %) stok çıkışı yapılamaz.',
      NEW.product_sku, NEW.lot_number;
  END IF;

  SELECT COALESCE(min_expiry_days_for_exit, 30)
  INTO v_min_days
  FROM public.system_rules
  WHERE id = 1
  LIMIT 1;

  v_days_left := (v_expiry - CURRENT_DATE);

  IF v_days_left <= 0 THEN
    RAISE EXCEPTION 'SKT Kısıtı (DB): Son kullanma tarihi geçmiş partiden (% / SKT: %) stok çıkışı yapılamaz.',
      NEW.lot_number, v_expiry;
  END IF;

  IF v_days_left < v_min_days THEN
    RAISE EXCEPTION 'SKT/FEFO Kısıtı (DB): Miadına % günden az kalan partiden (% / SKT: %) çıkış yapılamaz.',
      v_min_days, NEW.lot_number, v_expiry;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_stock_exit_expiry_rule ON public.transactions;
CREATE TRIGGER trg_enforce_stock_exit_expiry_rule
  BEFORE INSERT ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_stock_exit_expiry_rule();

COMMIT;
