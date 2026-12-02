# M04-Core — GLB Kalite Analiz Çekirdeği

**Durum:** M04-Core ve M04-Integration uygulanmıştır. Kalite analiz görevi M03 JobManager'a eklenmiş, main-owned proje kapsamıyla korunmuş, React kalite ekranına aktarılmıştır. Gerçek Windows Electron yaşam döngüsü ayrıca doğrulanmalıdır.

## Kapsam

`electron/quality-analysis.ts`, salt okunur deterministik GLB 2 analiz fonksiyonu sağlar. `electron/quality-worker.ts` bunu main thread dışında Node `worker_threads` ile çalıştırır; worker'a main process'in yetkilendirdiği GLB snapshot byte'ları aktarılır, kaynak yolu aktarılmaz. `quality-assets.ts`, varlık kimliklerini completed geometry-job + project scope'tan üretir. Renderer yalnız opaque `assetId`, sabit profil ve analyzer version gönderir; proje kapsamı ve dosya yolu renderer API'sinde yoktur. `quality-source.ts` generated-root containment, normal dosya, GLB header/size, reparse component ve hard-link sayısı denetimleri, tek açık handle üzerinden snapshot ve analiz sonrası file identity/hash doğrulaması yapar. Sonuç schema validator tarafından doğrulanır; scope yalnız kalıcı main-side job kaydında tutulur ve IPC sonucundan çıkarılır.

Parser yalnız GLB 2 JSON ve tek gömülü BIN buffer'ının bu uygulamanın kullandığı alt kümesini işler. Triangle list (`mode: 4`) geometri ölçülür. Harici buffer URI'ları, sparse accessor'lar ve desteklenmeyen primitive modları genel amaçlı içe aktarma desteği değildir; ölçülmeyen primitive'ler `partial` raporlanır. GLTF JSON, OBJ ve STL desteklenmez. `TEXCOORD_0` ve temel PBR materyal/texture referansları denetlenir. Harici texture okunmaz; gömülü PNG/JPEG/WebP için imza doğrulaması yapılır, tam raster decode yapılmaz. Bilinmeyen texture/material extension'ları uyarı ve `partial` üretir.

## Ölçümler

- Vertex/face/triangle adetleri: etkin GLB sahnesindeki üçgen primitive accessor'ları üzerinden; face ve triangle üçgen listelerinde aynıdır.
- Edge: primitive başına benzersiz, sırasız vertex-index çifti; farklı primitive'ler arasında welding yapılmaz.
- Bounds ve boyut: scene node transform'ları uygulanmış pozisyonlarla, GLB koordinat biriminde.
- Degenerate face: yerel koordinatlarda cross-product büyüklüğü `1e-12` veya altı.
- Duplicate vertex: aynı primitive'de tam eşit pozisyon değerleri; seam korunur, otomatik birleştirme yoktur.
- Duplicate face: sırası normalize edilmiş vertex-index üçlüleri; farklı primitive'ler arası karşılaştırma yoktur.
- Connected components: degenerate olmayan üçgenlerin edge grafı üzerinden, primitive başına.
- Boundary/non-manifold edge: degenerate olmayan yüz incidence sayısı sırasıyla 1 ve 2'den fazla.
- Normals: eksik, non-finite, sıfır uzunluklu ve birim uzunlukta olmayan NORMAL değerleri.
- UV/material/texture: `TEXCOORD_0`, temel material/texture/image referansları ve gömülü image byte aralığı/imzası.

Her metric `measured`, `not_applicable`, `unsupported` veya `failed` durumu taşır. Özet skor domain bazında uygulanabilir alanlarda 100 (bulgu yok/info), 50 (warning) veya 0 (error/critical) kullanır; kapsam dışı domain'ler paydadan çıkarılır. Skor tek başına modelin üretime uygun olduğunu kanıtlamaz.

## Kaynak ve çıktı sınırları

`QUALITY_LIMITS`: GLB 100 MiB, JSON 8 MiB, 500.000 vertex, 1.000.000 triangle, parse 45 sn, analiz 60 sn, toplam 120 sn, 24 finding, finding başına en çok 8 örnek ID ve rapor başına 12 KiB. Zaman kontrolleri işbirlikçi döngülerde uygulanır; senkron `JSON.parse` ve sıralama işlemi işletim sistemi seviyesinde kesilemez. Worker `resourceLimits` V8 heap için üst sınır koyar; ArrayBuffer/native toplam bellek ve süreç bütçesi için işletim sistemi düzeyinde hard limit değildir.

Rapor source buffer'ın SHA-256 hash'ini döndürür ve işlem sonunda tekrar hash alarak değişimi tespit eder. Analyzer'a dosya yolu verilmediği için gerçek kaynak dosyanın sabitlenmesi, snapshot alınması, izin denetimi ve disk dosyasının değişmezlik garantisi M04-Integration sorumluluğudur.

## Bulgular ve testler

Bulgular kararlı kod, kategori, önem, etkilenen adet ve sınırlı örnek ID içerir. Hiçbir bulgu otomatik onarılabilir olarak işaretlenmez. Fixture'lar `tests/quality-fixtures.ts` içinde deterministik binary GLB olarak bellekte üretilir; testler geometri, topoloji, normal, UV, material/texture referansı, bozuk dosya, kaynak limitleri, iptal, timeout ve deterministikliği doğrular. Kapalı küp üçgen adedi ayrıca Three.js `GLTFLoader` ile çapraz kontrol edilir.

