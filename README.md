# Biorasence (CareUp) WMS — Mobil Depo ve Stok Takip Sistemi

**Pamukkale Üniversitesi — Endüstri Mühendisliği Bölümü**  
**CENG 409 – Sistem Analizi ve Tasarımı (2026–2027 Dönem Projesi)**

Takviye edici gıda ürünleri depolayan bir dağıtım deposu için geliştirilmiş; parti (lot) ve son kullanma tarihi (SKT) takibi yapan, otomatik **FEFO (İlk Miadı Dolan İlk Çıkar)** kuralını uygulayan, **3 kademeli rol bazlı yetkilendirme (RBAC)** ve kalıcı **Supabase PostgreSQL** veritabanı ile çalışan mobil öncelikli web uygulamasıdır.

---

## 1. Canlı Uygulama Bağlantısı

* **Canlı Sistem (Vercel):** `https://biorasence-console.vercel.app/`
* **Kaynak Kod Deposu (GitHub):** `https://github.com/caglarsahin3527/biorasence-wms-console`

---

## 2. Test Hesapları ve Kullanıcı Rolleri

Canlı demo ve değerlendirme için sentetik/test hesapları aşağıdadır *(gerçek kişisel veri veya üretim şifresi kullanılmaz)*:

| Rol | Yetki Özeti | Test E-posta / Sicil Kodu | Şifre |
| :--- | :--- | :--- | :--- |
| **Depo Çalışanı** | Barkod/ürün sorgulama, giriş/çıkış/transfer talebi oluşturma (onaya düşer), atanan iş emirlerini yürütme, kendi hareket geçmişini görüntüleme | `eda@gmail.com` / `OP-112` (Edanur Sancak)<br>`caglar@biorasence.com` / `OP-117` (Çağlar Şahin) | `Biorasence2026!` |
| **Depo Sorumlusu** | Doğrudan giriş/çıkış/transfer, yeni ürün kartı tanımlama, çalışan taleplerini onaylama/reddetme, iş emri atama/iptal, zorunlu notlu sayım düzeltme, onaylı ters kayıt | `emir@gmail.com` / `OP-114` (Emir Demir) | `Biorasence2026!` |
| **Admin** | Ürün kataloğu (CRUD), raf/ambar tanımlama, personel/rol/şifre yönetimi, sistem kuralları, onay/red, iş emri atama, Admin Karantina Listesi ve tüm denetim izi | `admin@careup.local` / `admin` (Sistem Yöneticisi) | `Biorasence2026!` |

> **Not:** Giriş ekranındaki "Hızlı Seçim" listesi yalnızca e-posta alanını doldurur; tüm roller için şifre doğrulaması zorunludur. Ardışık 5 hatalı denemede 30 saniyelik güvenlik kilidi uygulanır.

---

## 3. Temel Özellikler ve İş Kuralları

* **3 Kademeli RBAC & Görev Ayrılığı:** `Depo Çalışanı`, `Depo Sorumlusu` ve `Admin` rolleri hem arayüzde hem veritabanı Row Level Security (RLS) politikalarında denetlenir.
* **Ürün Arama ve Kamera Barkod/QR Okuma:** Ürün kodu (SKU), ürün adı, kategori veya telefon kamerasıyla 1D/2D barkod/QR okutma; yanlış işleme karşı operasyon ekranlarında otomatik ürün seçimi yapılmaz.
* **Mal Kabul ve 20 Koli Raf Kapasitesi:** Tam koli bazlı stok girişi, anlık raf doluluğu takibi, aynı ürün için birleştirme (konsolidasyon) ve taşan miktarlar için ambar içi dağıtım önerisi.
* **Otomatik FEFO Stok Çıkışı ve Dinamik SKT Koruması:** En yakın SKT’li uygun partiden başlayarak otomatik çoklu parti tahsisi; `Kutu İçi Servis + 30 Gün` sınırının altındaki veya karantinadaki partilerin sevkiyatının hem arayüzde hem veritabanında engellenmesi.
* **Ambar İçi / Ambarlar Arası Transfer ve Karantina:** `A1`, `B2`, `C1` ve `KARANTINA` bölgeleri arasında güvenli transfer, karantina izolasyon kısıtları ve Admin Karantina Listesi.
* **Hiyerarşik Onay, Ürün Kilidi ve Saha İş Emirleri:** Çalışan taleplerinin Sorumlu/Admin onayına düşmesi, bekleyen çıkış taleplerinde diğer çalışanlara ürün kilidi uygulanması ve öncelikli iş emri (`TRANSFER`, `STOK_ÇIKIŞI`, `STOK_GİRİŞİ`, `SAYIM_KONTROLÜ`) takibi.
* **Sayım Düzeltme, Hareket Geçmişi ve Ters Kayıt:** Zorunlu gerekçeli sayım mutabakatı, rol bazlı hareket geçmişi ve çift doğrulamalı (varsayılan işaretsiz onay kutulu) ters kayıt.
* **Ağ Dayanıklılığı ve Eşzamanlılık Koruması:** İnternet kesintisinde kalıcı bekleme kuyruğu (Outbox) + tekil istek anahtarı (`sync_idempotency_keys`) ile mükerrer kayıt engeli; paralel işlemlerde satır kilidi (`FOR UPDATE`) ve beklenen bakiye doğrulaması.

