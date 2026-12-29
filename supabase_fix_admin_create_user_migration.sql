-- =============================================================================
-- BIORASENCE WMS - ADMIN KULLANICI EKLEME (confirmed_at) DÜZELTME MİGRASYONU
-- =============================================================================
-- Mevcut tablo ve verilerinize DOKUNMAZ; yalnızca `public.admin_create_staff_account`
-- RPC fonksiyonunu güncel Supabase Auth (`auth.users` / `auth.identities`) şemasıyla
-- tam uyumlu hale getirir.
--
-- Düzeltilen Sorunlar:
--   1. `auth.users.confirmed_at` GENERATED ALWAYS sütununa değer eklemeye çalışırken
--      oluşan "cannot insert a non-DEFAULT value into column confirmed_at" hatası.
--   2. Yeni oluşturulan kullanıcıyla giriş yaparken GoTrue'nun NULL token sütunlarında
--      verebileceği 500 / scan hatasını önlemek için token sütunlarının '' atanması.
--   3. `auth.identities.id` (UUID) ve `provider_id` uyumluluğu.
-- =============================================================================

BEGIN;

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
  v_name TEXT;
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
  v_name := BTRIM(COALESCE(p_name, ''));

  IF v_email = '' OR position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'Geçersiz e-posta adresi.';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Personel adı boş olamaz.';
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

  -- confirmed_at sütunu GENERATED ALWAYS olduğu için INSERT listesine eklenmez;
  -- email_confirmed_at = NOW() atandığında PostgreSQL tarafından otomatik doldurulur.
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
    jsonb_build_object('name', v_name, 'employee_code', v_code, 'role', p_role),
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
    v_name,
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
    'name', v_name,
    'employee_code', v_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_staff_account(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_staff_account(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

COMMIT;
