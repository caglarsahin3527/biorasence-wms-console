# Biorasence (CareUp) Mobil Depo ve Stok Takip Sistemi — Proje Yol Haritası ve Güncel Sistem Planı

Bu belge, **Pamukkale Üniversitesi Endüstri Mühendisliği Bölümü — CENG 409 Sistem Analizi ve Tasarımı** dersi dönem projesi kapsamında; takviye edici gıda ürün portföyüne dayalı mobil depo yönetim sisteminin güncel analiz, tasarım, 3 kademeli rol mimarisi (RBAC), iş kuralları ve uygulama durumunu tanımlar.

---

## 1. Proje Özeti ve Temel İlkeler

* **Proje Adı / Tema:** Biorasence (CareUp) Takviye Edici Gıda Depo ve Stok Takip Sistemi
* **Teknoloji Yığını:** Next.js (App Router, TypeScript), Tailwind CSS (Mobil Öncelikli Arayüz), Supabase (PostgreSQL, Auth JWT, Row Level Security, Storage), GitHub + Vercel
* **Öne Çıkan Mühendislik Kriterleri:**
  * Parti (Lot) ve Son Kullanma Tarihi (SKT) bazlı stok takibi
  * Otomatik **FEFO (First-Expired, First-Out)** sevkiyat tahsisi (gerekirse birden fazla uygun partiden otomatik bölünmüş çıkış)
  * Kutu/şişe içi servis sayısına bağlı **SKT İmha / Karantina Kuralı** (`Servis Sayısı + Global Marj [30 Gün]`)
  * Sabit **20 Koli** raf kapasitesi, aynı ürün konsolidasyonu ve ambar içi dağıtım önerisi
  * **Hiyerarşik Onay Akışı**, bekleyen çıkış taleplerinde **Ürün Kilidi**, **İş Emirleri (`work_orders`)** ve **Onaylı Ters Kayıt (Rollback)**
  * **3 Kademeli Rol Bazlı Yetkilendirme (RBAC):** `Depo Çalışanı`, `Depo Sorumlusu`, `Admin`
* **Gerçekçi Süreç İlkesi:** Arayüzde son kullanıcıyla ilgisi olmayan yapay simülasyon butonları bulunmaz; tüm kötü durum ve kural denetimleri (negatif stok engeli, SKT blokajı, çift gönderim kilidi, eşzamanlılık kilidi, yetki engeli, kapasite kontrolü) doğrudan gerçek operasyon formları ve veritabanı kısıtları içinde doğal olarak çalışır.

---

## 2. Güncel Rol Mimarisi ve Yetki Matrisi (3 Kademeli RBAC)

Sistemde görev ayrılığı (Segregation of Duties) ilkesi uygulanır: **Admin** sistem yönetimi ve karantina denetimi yapar (saha operasyon ekranlarına girmez); **Depo Sorumlusu** saha operasyonlarını yürütür, çalışan taleplerini onaylar/reddeder ve çalışanlara iş emri atar; **Depo Çalışanı** ise saha taleplerini oluşturur ve kendisine atanan iş emirlerini yürütür.