---

## 4. Kullanılan Teknolojiler

* **Arayüz ve Uygulama Çatısı:** Next.js 14 (App Router), React 18, TypeScript 5, Tailwind CSS 3, Lucide Icons
* **Kamera Barkod/QR Okuma:** `html5-qrcode` (Native `BarcodeDetector` + ZXing)
* **Veritabanı, Kimlik Doğrulama ve Depolama:** Supabase (PostgreSQL — 9 tablo + RLS + Trigger + RPC, Supabase Auth, Supabase Storage `product-images`)
* **Sürüm Kontrolü ve Canlı Yayın:** GitHub + Vercel

---

## 5. Yerel Kurulum ve Çalıştırma

### Ön Koşullar
* Node.js 18+ ve npm
* Bir Supabase projesi

### Adım Adım Kurulum

1. **Bağımlılıkları yükleyin:**
   ```bash
   npm install
   ```

2. **Ortam değişkenlerini oluşturun:**  
   `.env.example` dosyasını `.env.local` olarak kopyalayıp kendi Supabase yayınlanabilir anahtarlarınızı girin:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY
   ```

3. **Veritabanı şemasını ve migrasyonları uygulayın:**  
   Supabase SQL Editor üzerinde sırasıyla aşağıdaki SQL dosyalarını çalıştırın:
   1. `supabase_schema.sql` *(temel tablolar, RLS, RPC ve Storage kurulumu)*
   2. `supabase_network_resilience_migration.sql` *(Outbox idempotency tablosu ve atomik RPC)*
   3. `supabase_five_fixes_migration.sql` *(`FOR UPDATE` satır kilidi, `work_orders` JWT RLS ve SKT `BEFORE INSERT` trigger)*

4. **Geliştirme sunucusunu başlatın:**
   ```bash
   npm run dev
   ```
   Uygulama varsayılan olarak `http://localhost:3000` adresinde açılır.

5. **Güvenlik ve derleme doğrulaması:**
   ```bash
   npm run security:check
   npm run build
   ```

---

## 6. Güvenlik ve Gizli Anahtar Yönetimi

* İstemci kodunda ve GitHub deposunda **hiçbir zaman** `service_role` veya tam yetkili gizli veritabanı anahtarı bulunmaz; yalnızca `NEXT_PUBLIC_*` yayınlanabilir anahtarlar ve veritabanı seviyesinde **Row Level Security (RLS)** kullanılır.
* `.env` ve `.env.local` dosyaları `.gitignore` ile sürüm kontrolü dışında tutulur.
* `npm run security:check` (`scripts/security-check.mjs`) betiği olası anahtar, sabit parola ve güvensiz kalıp sızıntılarını otomatik denetler.

---

## 7. Depodaki Analiz ve Tasarım Dokümanları

* `PROJECT_PLAN.md` — Güncel yol haritası, 3 kademeli RBAC yetki matrisi ve izlenebilirlik matrisi
* `AI_DEVELOPMENT_LOG.md` — Yapay zekâ kullanım ve mühendislik doğrulama günlüğü (8 karar kaydı)
* `Biorasence_WMS_Sistem_Analizi_Tablolari.xlsx` — Kapsam çıktıları ve 18 senaryoluk 7 soru analizi
* `diyagramlar/` — ISO 5807 (İş Akışı, Kulvarlı Süreç Akışı), Gane & Sarson (Bağlam, Seviye-0, Seviye-1 DFD) ve Crow's Foot (9 tablolu ERD) diyagramları