M03 `JobManager` job state, FIFO, cancellation, retry, recovery ve kalıcı result yönetir. Recovery queued jobs'i otomatik çalıştırmaz; kullanıcı proje açıp kuyruk başlattığında executor asset'i yeniden resolve ve dosya bütünlüğünü denetler. Running interrupted jobs M03 kurallarıyla failed olur. Quality asset listesi sadece aynı main-owned project scope'taki geçerli geometry job çıktılarından üretilir; aynı `projectId` taşıyan farklı proje kopyaları paylaşım yapmaz. UI Türkçe özet/metric/finding, severity filter, progress, cancel ve retry gösterir. Viewport overlay yoktur: parser element ID örnekleri, mevcut Three.js render geometry indeks uzayıyla eşleşmesi kanıtlanmadığından seçim/vurgulama olarak sunulmaz. Bu aşamadaki Node worker/IPC/React test kapsamı gerçek Electron app lifecycle yerine unit/fake IPC ve derlenmiş worker thread testleriyle sınırlıdır. Python ortamı bulunmadığından `trimesh`, `pygltflib` ve NumPy sürümleri bu analiz için kullanılmadı/doğrulanmadı.


## M04-Verification sonucu (2026-12-02)

- npm run typecheck: başarılı.
- npm test: 120 başarılı, 2 atlandı. Atlanan iki test symlink oluşturma izinlerine bağlıdır. Güvenlik testi source/destination symlink ve junction davranışını kapsar ancak ilk link oluşturma denemesi izin hatası verdiğinde context.skip() ile destination adımına ulaşmadan atlar. M04 entegrasyon symlink testi de aynı nedenle atlanmıştır.
- npm run build: başarılı; dist-electron/quality-worker.js üretildi. Vite 819.05 kB minified ana chunk için 500 kB uyarısı verdi.
- npm start: exit code 1, anlamlı Electron başlangıç veya renderer/preload logu üretmedi. Electron CLI --version çağrısı -2147483645 (0x80000003) ile kapandı.
- npm run dev: Vite http://localhost:5173/ üzerinde hazırlandı; Electron penceresi veya UI/IPC/worker runtime doğrulaması elde edilmedi.
- Projede Electron Builder/ASAR paketleme yapılandırması bulunmadığından ASAR içindeki worker davranışı doğrulanmadı. Build çıktısında worker dosyasının varlığı tek başına paketleme garantisi değildir.
- UI rapor seçimi için eklenen regresyon testleri, tamamlanmamış raporların ve başka asset'e ait eski raporun gösterilmediğini doğrular.

Windows junction/reparse-point, gerçek Electron lifecycle, ASAR, peak bellek ve hedef model/Python/CUDA davranışları doğrulanmış sayılmaz. M04 kabulü, Electron runtime engeli çözülüp Windows smoke testleri çalıştırılana kadar koşulludur.

## M04-Runtime-Fix güncellemesi (2026-12-02)

- Geliştirme başlangıcı artık Vite sunucusunu `127.0.0.1:5173` üzerinde başlatıp hazır olduktan sonra Electron'u çalıştırır. `npm run dev` ve `npm start` aynı güvenli başlatma betiğini kullanır; Vite başlayamazsa Electron başlatılmaz.
- Önceki renderer incelemesinde Vite React inline preamble'ının CSP tarafından engellendiği doğrulanmıştı. Geliştirme CSP'si yalnız doğrulanmış sabit SHA-256 preamble hash'ine izin verir; `unsafe-eval` veya script `unsafe-inline` eklenmemiştir. Üretim CSP'si değişmeden kalır.
- `localhost:5173` için Node `listen` denemesi `EADDRINUSE` / `::1:5173` verdi; aynı portta `127.0.0.1` bind'i başarılı oldu. Bu nedenle geliştirme sunucusu, renderer URL'si, CSP ve sender allowlist aynı IPv4 loopback adresine sabitlendi. Dinleyici `netstat`/Get-NetTCPConnection çıktısında görünmedi; IPv6 port kullanımının sahibi belirlenemedi.
- Pencere kapatma onayı artık renderer yanıt vermezse sınırsız beklemez. Hazır olmayan renderer için sınırlı süre sonunda kapatma yapılır; hazır ama yanıtsız arayüz için kullanıcıya ana süreç diyaloğu sunulur.
- `npm run typecheck`: başarılı. `npm test`: 129 başarılı, 2 atlandı (symlink izin koşulları). `npm run build`: başarılı; ana Vite chunk 819.12 kB olduğundan mevcut 500 kB uyarısı sürüyor. `git diff --check`: çıkış kodu 0; yalnızca LF/CRLF dönüşüm uyarıları yazdırıldı.
- `npm start`: Vite `127.0.0.1:5173` üzerinde hazırlandı; Electron child süreci `2147483651` (`0x80000003`, STATUS_BREAKPOINT) koduyla kapandı. Gerçek pencere, React mount, preload/IPC, kalite UI, dosya seçici ve Electron içindeki worker/cancel/timeout doğrulanamadı. Önceden görülen `0x80000003` engeli devam ediyor; bu değişiklikler Electron binary/Windows çökmesini çözmüş değildir.