| İşlev / Süreç Modülü | Depo Çalışanı | Depo Sorumlusu | Admin (Sistem Yöneticisi) |
| :--- | :---: | :---: | :---: |
| **Giriş (E-posta / Sicil Kodu + Şifre / Hızlı Seçim)** | Yetkili | Yetkili | Yetkili |
| **Barkod / QR Okuma (Kamera) & Stok Konum Sorgulama** | Yetkili | Yetkili | Girmez *(Katalog/Denetim kullanır)* |
| **Stok Girişi (Mal Kabul)** | Talep Gönderir *(Sorumlu Onayına Düşer)* | Doğrudan İşler | Girmez |
| **Stok Çıkışı (Otomatik FEFO Sevkiyat)** | Talep Gönderir *(Ürün Kilitlenir, Onaya Düşer)* | Doğrudan İşler | Girmez |
| **Ambar İçi / Ambarlar Arası & Karantina Transferi** | Talep Gönderir *(Sorumlu Onayına Düşer)* | Doğrudan İşler | Girmez *(Karantina Listesi'ni yönetir)* |
| **Onay Talepleri (`operation_requests`) İnceleme** | Kendi Taleplerini İzler | Onaylar / Reddeder | Onaylar / Reddeder |
| **İş Emirleri (`work_orders`) Atama & İptal** | Yetkisiz | Atar ve İptal Eder | Atar ve İptal Eder |
| **Atanan İş Emirlerini Yürütme (`ATANDI → İŞLEMDE → TAMAMLANDI`)** | Yalnızca Kendisine Atananları Yürütür | İzler | İzler |
| **Yeni Ürün Kartı Tanımlama (`PRODUCT_ENTRY`)** | Yetkisiz *(Engellenir)* | Yetkili *(Oluşturur)* | Katalogdan Yönetir *(CRUD)* |
| **Sayım & Stok Farkı Düzeltme (`SAYIM_DÜZELTME`)** | Yetkisiz *(Engellenir; yalnız Sayım Kontrolü iş emri raporlar)* | Yetkili *(Zorunlu Gerekçe Notu ile)* | Girmez *(Denetim/Ters Kayıt yapar)* |
| **Hareket Geçmişi (`transactions`) Görüntüleme** | Yalnızca Kendi İşlemleri | Kendi + Depo Çalışanları | Tüm Sistem Kayıtları |
| **Ters Kayıt (Onaylı Geri Alma / `TERS_KAYIT`)** | Yetkisiz *(Tam Ekran Engel)* | Yetkili *(Çift Doğrulama ile)* | Yetkili *(Çift Doğrulama ile)* |
| **Karantinaya Alınanlar Listesi & Karantinadan Çıkarma** | Yetkisiz *(Engellenir)* | Yalnız Uyarı Bandında Görür | **Yetkili (Admin Karantina Paneli)** |
| **Ürün Düzenleme/Silme, Raf, Personel & Sistem Kuralları** | Yetkisiz | Yetkisiz | **Yetkili (Admin Paneli)** |

---

## 3. Tamamlanan Fazlar ve Uygulama Adımları

### Faz 1: Problem, Paydaş, İş Kuralları ve Kötü Durum Analizi
- [x] **1.1** Paydaş ve 3 kademeli rol mimarisinin (`Depo Çalışanı`, `Depo Sorumlusu`, `Admin`) belirlenmesi.
- [x] **1.2** İşlevsel ve işlevsel olmayan gereksinimlerin (FR / NFR) tanımlanması.
- [x] **1.3** Takviye edici gıdaya özgü iş kurallarının (FEFO, servis bazlı SKT imha/karantina eşiği, 20 koli raf kapasitesi, tam koli birimi, negatif stok engeli) operasyon akışlarına gömülmesi.
- [x] **1.4** **18 adet alternatif ve kötü durum senaryosunun (`S-01` – `S-18`)** analiz edilip canlı uygulamada ele alınması.

### Faz 2: Veri Modeli, Kalıcı Veritabanı ve Güvenlik (Supabase + RLS)
- [x] **2.1** 9 temel tablodan oluşan ilişkisel veri modelinin kurulması: `system_rules`, `shelf_locations`, `warehouse_users`, `products`, `batches`, `transactions`, `operation_requests`, `work_orders`, `sync_idempotency_keys`.
- [x] **2.2** Veritabanı bütünlüğü kısıtlarının (`quantity >= 0`, `UNIQUE(product_id, lot_number)`, `UNIQUE(sku)`, `UNIQUE(barcode)`, zorunlu raf adresi), `FOR UPDATE` + `expectedQuantity` iyimser kilitlemeli atomik senkronizasyon RPC'sinin (`sync_stock_operation_atomic`), `client_request_id` idempotency korumasının ve `enforce_stock_exit_expiry_rule()` `BEFORE INSERT` SKT/karantina trigger'ının tanımlanması.
- [x] **2.3** Supabase Auth (JWT) tabanlı kimlik doğrulama, `SECURITY DEFINER` RPC'ler (`resolve_login_email`, `admin_create_staff_account`, `admin_reset_staff_password`, `admin_delete_staff`, `set_user_role`, `list_assignable_warehouse_workers`) ve tablo bazlı Row Level Security (RLS) politikalarının uygulanması.
- [x] **2.4** Ürün görselleri için Supabase Storage (`product-images`) kısıtları (yalnızca JPG/PNG/WEBP, max 5 MB) ve istemci tarafında gizli anahtar (`service_role`) bulunmaması kuralının doğrulanması.

### Faz 3: Mobil Öncelikli Arayüz ve Görev Odaklı İş Akışları
- [x] **3.1** Aydınlık depo ortamına uygun yüksek kontrastlı arayüz (`#F3F6F8` zemin, `#FFFFFF` kartlar, botanik teal `#0F766E` vurgular), alt mobil navigasyon ve HTML5 History API ile tarayıcı geri tuşu senkronizasyonu.
- [x] **3.2** Gerçek telefon kamerasıyla 1D/2D barkod & QR okuma (`BarcodeDetector` + `ZXing`, ana arka lens seçimi, fener, zoom) ve manuel SKU/ad/barkod arama; işlem ekranlarında varsayılan ürün seçiminin kapalı tutulması.
- [x] **3.3** Ana sayfa acil operasyonel uyarı bandı: Kritik stok seviyesindeki ürünler (koli bazlı) ve SKT imha/karantina sınırındaki partiler (servis bazlı) için hızlı aksiyon yönlendirmeleri.
- [x] **3.4** Hiyerarşik onay talepleri (`ApprovalRequestsPanel`), bekleyen çıkış taleplerinde ürün kilidi ve canlı bildirim çanı.
- [x] **3.5** Depo İş Emirleri (`WorkOrdersPanel`): Transfer, Stok Çıkışı, Mal Kabul ve Fiziksel Sayım Kontrolü görevlerinin atanması, sahada yürütülmesi ve tamamlanma anında canlı stok/kapasite doğrulaması.

### Faz 4: Denetim İzi, Ters Kayıt, Karantina ve Admin Yönetimi
- [x] **4.1** Rol bazlı hareket geçmişi (`AuditTrail`) ve çift doğrulamalı (işaretsiz onay kutusu + stok etkisi özeti) Ters Kayıt (`TERS_KAYIT`) mekanizması; talep kaynaklı onay/red geri alındığında talebin yeniden `BEKLEMEDE` durumuna dönmesi.
- [x] **4.2** `Depo Çalışanı` geri alma veya yetkisiz alana erişmeye çalıştığında tam ekran yetkisiz erişim koruması ve Route Guard.
- [x] **4.3** Admin'e özel **Karantinaya Alınanlar Listesi (`QuarantineListPanel`)** ve yanlışlıkla karantinaya alınan partiyi önceki rafına geri çıkarma onayı.
- [x] **4.4** **Admin Yönetim Paneli (`AdminPanel`)**: Ürün kataloğu CRUD, raf/ambar tanımlama, personel hesabı oluşturma/şifre sıfırlama/rol atama ve sistem iş kuralları (`min_expiry_days_for_exit`, `enforce_fefo_priority`, `require_count_note`) yönetimi.

---

## 4. Güncel İzlenebilirlik Matrisi (Gereksinim → Süreç → Veri → Arayüz → Yetkili Roller)

| Gereksinim Kodu | İlgili Süreç | Veri Varlığı (Tablo) | Ekran / Bileşen | Yetkili Roller |
| :--- | :--- | :--- | :--- | :--- |
| **REQ-01 (Kimlik & RBAC)** | Giriş & Oturum Doğrulama | `warehouse_users` | `LoginScreen.tsx`, `page.tsx` | Tüm Roller *(Kendi Yetkisi)* |
| **REQ-02 (Ürün & Barkod)** | Ürün Arama, Kamera Okuma, Ürün Kartı Açma | `products`, `batches` | `BarcodeScannerCard.tsx`, `InventoryModal.tsx`, `ProductEntryPanel.tsx` | Çalışan *(Arama)*, Sorumlu *(Arama + Kart Açma)*, Admin *(CRUD)* |
| **REQ-03 (Mal Kabul & Raf)** | Stok Girişi & 20 Koli Kapasite Dağıtımı | `batches`, `shelf_locations`, `operation_requests` | `OperationStepView.tsx` (`STOK_GİRİŞİ`) | Çalışan *(Talep)*, Sorumlu *(Doğrudan / Onay)* |
| **REQ-04 (FEFO Çıkış & Kilit)** | Otomatik FEFO Çıkış, Servis+30 SKT Trigger & Atomik Senkronizasyon | `batches`, `system_rules`, `operation_requests`, `sync_idempotency_keys` | `OperationStepView.tsx` (`STOK_ÇIKIŞI`), `ApprovalRequestsPanel.tsx`, `networkSync.ts` | Çalışan *(Talep + Kilit)*, Sorumlu *(Doğrudan / Onay)*, Admin *(Onay / Red)* |
| **REQ-05 (Transfer & Karantina)** | Ambar İçi / Ambarlar Arası & Karantina Transferi | `batches`, `shelf_locations`, `operation_requests` | `OperationStepView.tsx` (`TRANSFER`), `QuarantineListPanel.tsx` | Çalışan *(Talep)*, Sorumlu *(Doğrudan / Onay)*, Admin *(Karantina Çıkarma)* |
| **REQ-06 (İş Emirleri)** | Saha Görev Atama & Takip | `work_orders`, `transactions` | `WorkOrdersPanel.tsx`, `OperationStepView.tsx` | Sorumlu / Admin *(Atama & İptal)*, Çalışan *(Yürütme)* |
| **REQ-07 (Sayım Mutabakatı)** | Fiziksel Sayım Farkı Eşitleme | `batches`, `transactions`, `system_rules` | `OperationStepView.tsx` (`SAYIM_DÜZELTME`) | Yalnızca Depo Sorumlusu *(Zorunlu Not ile)* |
| **REQ-08 (Denetim & Rollback)** | Hareket Geçmişi & Onaylı Ters Kayıt | `transactions`, `operation_requests` | `AuditTrail.tsx` | Çalışan *(Kendi Kayıtları)*, Sorumlu & Admin *(Görüntüleme + Ters Kayıt)* |
| **REQ-09 (Sistem Yönetimi)** | Katalog, Raf, Personel ve Kural Yönetimi | `products`, `shelf_locations`, `warehouse_users`, `system_rules` | `AdminPanel.tsx` | Yalnızca Admin |
