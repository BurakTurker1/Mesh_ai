# Mesh AI — Değişiklik Günlüğü

## Proje

Mesh AI, Windows için yerel öncelikli bir 3B varlık üretim stüdyosudur. React ve Three.js arayüzü Electron renderer sürecinde; işletim sistemi erişimi, proje dosyaları ve görev yürütümü güvenlik sınırları içinde Electron main sürecinde çalışır. Hunyuan3D tabanlı geometri üretimi ve mevcut yerel doku işçisi uygulamaya bağlanmıştır; gerçek donanım ve model çalışma doğrulaması bu kaydın kapsamı dışındadır.

## M01 — Electron güvenliği

- Electron `45.6.0` sürümüne yükseltildi.
- Pencere ayarlarında `contextIsolation`, `sandbox` ve `webSecurity` etkin; `nodeIntegration` kapalıdır.
- Üretim ve geliştirme için ayrılmış CSP kuralları uygulanır. Üretim CSP'si yalnızca yerel uygulama kaynaklarını kabul eder.
- IPC istekleri ana frame ve izin verilen renderer origin'i üzerinden doğrulanır; payload boyutu ve şeması sınırlandırılır.
- Preload, renderer'a dar kapsamlı `window.meshApi` işlemleri sunar; ham `ipcRenderer` veya Node.js API'leri açılmaz.
- Dosya yolları kanonikleştirilir, kök sınırları ve türleri doğrulanır. `.my3d` ZIP arşivi çıkarılmadan sınır ve girdi kontrollerinden geçirilir.
- Python ve PowerShell alt süreçleri doğrulanmış argüman dizileriyle başlatılır; worker `shell: false`, sabit çalışma dizini, zaman aşımı ve çıktı sınırları kullanır.

## M02 — Proje yönetimi

- `.my3d`, `project.json` içeren sürüm 1 ZIP kapsayıcısıdır. Yeni metadata alanları eklenmiştir; eski v1 projeleri açılır ve sonraki kayıtta ek alanlarla yazılır.
- Proje oluşturma, açma, kaydetme ve Farklı Kaydet akışları main process üzerinden yürütülür.
- Son projeler `userData` altında tutulur; eksik veya geçersiz dosyalar listede durumlarıyla gösterilir ve açılışta yeniden doğrulanır.
- Proje adı, dosya konumu, kayıt durumu ve kaydedilmemiş değişiklikler arayüzde izlenir. Kapatma ve proje değiştirme öncesinde kaydetme/atlama/iptal seçeneği sunulur.
- Proje arşivi boyut, girdi, yol, sembolik bağlantı/reparse point ve sıkıştırma sınırlarıyla doğrulanır; içerik diske çıkarılmaz.
- Taşınabilir kaynak medyası, dolu 3B sahne düzenleme ve SQLite depolaması mevcut özellikler değildir.

## M03 — Kalıcı görev yöneticisi

- `JobManager` yaşam döngüsü ve kalıcılık işlemlerini, `JobQueue` FIFO sırayı, `JobExecutor` görev türlerine göre yürütmeyi, `WorkerManager` Python süreçlerini ve `JobEventEmitter` durum bildirimlerini yönetir.
- `FileJobRepository`, görev geçmişini uygulamanın `userData/jobs.json` dosyasında atomik geçici dosya yazımı ve rename ile saklar.
- `queued`, `running`, `completed`, `failed` ve `cancelled` durumları ile ilerleme, iptal, açık retry ve uygulama yeniden açılışındaki recovery desteklenir. Kapanışta çalışan süreç durdurulur; kuyruk kalıcı kayıtta korunur.
- Single-instance koruması aynı uygulamanın ikinci örneğinin görev yazıcısı başlatmasını engeller.
- Ana süreçte tutulan proje oturumu ve `projectScopeId`, görev listesi, oluşturma, retry ve sonuç erişimini proje dosyasının sahiplik kapsamına bağlar.

## Güvenlik ve güvenilirlik düzeltmeleri

- **M03-R1:** Görev deposu şema/kök doğrulaması, bozuk depo karantinası, benzersiz karantina adı, kalıcı yazım hata yönetimi, worker protokolü ve süreç sonlandırma sınırları güçlendirildi.
- **M03-R2:** Recovery yazımları hata durumunda bellek/disk tutarlılığını koruyacak şekilde ele alındı; ikinci örneğin güvenli kapanışı ve etkin kapsamla sonuç yetkilendirmesi iyileştirildi.
- **M03-R3:** Renderer'ın proje kimliğiyle oturum yetkisini değiştirmesi engellendi; proje sahipliği, worker abort/callback sırası ve single-instance bekleyen odak davranışı düzeltildi.
- **M03-R4:** Kanonik proje yolu ve dosya parmak izine bağlı sahiplik kapsamı eklendi. Kopya ve farklı hedefe Save As ayrı görev geçmişi alır; eski kapsamı belirsiz görevler silinmeden erişime kapatılır. Üretim IPC handler fabrikaları ve güvenli kayıt sarmalayıcısı üzerinden kapsam izolasyonu test edildi.

## Test ve doğrulama

Önceki M03-R4 doğrulamasında **92 test başarılı**, **1 test atlandı**; `npm run typecheck`, `npm run build` ve `git diff --check` başarılıydı. Bu sonuçlar önceki doğrulama raporuna aittir; bu changelog hazırlığında çalıştırılacak yeni kontrollerin sonucu farklıysa yeni sonuç esas alınmalıdır. Atlanan test platformun sembolik bağlantı oluşturma desteğine bağlıdır.

## Bilinen sınırlamalar

- Gerçek Electron Windows runtime doğrulaması yapılmadı; `0x80000003 (STATUS_BREAKPOINT)` sorunu çözülmüş değildir.
- Hunyuan3D/Python/CUDA zincirinin gerçek donanımda çalışması doğrulanmadı.
- Electron uygulama yaşam döngüsü, BrowserWindow ve gerçek IPC ile uçtan uca test edilmedi.
- 3B sahne editörü, gerçek UV/PBR üretimi, mesh repair, optimizasyon, rigging ve animasyon tamamlanmış modüller değildir.
- Vite production build sırasında 500 kB üzeri bundle uyarısı verir.
- Yerel dosya seçimi ile dosya açma/yazma arasındaki Windows TOCTOU yarışlarına karşı tüm olasılıklar giderilmiş değildir; mevcut güvenlik dokümantasyonundaki platform sınırlamaları geçerlidir.

## Sonraki aşamalar

M04 ve sonraki modüller henüz başlatılmadı.
