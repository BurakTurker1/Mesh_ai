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

## M04 — GLB kalite kontrolü

- M03 `JobManager` üzerine proje kapsamıyla yalıtılmış `model-quality` işi eklendi. Kalite kaynakları yalnız aynı aktif proje kapsamındaki tamamlanmış ve doğrulanmış geometri işi GLB çıktılarından türetilir.
- GLB 2'nin desteklenen alt kümesinde geometri/topoloji, normal, UV koordinatı varlığı ve temel materyal/texture referansları analiz edilir. Raporlar ölçümleri, kapsam durumunu, skorları ve bulguları içerir.
- Yetkilendirilmiş GLB, boyut/yol/reparse/hardlink ve dosya kimliği kontrollerinden sonra snapshot olarak worker thread'e aktarılır; analiz sırasında kaynak değişikliği ayrıca doğrulanır.
- Türkçe UI ilerleme, iptal, retry ve asset'e bağlı rapor seçimini sunar. Analiz genel amaçlı glTF/OBJ/STL parser'ı veya mesh onarım aracı değildir.
- GLB raster texture içeriği tam çözülmez. Gerçek UV unwrap ve PBR harita üretimi M05 kapsamıdır. Mevcut palette işçisi vertex color üretir; UV atlası üretmez.

## Güvenlik ve güvenilirlik düzeltmeleri

- **M03-R1:** Görev deposu şema/kök doğrulaması, bozuk depo karantinası, benzersiz karantina adı, kalıcı yazım hata yönetimi, worker protokolü ve süreç sonlandırma sınırları güçlendirildi.
- **M03-R2:** Recovery yazımları hata durumunda bellek/disk tutarlılığını koruyacak şekilde ele alındı; ikinci örneğin güvenli kapanışı ve etkin kapsamla sonuç yetkilendirmesi iyileştirildi.
- **M03-R3:** Renderer'ın proje kimliğiyle oturum yetkisini değiştirmesi engellendi; proje sahipliği, worker abort/callback sırası ve single-instance bekleyen odak davranışı düzeltildi.
- **M03-R4:** Kanonik proje yolu ve dosya parmak izine bağlı sahiplik kapsamı eklendi. Kopya ve farklı hedefe Save As ayrı görev geçmişi alır; eski kapsamı belirsiz görevler silinmeden erişime kapatılır. Üretim IPC handler fabrikaları ve güvenli kayıt sarmalayıcısı üzerinden kapsam izolasyonu test edildi.

## Test ve doğrulama

2026-12-02 M04 release kontrolünde `npm run typecheck`, `npm run build` ve `git diff --check` başarılı; `npm test` 129 test geçti ve 2 symlink testi atlandı. Windows normal runtime smoke testinde `npm start` Vite/Electron penceresini açtı, React UI yüklendi ve İşler ekranındaki yenileme `jobs()` IPC'sinden boş liste aldı. Aktif kayıtlı proje olmadığı için `qualityAssets()` IPC'si çağrılmadı; gerçek GLB üretimi/analizi yapılmadı. Ayrı Windows dosya sistemi çalıştırmasında güvenlik junction/reparse dışa yönlendirme testi geçti; M04 kaynak dosya symlink testi atlandı. Build ana Vite chunk için 500 kB boyut uyarısı verdi.

## Bilinen sınırlamalar

- Normal Windows runtime smoke testinde arayüz açıldı; gerçek Electron uygulama yaşam döngüsünün tamamı, kayıtlı proje kapsamındaki `qualityAssets()` ve kalite worker uçtan uca doğrulaması yapılmadı. Önceki `0x80000003 (STATUS_BREAKPOINT)` testleri sandbox/başka başlatma koşullarındaydı; bu smoke test kök neden incelemesi değildir.
- Hunyuan3D/Python/CUDA zincirinin gerçek donanımda çalışması doğrulanmadı.
- Gerçek üretim GLB üzerinde M04 analizi ve Hunyuan3D/Python/CUDA üretim zinciri doğrulanmadı.
- 3B sahne editörü, gerçek UV/PBR üretimi, mesh repair, optimizasyon, rigging ve animasyon tamamlanmış modüller değildir.
- Vite production build sırasında 500 kB üzeri bundle uyarısı verir.
- Yerel dosya seçimi ile dosya açma/yazma arasındaki Windows TOCTOU yarışlarına karşı tüm olasılıklar giderilmiş değildir; mevcut güvenlik dokümantasyonundaki platform sınırlamaları geçerlidir.

## Sonraki aşamalar

M05 UV unwrap ve gerçek PBR texture üretimi henüz başlamadı.
