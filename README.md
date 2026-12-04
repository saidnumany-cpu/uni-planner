# UniPlanner — Ders Programı & Not Takibi

Üniversite ders programı, haftalık notlar, ödev takibi ve yoklama yönetimi için PWA.
React 19 + Vite + Firebase (Auth + Firestore).

## Özellikler

- **Program:** Telefonda günlük ajanda, geniş ekranda haftalık ızgara (şu anki saat çizgisi,
  çakışan dersler yan yana, hafta sonu dersleri). Bir ders haftada birden fazla gün/saatte olabilir.
  Haftalar arasında gezinilebilir; vize/final/bütünleme haftaları ve sınavlar takvimde işaretlenir.
- **Sınavlar:** Vize, final, bütünleme, quiz, proje/jüri. Geri sayım, takvim dönemine göre gruplama.
  **Takvim** görünümü: aylık ızgara, sınav haftaları renkli.
  **Sınav takvimini içe aktar:** okulun sınav programı (PDF, .xlsx, CSV ya da yapıştırılan metin)
  cihazda okunur; programdaki dersler ad ya da ders koduyla bulunur, tarih/saat/derslik çıkarılır,
  kontrol edip tek dokunuşla eklenir. Birleştirilmiş tarih hücreleri ve ızgara düzenli programlar desteklenir.
  **Notlar** görünümü: sınav notları girilir, ders bazında ağırlıklarla (varsayılan vize %40 / final %60)
  ortalama ve İMÜ mutlak tablosuna göre harf notu hesaplanır; final 50 altı kuralı, bütünlemenin finalin
  yerine geçmesi ve "geçmek için finalden en az kaç" hesabı dahil.
- **Akademik takvim:** Ayarlar'dan sınav haftaları ve tatiller girilir (İMÜ 2026–2027 lisans takvimi
  tek tıkla yüklenir). Derssiz haftalar (ör. vize haftası) hafta sayımına katılmaz.
- **Bugün paneli:** Günün dersleri ve yaklaşan ödevler.
- **Ders detayı:** Haftalık notlar (otomatik kayıt), ödevler, yoklama + devamsızlık hakkı uyarısı.
  Yoklamada "ders iptal edildi" ve "hoca gelmedi" seçenekleri devamsızlığa sayılmaz.
- **Arşiv:** Dönem bitince dersler notları, ödevleri ve yoklamasıyla arşivlenir (Özet → Geçmiş dönemler).
- **Ödevler:** Teslim tarihine göre gruplanmış (gecikmiş, bugün/yarın, bu hafta…), derse göre filtre.
- **Özet:** Genel devam oranı, devamsızlık sınırına yaklaşan dersler, ödev ilerlemesi.
- **Ayarlar:** Açık/koyu/sistem teması, dönem başlangıcı ve hafta sayısı (bulunulan hafta otomatik işaretlenir).

## Geliştirme

```bash
npm install
npm run dev     # geliştirme sunucusu
npm run build   # üretim derlemesi
npm run lint    # oxlint
```

Firebase ayarları `.env` dosyasından okunur (`.env.example`'a bakın).

## Firebase / Vercel notları

- **Authorized domains:** Firebase Console → Authentication → Settings → Authorized domains
  listesine Vercel alan adınızı (örn. `uni-planner-xi.vercel.app`) ekleyin.
- **Firestore kuralları:** `firestore.rules` dosyasını Firebase Console'a yayınlayın
  (her kullanıcı yalnızca `users/{uid}` altındaki verisine erişebilir).
- **Safari / iOS'ta giriş sorunu (isteğe bağlı):** `vercel.json`, `/__/auth/*` isteklerini
  Firebase'e yönlendirir. Redirect ile girişin Safari'de de çalışması için:
  1. Google Cloud Console → APIs & Services → Credentials → OAuth istemcisine
     `https://<alan-adınız>/__/auth/handler` adresini *Authorized redirect URI* olarak ekleyin.
  2. Vercel ortam değişkeni `VITE_FIREBASE_AUTH_DOMAIN=<alan-adınız>` olarak ayarlayın ve yeniden deploy edin.

## iOS uygulaması (Capacitor)

Uygulama, aynı kodla native bir iOS uygulaması olarak da derlenir (`ios/` klasörü).
iOS'ta Google girişi, WebView yerine native Google SDK'sı ile yapılır (`@capacitor-firebase/authentication`).

**İlk kurulum (bir kez):**
1. Firebase Console → Proje ayarları → *Uygulama ekle* → iOS. Paket kimliği: `com.saidnumany.uniplanner`.
2. İndirilen `GoogleService-Info.plist` dosyasını `ios/App/App/` klasörüne koy.
3. `npm install`

**Telefona yükleme:**
1. `npm run ios` → web derlemesi + `cap sync` + Google URL şeması + Xcode açılır.
2. Xcode → App hedefi → *Signing & Capabilities* → Team olarak Apple ID'ni seç.
3. iPhone'u kabloyla bağla, üstten cihazı seç, ▶ Run.
4. İlk açılışta iPhone'da: Ayarlar → Genel → VPN ve Cihaz Yönetimi → geliştiriciye güven.
   (iOS 16+ ise ayrıca Ayarlar → Gizlilik ve Güvenlik → Geliştirici Modu açık olmalı.)

Kodda değişiklik yaptıktan sonra `npm run ios:sync` ve Xcode'da tekrar Run yeterli.
Ücretsiz Apple ID ile imzalanan uygulama 7 gün geçerlidir; süre dolunca aynı şekilde yeniden Run.
