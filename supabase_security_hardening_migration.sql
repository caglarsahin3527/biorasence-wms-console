-- =============================================================================
-- CAREUP / BIORASENCE WMS - GÜVENLİK SERTLEŞTİRME MİGRASYONU (VERİ KORUMALI)
-- =============================================================================
-- ÖNEMLİ ÖN KOŞUL:
-- Bu betiği Supabase SQL Editor üzerinde çalıştırmadan önce en az bir Admin
-- kullanıcısının `auth.users` tablosunda kayıtlı olduğundan ve `public.warehouse_users`
-- tablosunda `auth_user_id` sütununun bu kullanıcıya bağlı (`is_active = true`)
-- olduğundan emin olun.
--
-- Kontrol sorgusu (çalıştırmadan önce doğrulamak için):
--   SELECT id, email, role, auth_user_id, is_active
--   FROM public.warehouse_users
--   WHERE role = 'Admin';
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. MANİPÜLE EDİLEBİLİR HTTP BAŞLIKLARINI (x-careup-role / x-careup-user-id)
--    VE ANONİM ADMIN VARSAYIMINI TAMAMEN KALDIR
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

-- =============================================================================
-- 2. SİCİL KODU İLE GÜVENLİ GİRİŞ YARDIMCISI (TABLO DÖKÜMÜ OLMADAN)
--    warehouse_users tablosu anonim erişime kapatıldığı için yalnızca tam eşleşen
--    aktif sicil kodunun e-postasını döndürür.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.resolve_login_email(p_identifier TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT;
  v_email TEXT;
BEGIN
  v_clean := UPPER(BTRIM(COALESCE(p_identifier, '')));
  IF v_clean = '' OR char_length(v_clean) > 64 THEN
    RETURN NULL;
  END IF;

  SELECT LOWER(email) INTO v_email
  FROM public.warehouse_users
  WHERE UPPER(employee_code) = v_clean
    AND is_active = true
    AND auth_user_id IS NOT NULL
  LIMIT 1;

  RETURN v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_login_email(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(TEXT) TO anon, authenticated;

-- Giriş ekranındaki Hızlı Seçim listesi için yalnızca aktif personel özetini dönen salt-okunur RPC
CREATE OR REPLACE FUNCTION public.list_quick_login_staff()
RETURNS TABLE (
  id TEXT,
  name TEXT,
  employee_code TEXT,
  email TEXT,
  role TEXT,
  assigned_zone TEXT,
  is_active BOOLEAN
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, name, employee_code, email, role, assigned_zone, is_active
  FROM public.warehouse_users
  WHERE is_active = true
  ORDER BY created_at ASC;
$$;

REVOKE ALL ON FUNCTION public.list_quick_login_staff() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_quick_login_staff() TO anon, authenticated;

-- =============================================================================
-- 3. ADMIN SECURITY DEFINER FONKSİYONLARINI SERTLEŞTİR
--    (Anonim yürütme iznini kaldır, JWT auth.uid() + güçlü parola zorunlu kıl)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.admin_create_staff_account(
  p_email TEXT,
  p_password TEXT,
  p_name TEXT,
  p_employee_code TEXT,
  p_role TEXT,
  p_assigned_zone TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role TEXT;
  v_new_user_id UUID;
  v_encrypted_pw TEXT;
  v_custom_id TEXT;
  v_email TEXT;
  v_code TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Geçerli oturum bulunamadı.';
  END IF;

  v_caller_role := public.get_current_user_role();
  IF v_caller_role IS DISTINCT FROM 'Admin' THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Yalnızca Admin rolü yeni personel giriş hesabı oluşturabilir.';
  END IF;

  v_email := LOWER(BTRIM(COALESCE(p_email, '')));
  v_code := UPPER(BTRIM(COALESCE(p_employee_code, '')));

  IF v_email = '' OR position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'Geçersiz e-posta adresi.';
  END IF;

  IF char_length(COALESCE(p_password, '')) < 8
     OR p_password !~ '[A-Z]'
     OR p_password !~ '[a-z]'
     OR p_password !~ '[0-9]' THEN
    RAISE EXCEPTION 'Şifre en az 8 karakter olmalı; büyük harf, küçük harf ve rakam içermelidir.';
  END IF;

  IF p_role NOT IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin') THEN
    RAISE EXCEPTION 'Geçersiz rol: %.', p_role;
  END IF;

  IF EXISTS (SELECT 1 FROM public.warehouse_users WHERE LOWER(email) = v_email)
     OR EXISTS (SELECT 1 FROM auth.users WHERE LOWER(email) = v_email) THEN
    RAISE EXCEPTION 'Bu e-posta adresi zaten kayıtlı.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.warehouse_users WHERE UPPER(employee_code) = v_code) THEN
    RAISE EXCEPTION 'Bu sicil kodu zaten kullanımda.';
  END IF;

  v_new_user_id := gen_random_uuid();
  v_encrypted_pw := crypt(p_password, gen_salt('bf', 10));
  v_custom_id := 'usr-' || substr(md5(v_new_user_id::text), 1, 8);

  -- confirmed_at sütunu Supabase'de GENERATED ALWAYS sütunudur; email_confirmed_at
  -- doldurulduğunda otomatik hesaplanır, bu yüzden INSERT listesine eklenmez.
  INSERT INTO auth.users (
    id,
    instance_id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    confirmation_token,
    recovery_token,
    email_change_token_new,
    email_change,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at
  ) VALUES (
    v_new_user_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    v_email,
    v_encrypted_pw,
    NOW(),
    '',
    '',
    '',
    '',
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    jsonb_build_object('name', BTRIM(p_name), 'employee_code', v_code, 'role', p_role),
    NOW(),
    NOW()
  );

  BEGIN
    INSERT INTO auth.identities (
      id,
      user_id,
      identity_data,
      provider,
      provider_id,
      last_sign_in_at,
      created_at,
      updated_at
    ) VALUES (
      gen_random_uuid(),
      v_new_user_id,
      jsonb_build_object(
        'sub', v_new_user_id::text,
        'email', v_email,
        'email_verified', true,
        'phone_verified', false
      ),
      'email',
      v_new_user_id::text,
      NOW(),
      NOW(),
      NOW()
    );
  EXCEPTION WHEN undefined_column THEN
    INSERT INTO auth.identities (
      id,
      user_id,
      identity_data,
      provider,
      last_sign_in_at,
      created_at,
      updated_at
    ) VALUES (
      gen_random_uuid(),
      v_new_user_id,
      jsonb_build_object(
        'sub', v_new_user_id::text,
        'email', v_email,
        'email_verified', true,
        'phone_verified', false
      ),
      'email',
      NOW(),
      NOW(),
      NOW()
    );
  END;

  INSERT INTO public.warehouse_users (
    id,
    auth_user_id,
    name,
    employee_code,
    email,
    role,
    assigned_zone,
    is_active
  ) VALUES (
    v_custom_id,
    v_new_user_id,
    BTRIM(p_name),
    v_code,
    v_email,
    p_role,
    COALESCE(NULLIF(BTRIM(p_assigned_zone), ''), 'Tüm Ambarlar'),
    true
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_custom_id,
    'auth_user_id', v_new_user_id,
    'email', v_email,
    'role', p_role,
    'name', BTRIM(p_name),
    'employee_code', v_code
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reset_staff_password(
  p_auth_user_id UUID,
  p_new_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.get_current_user_role() IS DISTINCT FROM 'Admin' THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Yalnızca Admin personelin şifresini güncelleyebilir.';
  END IF;

  IF char_length(COALESCE(p_new_password, '')) < 8
     OR p_new_password !~ '[A-Z]'
     OR p_new_password !~ '[a-z]'
     OR p_new_password !~ '[0-9]' THEN
    RAISE EXCEPTION 'Şifre en az 8 karakter olmalı; büyük harf, küçük harf ve rakam içermelidir.';
  END IF;

  UPDATE auth.users
  SET encrypted_password = crypt(p_new_password, gen_salt('bf', 10)),
      updated_at = NOW()
  WHERE id = p_auth_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kullanıcı bulunamadı.';
  END IF;

  RETURN jsonb_build_object('success', true, 'message', 'Kullanıcı şifresi başarıyla güncellendi.');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_staff(
  p_warehouse_user_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_auth_id UUID;
  v_target_role TEXT;
BEGIN
  IF auth.uid() IS NULL OR public.get_current_user_role() IS DISTINCT FROM 'Admin' THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Yalnızca Admin personel hesabını silebilir.';
  END IF;

  SELECT auth_user_id, role INTO v_auth_id, v_target_role
  FROM public.warehouse_users
  WHERE id = p_warehouse_user_id;

  IF v_auth_id = auth.uid() THEN
    RAISE EXCEPTION 'Güvenlik Kısıtı: Kendi aktif Admin hesabınızı silemezsiniz.';
  END IF;

  IF v_target_role = 'Admin' THEN
    RAISE EXCEPTION 'Güvenlik Kısıtı: Admin rolündeki hesap bu fonksiyonla silinemez.';
  END IF;

  DELETE FROM public.warehouse_users WHERE id = p_warehouse_user_id;

  IF v_auth_id IS NOT NULL THEN
    DELETE FROM auth.users WHERE id = v_auth_id;
  END IF;

  RETURN jsonb_build_object('success', true, 'message', 'Personel ve log-in hesabı silindi.');
END;
$$;

CREATE OR REPLACE FUNCTION public.set_user_role(
  p_employee_code TEXT,
  p_new_role TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_auth_id UUID;
BEGIN
  IF auth.uid() IS NULL OR public.get_current_user_role() IS DISTINCT FROM 'Admin' THEN
    RAISE EXCEPTION 'Yetkisiz İşlem: Yalnızca Admin rol değişikliği yapabilir.';
  END IF;

  IF p_new_role NOT IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin') THEN
    RAISE EXCEPTION 'Geçersiz rol: %.', p_new_role;
  END IF;

  UPDATE public.warehouse_users
  SET role = p_new_role
  WHERE UPPER(employee_code) = UPPER(BTRIM(p_employee_code))
  RETURNING auth_user_id INTO v_auth_id;

  IF v_auth_id IS NOT NULL THEN
    UPDATE auth.users
    SET raw_user_meta_data = raw_user_meta_data || jsonb_build_object('role', p_new_role)
    WHERE id = v_auth_id;
  END IF;
END;
$$;

-- Anonim kullanıcıların admin RPC'lerini çağırmasını veritabanı düzeyinde yasakla
REVOKE ALL ON FUNCTION public.admin_create_staff_account(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_staff_account(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_reset_staff_password(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_staff_password(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_delete_staff(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_staff(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.set_user_role(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_role(TEXT, TEXT) TO authenticated;

-- =============================================================================
-- 4. TÜM TABLOLARDA SIKI ROW LEVEL SECURITY (RLS) POLİTİKALARI
--    (Anonim okuma USING (true) tamamen kaldırılır)
-- =============================================================================

ALTER TABLE public.system_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shelf_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_requests ENABLE ROW LEVEL SECURITY;

-- 4.1 SELECT politikaları (Yalnızca kimliği doğrulanmış aktif personel)
DROP POLICY IF EXISTS "Tum_Roller_Okuma_SystemRules" ON public.system_rules;
CREATE POLICY "Aktif_Personel_Okuma_SystemRules" ON public.system_rules
  FOR SELECT TO authenticated
  USING (public.is_active_warehouse_user());

DROP POLICY IF EXISTS "Tum_Roller_Okuma_Shelves" ON public.shelf_locations;
CREATE POLICY "Aktif_Personel_Okuma_Shelves" ON public.shelf_locations
  FOR SELECT TO authenticated
  USING (public.is_active_warehouse_user());

-- PII Koruması: Personeller yalnızca kendi profilini okuyabilir; Admin tüm personeli görebilir
DROP POLICY IF EXISTS "Tum_Roller_Okuma_Users" ON public.warehouse_users;
CREATE POLICY "Kendi_Profil_Veya_Admin_Okuma_Users" ON public.warehouse_users
  FOR SELECT TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR public.get_current_user_role() = 'Admin'
  );

DROP POLICY IF EXISTS "Tum_Roller_Okuma_Products" ON public.products;
CREATE POLICY "Aktif_Personel_Okuma_Products" ON public.products
  FOR SELECT TO authenticated
  USING (public.is_active_warehouse_user());

DROP POLICY IF EXISTS "Tum_Roller_Okuma_Batches" ON public.batches;
CREATE POLICY "Aktif_Personel_Okuma_Batches" ON public.batches
  FOR SELECT TO authenticated
  USING (public.is_active_warehouse_user());

DROP POLICY IF EXISTS "Tum_Roller_Okuma_OperationRequests" ON public.operation_requests;
CREATE POLICY "Aktif_Personel_Okuma_OperationRequests" ON public.operation_requests
  FOR SELECT TO authenticated
  USING (public.is_active_warehouse_user());

DROP POLICY IF EXISTS "Tum_Roller_Okuma_Transactions" ON public.transactions;
DROP POLICY IF EXISTS "Rol_Bazli_Okuma_Transactions" ON public.transactions;
CREATE POLICY "Rol_Bazli_Okuma_Transactions" ON public.transactions
  FOR SELECT TO authenticated
  USING (
    public.get_current_user_role() = 'Admin'
    OR (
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
    OR (
      public.get_current_user_role() = 'Depo Çalışanı'
      AND public.get_current_warehouse_user_id() IS NOT NULL
      AND (
        performed_by_id = public.get_current_warehouse_user_id()
        OR requested_by_id = public.get_current_warehouse_user_id()
      )
    )
  );

-- 4.2 TRANSACTIONS INSERT: İstemcinin gönderdiği user_role yerine gerçek sunucu rolünü zorunlu kıl
DROP POLICY IF EXISTS "Rol_Bazli_Transaction_Ekleme" ON public.transactions;
CREATE POLICY "Rol_Bazli_Transaction_Ekleme" ON public.transactions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.get_current_user_role() IS NOT NULL
    AND user_role = public.get_current_user_role()
    AND (
      (type IN ('STOK_GİRİŞİ', 'STOK_ÇIKIŞI', 'TRANSFER')
        AND public.get_current_user_role() IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin'))
      OR
      (type IN ('SAYIM_DÜZELTME', 'TERS_KAYIT')
        AND public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin'))
    )
  );

-- 4.3 OPERATION_REQUESTS INSERT: Başka kullanıcı adına sahte talep oluşturulmasını engelle
DROP POLICY IF EXISTS "Personel_Talep_Olusturma" ON public.operation_requests;
CREATE POLICY "Personel_Talep_Olusturma" ON public.operation_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.get_current_user_role() IN ('Depo Çalışanı', 'Depo Sorumlusu', 'Admin')
    AND requested_by_role = public.get_current_user_role()
    AND requested_by_id = public.get_current_warehouse_user_id()
  );

-- =============================================================================
-- 5. SUPABASE STORAGE GÜVENLİĞİ (product-images)
--    (Anonim yükleme/güncelleme/silme ve SVG XSS vektörü tamamen engellenir)
-- =============================================================================

UPDATE storage.buckets
SET
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'product-images';

DROP POLICY IF EXISTS "Urun_Resimleri_Public_Okuma" ON storage.objects;
CREATE POLICY "Urun_Resimleri_Public_Okuma" ON storage.objects
  FOR SELECT
  USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Urun_Resimleri_Yukleme" ON storage.objects;
CREATE POLICY "Urun_Resimleri_Yukleme" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'product-images'
    AND public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
  );

DROP POLICY IF EXISTS "Urun_Resimleri_Guncelleme" ON storage.objects;
CREATE POLICY "Urun_Resimleri_Guncelleme" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'product-images'
    AND public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
  )
  WITH CHECK (
    bucket_id = 'product-images'
    AND public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
  );

DROP POLICY IF EXISTS "Urun_Resimleri_Silme" ON storage.objects;
CREATE POLICY "Urun_Resimleri_Silme" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'product-images'
    AND public.get_current_user_role() IN ('Depo Sorumlusu', 'Admin')
  );

COMMIT;
