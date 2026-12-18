-- =============================================================================
-- CAREUP / BIORASENCE WMS - AĞ KESİNTİSİ VE GECİKME DAYANIKLILIĞI MİGRASYONU
-- =============================================================================
-- Mevcut verilerinizi, tablolarınızı, iş kurallarınızı ve RLS politikalarınızı
-- KESİNLİKLE SİLMEZ VE DEĞİŞTİRMEZ. %100 eklemeli (additive) ve idempotenttir.
--
-- Sağladıkları:
--   1. Mükerrer kayıt önleme (Idempotency) anahtar tablosu: sync_idempotency_keys
--   2. transactions, operation_requests ve work_orders tablolarına opsiyonel
--      client_request_id izleme sütunları ve tekil indeksler
--   3. Hafif bağlantı sağlık kontrolü RPC'si: ping_warehouse_health()
--   4. Stok partisi + hareket + ters kayıt işlemlerini tek ACID transaction
--      içinde ve idempotency korumasıyla işleyen RPC: sync_stock_operation_atomic()
-- =============================================================================

BEGIN;

-- 1. İdempotency (Mükerrer Kayıt Koruması) Tablosu
CREATE TABLE IF NOT EXISTS public.sync_idempotency_keys (
  request_id TEXT PRIMARY KEY,
  operation_type TEXT NOT NULL,
  user_id TEXT,
  response_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_idempotency_keys_created_at
  ON public.sync_idempotency_keys(created_at DESC);

ALTER TABLE public.sync_idempotency_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Aktif_Personel_Okuma_Idempotency" ON public.sync_idempotency_keys;
CREATE POLICY "Aktif_Personel_Okuma_Idempotency" ON public.sync_idempotency_keys
  FOR SELECT TO authenticated
  USING (
    public.get_current_user_role() = 'Admin'
    OR (
      public.is_active_warehouse_user()
      AND (
        user_id IS NULL
        OR user_id = public.get_current_warehouse_user_id()
      )
    )
  );

DROP POLICY IF EXISTS "Aktif_Personel_Ekleme_Idempotency" ON public.sync_idempotency_keys;
CREATE POLICY "Aktif_Personel_Ekleme_Idempotency" ON public.sync_idempotency_keys
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_warehouse_user()
    AND (
      user_id IS NULL
      OR user_id = public.get_current_warehouse_user_id()
    )
  );

-- 2. Mevcut Tablolara Opsiyonel client_request_id Sütunları (Mevcut kayıtlar NULL kalır)
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS client_request_id TEXT;

ALTER TABLE public.operation_requests
  ADD COLUMN IF NOT EXISTS client_request_id TEXT;

ALTER TABLE public.work_orders
  ADD COLUMN IF NOT EXISTS client_request_id TEXT;

CREATE INDEX IF NOT EXISTS idx_transactions_client_request_id
  ON public.transactions(client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_operation_requests_client_request_id
  ON public.operation_requests(client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_work_orders_client_request_id
  ON public.work_orders(client_request_id)
  WHERE client_request_id IS NOT NULL;

-- 3. Hafif Bağlantı Sağlık Kontrolü (Heartbeat) RPC
CREATE OR REPLACE FUNCTION public.ping_warehouse_health()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_warehouse_user() THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Aktif personel oturumu gerekli.';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'server_time', NOW()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ping_warehouse_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ping_warehouse_health() TO authenticated;

-- 4. Atomik + İdempotent Stok Hareketi & Ters Kayıt Senkronizasyon RPC'si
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
  v_trx_type TEXT;
  v_req_role TEXT;
BEGIN
  -- Oturum ve aktif personel doğrulaması
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Geçerli oturum bulunamadı.';
  END IF;

  v_role := public.get_current_user_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Aktif depo personeli profili bulunamadı.';
  END IF;
  v_user_id := public.get_current_warehouse_user_id();

  -- İdempotency kontrolü: Aynı client_request_id daha önce işlendiyse mükerrer yazma yapma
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

  -- Ters kayıt durumunda orijinal hareketi işaretle (yalnızca Depo Sorumlusu veya Admin)
  IF p_reverse_transaction_id IS NOT NULL AND BTRIM(p_reverse_transaction_id) <> '' THEN
    IF v_role NOT IN ('Depo Sorumlusu', 'Admin') THEN
      RAISE EXCEPTION 'Yetkisiz İşlem: Ters kayıt yalnızca Depo Sorumlusu veya Admin tarafından yapılabilir.';
    END IF;

    UPDATE public.transactions
    SET is_reversed = true
    WHERE id = p_reverse_transaction_id;
  END IF;

  -- Etkilenen partileri atomik olarak güncelle / ekle
  IF p_batches IS NOT NULL AND jsonb_typeof(p_batches) = 'array' THEN
    FOR v_batch IN SELECT * FROM jsonb_array_elements(p_batches)
    LOOP
      v_qty := (v_batch->>'quantity')::INT;
      IF v_qty IS NULL OR v_qty < 0 THEN
        RAISE EXCEPTION 'Negatif stok hatası: Parti miktarı 0''dan küçük olamaz.';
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

  -- Hareket (denetim) kayıtlarını ekle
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

COMMIT;
