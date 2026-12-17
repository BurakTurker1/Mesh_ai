# M06 — Gerçek 3D Üretim Entegrasyonu: Mimari İnceleme ve Tasarım

Tarih: 2026-12-16
Proje: `C:\Mesh\Mesh_ai`
Branch: `feature/m04-quality-control`
HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`
İnceleme kararı: **Tasarım raporu PASS; entegrasyon uygulaması henüz PASS değil.**

> Tarihsel başlangıç tasarımıdır. Aşağıdaki uygulama-tamamlanmadı kararı 2026-12-16 tarihli ilk inceleme anını yansıtır; son M06 durumu [M06-02-R3](M06_02_R3_RUNTIME_RECOVERY.md) ve [M06-03-R1](M06_03_R1_FINAL_VERIFICATION.md) doğrulamalarıyla güncellenmiştir.

## 1. Yönetici özeti

M06 sıfırdan bir üretim kuyruğu kurma işi değildir. Hunyuan3D için üretim zincirinin önemli bir bölümü zaten mevcut: React `geometry-generation` işi oluşturuyor; main process girdi kaynaklarını doğruluyor, Hunyuan Python worker'ını başlatıyor, `JobManager` durum/iptal/kuyruk kurallarını uyguluyor ve sonuç referansını projeye geri iletiyor. R00-R4'te `scripts/hunyuan-shape.py` gerçek resmî checkpoint ile RTX 4070 üzerinde çalışmış ve geçerli GLB üretmiştir.

Bununla birlikte zincir arayüzde başarıyla görüntülenen, proje içinde taşınabilen bir varlık akışına henüz tamamlanmış değildir. En belirgin uyumsuzluk, üretimin `generated/` altında GLB üretmesi ve `App`'in bu yolu `Viewport`'a vermesi, buna karşılık `model:read` IPC handler'ının yalnız `library/` altındaki GLB'leri okumasıdır. Dolayısıyla üretilen yol mevcut güvenlik sınırında reddedilir. İkinci önemli boşluk, `.my3d` arşivinin mevcut 20 MiB üst sınırının R4 örneğindeki yaklaşık 38.8 MiB GLB'yi içine alamamasıdır. Mevcut proje kaydı model dosyasını da arşivlemez.

Öneri: yeni bir job türü açmadan `geometry-generation` hattını tamamlayın; renderer'a dosya yolu yetkisi vermek yerine main process'te job/proje kapsamına göre çözülen opak asset kimliği kullanın. Görüntüleme erişimini, varlık saklama/taşınabilirlik kararını ve `model-quality` analizini ayrı sınırlar olarak tutun. M04 QC kaynaklarına/API'lerine dokunmayın.

## 2. İncelenen bileşenler ve mevcut sorumlulukları

| Katman | Mevcut modüller | Mevcut davranış ve M06 açısından not |
|---|---|---|
| Electron main | `electron/main.ts` | Hunyuan/Python yollarını seçer; güvenli IPC kanallarını kaydeder; görsel seçim/izin, proje oturumu, üretim çıktısı containment ve GLB header kontrollerini yürütür. `hunyuanStatus()` yalnız source ve Python dosyalarının varlığını kontrol eder; checkpoint, CUDA, bağımlılık veya gerçek inference hazır oluşunu doğrulamaz. |
| Preload / IPC | `electron/preload.ts`, `electron/secure-ipc.ts`, `electron/project-session.ts`, `src/types.ts` | `contextBridge` üzerinden dar `meshApi` sunulur. Main sender/origin kontrolü ve şema doğrulaması yapar; renderer Python executable, worker yolu veya shell argümanı seçemez. `readModel(filePath)` ise renderer'dan path kabul ettiği için mevcut model erişiminde path tabanlı bir sözleşme vardır. |
| React | `src/App.tsx` | Görsel seçer, `createJob('geometry-generation', proje)` çağırır, `onJobsUpdated` olaylarını dinler, tamamlanmış job için `jobResult(id)` ister ve `Project.generation`/`batchGenerations` alanlarını state'e uygular. Sonuç geldiğinde proje dirty olur; otomatik kaydetme yoktur. |
| JobManager | `electron/job-manager.ts`, `electron/job-queue.ts`, `electron/job-repository.ts`, `electron/job-events.ts` | UUID üretimi, FIFO, varsayılan tek eşzamanlı iş, kalıcı durum, iptal, açık retry ve kapsam izolasyonu mevcut. `running` crash sonrası `APP_INTERRUPTED` ile failed olur; queued işler açılışta durur ve kullanıcı isteğiyle devam eder. Sonuçta JSON için 1 MiB sınırı vardır. |
| Worker başlatma | `electron/worker-manager.ts` | `spawn(..., shell:false)`, doğrulanmış argümanlar, stdout satır protokolü, job ID ve progress doğrulaması, timeout, abort/kill ve mesaj sırası kontrolü vardır. Stdout toplam 1 MiB ile, stderr de 1 MiB ile sınırlandırılır; stderr renderer'a/iş kaydına aktarılmaz. |
| Hunyuan adapter | `electron/main.ts:233` ve `scripts/hunyuan-shape.py` | Main önce focus crop için Python çalıştırır, sonra aynı Python 3.10 venv'i ile worker'ı çalıştırır. Worker yerel checkpoint varsa kullanır, yoksa Hub repo kimliği ile yükleme denemesi yapar. Varsayılan 40 adım/320 octree resolution, CUDA zorunlu; yalnız shape üretir. GLB worker'ın argümanındaki output path'e yazılır. |
| GLB görüntüleyici | `src/Viewport.tsx` | Three.js `GLTFLoader.parse` ile binary GLB okur; modeli merkeze alıp ölçekler, orbit/pan/zoom, grid, ışık ve tel kafes sunar. Şu an byte'ları `meshApi.readModel(path)` ile alır. Main tarafında `model:read` path'i `libraryRoot` içine sınırlar; Hunyuan çıktısı `generatedRoot` altındadır. Bu yol uyumsuzluğu uçtan uca görüntülemeyi engeller. |
| Proje / son projeler | `src/types.ts`, `src/project-core.ts`, `electron/project-management.ts`, `electron/project-archive.ts` | `Project` tekil `generation` ve `batchGenerations` referanslarını tutabilir. `.my3d` ZIP şu an format v1'dir; yazıcı `project.json` ve placeholder dizinler yazar, kaynak/model byte'larını eklemez. Son projeler `userData/recent-projects.json` içine `.my3d` yolu/özeti olarak yazılır; model arşivlenmez. |
| M04 Quality Control | `electron/quality-*`, `electron/quality-analysis.ts`, `electron/quality-session.ts`, `src/quality-*`, `tests/quality-*` | Geometri job sonuçlarından aynı proje kapsamına bağlı opak `assetId` türetir; kaynak GLB'yi main tarafında doğrular/snapshot/hash kontrolüyle worker-thread analizine verir. Ayrı `model-quality` job ve IPC kullanır. Bu iş akışı geometri üretimi değildir ve böyle kalmalıdır. |

## 3. Kullanıcı akışı ve önerilen veri yolu

| Adım | Kullanılacak mevcut modüller | M06 ile tamamlanması gereken nokta |
|---:|---|---|
| 1. Görsel seçimi | `App.ekle`; preload `chooseImages`; main `images:choose` | Mevcut dosya diyaloğu çoklu görsel seçebilir. UI seçim adedini/single-batch davranışını açık göstermeli; üretime gidecek görseli kullanıcı görüp doğrulayabilmeli. |
| 2. Girdi doğrulaması | `assertRegularFile`, `IMAGE_EXTENSIONS`, `assertImageSignature`, `SourceAuthorization`, `requireProjectSources` | Uzantı/imza/100 MiB sınırı ve dialog yetkisi var. Kuyrukta bekleyen iş için path daha sonra okunuyor; işe başlarken kontrollü klasöre immutable input snapshot kopyalamak, seçimden inference'a kadar dosyanın değişmesi/silinmesi riskini azaltır. Snapshot'a hash ve boyut yazılmalı. |
| 3. İş oluşturma | `App.uret`, `meshApi.createJob`, `jobs:create`, `validateJobRequest`, `createScopedJobCreateIpcHandler` | `geometry-generation` zaten doğru domain türü. Renderer yalnız proje payload'ı verir; main active project ID/scope ekler, kaynak yetkisini doğrular ve işi oluşturur. Yeni `hunyuan-generation` job türü açılmamalı. |
| 4. Gerçek inference | `JobExecutor`, main `generateHunyuanGeometry`, `WorkerManager`, `scripts/hunyuan-shape.py` | Main Python 3.10.11 x64'i `runtime/hunyuan3d/Scripts/python.exe` üzerinden seçer. Girdi crop edilir, worker `cwd=projectRoot`, doğrulanmış argümanlarla `shell:false` başlar. Yerel checkpoint ve fallback davranışı ayrı ayrı readiness/telemetriyle görünür olmalı. |
| 5. Job durumu | `JobManager`, `JobEventEmitter`, `jobs:updated`, `onJobsUpdated`, İşler sayfası | Durumlar queued/running/completed/failed/cancelled, progress 0–100. Worker progress'i JobManager callback'ine dönüştürülür. UI aktif proje scope'undaki güncel durumları göstermeli; job ID main tarafından üretilir ve worker beklenen ID olarak aynı UUID'yi kullanır. |
| 6. GLB çıktısı | `generatedRoot`, `validateGlbHeader`, `validateJobResult`, `jobResult` | Worker tamamlanınca main gerçek dosyanın varlığını ve generated-root containment'i doğrular. `jobResult` yalnız küçük metadata/path sonucu taşımalı; mesh byte'ları job JSON/IPC sonucuna eklenmemeli. Renderer'a path göndermek yerine `{jobId, resultIndex}` benzeri opak istekle main'in doğrulanmış dosyayı çözmesi önerilir. |
| 7. Görüntüleme | `Viewport`, `GLTFLoader`, Three.js | Mevcut görüntüleyici korunmalı. Yeni main-side read kanalı job+active project scope'tan asset çözüp doğrulanmış GLB bytes/stream üretmeli; renderer path kabul etmemeli. Başarısız/çok büyük yükleme kullanıcıya kontrollü mesaj vermeli. |
| 8. Projeye uygulama/kaydetme | `App` job sonucu uygulaması, `saveProject`, `saveProjectAs`, `saveProjectFile` | Sonuç project state'ine eklenince dirty göstergesi ve mevcut kaydetme uyarısı kullanılmalı. Modelin `.my3d` ile taşınabilir olması için proje formatı/asset paketleme kararı gerekir; bugünkü v1 writer yalnız JSON ve placeholder içerir. |
| 9. Son projelerden açma | `rememberProject`, `listRecentProjects`, `openRecentProject`, `project:open-recent` | Son projeler listesi sadece `.my3d` dosyasını hatırlar. Proje arşivine gömülü göreli asset referansı olursa recent/reopen aynı model byte'larını geri getirebilir; dış path referansları korunursa dosya kopyalama/taşıma sonrasında bozulabilir. |
| 10. İsteğe bağlı QC | `quality:assets`, `quality:create`, `quality-session`, M04 parser/worker | Geometri completed olduktan sonra QC ayrı kullanıcı eylemiyle ayrı `model-quality` işi olmalı. Generation result'a M04 raporu yazmaya veya M04 channel/schema'larını değiştirmeye gerek yoktur. |

## 4. JobManager ve worker protokolü

### Job türü ve kimlik

Mevcut türler `geometry-generation`, `texture-generation`, `model-quality`. Hunyuan shape üretimi `geometry-generation` kapsamına giriyor; engine seçimi job type değil main-side adapter kararıdır. `JobManager.create()` UUID'yi main'de üretir; `context.id` worker'a `--job-id` ile verilir. Renderer job ID değerini uyduramaz veya process başlatma argümanını belirleyemez.

### Progress ve durum

Worker formatı `progress`, `completed`, `failed` mesajlarını destekler. Hunyuan script başlangıçta progress 5, export öncesi 95 ve sonda `completed` yayınlar. Kütüphane logları JSON dışı satır olduğundan WorkerManager tarafından protokol mesajı sayılmaz. Main, her mesajın progress'ini ordinal/batch toplamına göre 0–97 aralığına eşler; JobManager başarılı sonuçta 100'e geçirir. UI yalnız summary listesi alır, büyük `input/result` alanlarını değil.

İleride ayrıntılı aşama mesajları eklenirse `WorkerMessage` şemasındaki 160 karakter limitine ve monoton progress beklentisine uymalıdır. İlerleme yüzdesi aşamalar arasında geriye gitmemeli ve tamamlanmadan 100 gösterilmemelidir.

### İptal, timeout ve hata

`JobManager.cancel()` queued işi doğrudan cancelled yapar, running işte `AbortController` sinyali yollar; `WorkerManager` abort halinde child sürecini öldürür. Hunyuan timeout şu an 30 dakika. Windows'ta process ağacının tamamının kapandığı ve PyTorch'un abort sonrası GPU belleğini bıraktığı gerçek Electron sürecinde ayrıca test edilmelidir. Uygulama kapanışında çalışan işler abort edilir; `running` kaldıysa açılışta otomatik tekrar başlamaz.

Mevcut worker normal başarıyı protokolle bildirir; Python exception'larında script'in genel bir `try/except` yakalayıp `failed` mesajı üretmesi yoktur. Bu durumda stderr traceback WorkerManager'a protokol olarak taşınmaz, non-zero çıkış genelde `WORKER_EXIT` olur. M06 worker hata sınıflarını (CUDA yok/OOM, model indirilemedi, invalid image, export hatası, iptal) kısa ve kararlı kodlarla `failed` mesajına çevirmeli; ayrıntılı traceback yalnız main/userData tarafında sınırlı/erişim kontrollü logda tutulmalı, renderer ve kalıcı job kaydına ham path/stack eklenmemelidir.

Retry mevcut API'de açık kullanıcı talebidir ve işi aynı UUID ile yeniden kuyruğa koyar; yeni attempt kaydı oluşturmaz. Retry handler geometry job içindir. Bu davranış korunacaksa progress, result ve staging path'in retry başında sıfırlandığı test edilmelidir. Ayrı attempt geçmişi istenirse attempt ID, ana job ID'den ayrı additive metadata olmalıdır. Retry öncesi input snapshot'ın hâlâ güvenilir olması, eksik/bozuk çıktı dosyasının asset olarak kullanılmaması ve retry'nin kısmi klasörü karıştırmaması gerekir. Çıktı klasörünü main'de job ID'ye bağlı izole bir staging alanı olarak kullanıp yalnız doğrulama sonrası tamamlanmış asset saymak önerilir.

### Kurtarma

Job kayıtları `app.getPath('userData')/jobs.json` içindedir; üretilen GLB `generated/` altındadır. İkisi ayrı depolama konumları olduğundan jobs.json'ın completed demesi dosyanın hâlâ mevcut/sağlam olduğunu tek başına garanti etmez. Açılış ve sonuç gösteriminde main job sonucundaki dosya varlığı, boyut, containment ve GLB header kontrolünü tekrar etmelidir. `queued` job'lar otomatik çalıştırılmaz; UI yeniden açıldığında aynı proje scope'u etkinleştirilip kaynak izinleri yenilendikten sonra kullanıcı kuyruğu devam ettirebilir. Interrupted running iş otomatik retry edilmemeli; açık retry ve yeni job ID/state kayıt politikası testlerle sabitlenmelidir.

## 5. Worker, runtime ve dosya yaşam döngüsü

R4'te gerçek üretim şu script ve ortamla yapıldı:

- Worker: `scripts/hunyuan-shape.py`
- Python: `runtime/hunyuan3d/Scripts/python.exe` — Python 3.10.11 x64
- Model: `runtime/hunyuan3d/models/Hunyuan3D-2mini/hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors`
- Kaynak: `runtime/hunyuan3d/source`
- Gereken shape paketlerinin doğrulanan sürümleri: PyTorch 2.7.1+cu128, CUDA runtime 12.8, Transformers 4.49.0, Diffusers 0.32.2, `trimesh`, `Pillow`, safetensors ve kaynak checkout'un diğer shape import bağımlılıkları. Bunlar proje içi venv'dedir; yeni paket kurulum kararı bu tasarım görevinin dışında tutulmuştur.
- R4 inference girdi/çıktısı: `runtime/hunyuan3d/test-input/blue-ceramic-vase.png` ve `runtime/hunyuan3d/test-output/blue-ceramic-vase.glb`. Bunlar smoke-test artefaktlarıdır, kullanıcı projesinin gerçek input/output'u değildir.

Uygulama işi ise ayrı bir yol kullanıyor: main `generated/generation-<random>/processed-input.png` ve `.../geometry/mesh.glb` oluşturuyor; manifest ve crop girdisi bu klasöre yazılıyor. Python çağrısı main `WorkerManager`'ı tarafından seçilen venv'den yapılır; worker GLB'yi kendisine verilen staging path'e export eder. Test klasörünü uygulama çıktısı olarak kullanmamak doğru yaklaşımdır.

R4 worker'ın yerel checkpoint algılaması dosya varlığına bakar, yerel checkpoint yoksa `tencent/Hunyuan3D-2mini` Hub adını kullanır. Uygulama `hunyuanStatus()` checkpoint veya CUDA durumunu kontrol etmediğinden UI “hazır” görünse de inference Hub indirmesine veya runtime hatasına düşebilir. M06'da ayrı `engine:status` sözleşmesini genişletmek veya ek, bounded preflight/status kanalı tasarlamak; checkpoint pin/hash ve disk alanı/GPU önkoşullarını açık bildirmek gerekir. İlk açılışta modelin sessizce ve kullanıcı onayı olmadan indirilmesine güvenilmemelidir.

Üretim dosyası süreç kapanmadan önce geçici dosyada yazılmalı; worker başarı protokolü geldikten sonra GLB parse/header/size/mesh önkoşulu doğrulanmalı ve aynı volume içinde atomik isim değişimiyle tamamlanmış asset konumuna alınmalıdır. İptal/hata sonrası staging klasörü completed asset listesine eklenmemeli. Temizlik retention politikası ile yapılmalı; job sonucu/aktif proje/recent project tarafından referanslanan dosya silinmemelidir.

## 6. GLB görüntüleme ve performans

Three.js `GLTFLoader` zaten mevcut; ayrı viewer yazılması gerekmiyor. `Viewport` şu anda:

1. Main `readModel()` üzerinden byte alır.
2. `GLTFLoader.parse()` ile GLB'yi bellekte açar.
3. Mesh bounds merkezini alıp modeli orijine taşır, yaklaşık 2.4 birimlik viewport boyutuna ölçekler.
4. Hemisphere/directional light, grid ve OrbitControls ile gösterir; üçgen sayısını hesaplar.

M06'nın ilk işi mevcut viewer'a yeni bir render pipeline eklemek değil, binary okuma sözleşmesini generated asset için güvenli hale getirmektir. `model:read` handler'ı şu an `libraryRoot` altıyla sınırlıdır; generated path'i renderer'dan doğrudan kabul edip root kontrolünü gevşetmek güvenlik regresyonu olur. Main tarafında `{jobId, resultIndex}` veya main tarafından verilen opak `assetId` çözülmeli, etkin `projectScopeId` doğrulanmalı ve kaynağın tamamlanmış geometry job'a ait olduğu teyit edilmelidir. M04'ün kendi `quality-source` snapshot/containment akışı değiştirilmeden kalır.

GLB byte'larının IPC ile kopyalanması hem main hem renderer belleğinde dosyanın bir veya daha çok kopyasını oluşturur; R4 GLB'si yaklaşık 38.8 MiB, viewer mevcut `readModel` üst sınırı 100 MiB'dir. Büyük dosyada parse/renderer tepkisi ve tekrar render/canvas temizliği gözlenmeli. İlk aşamada mevcut typed-array API ve boyut sınırı korunabilir; gerçek üretim boyutlarında bellek sınırı aşılıyorsa daha sonra kontrollü dosya URL/protokol ya da stream yaklaşımı ayrı güvenlik tasarımıyla ele alınmalıdır. Kamera/ışık/mevcut model merkezleme korunur; generated asset yüklemesinde yükleniyor/hata durumu ve disposed geometry/material/texture lifecycle test edilir.

## 7. Proje kaydetme ve taşınabilirlik

`Project.generation` GLB ve output için path tutar; `batchGenerations` birden fazla üretim referansı tutabilir. React tamamlanan job'u state'e uygular, böylece proje dirty olur ve mevcut kaydetme/Save As uyarısı devreye girer. Main'in `saveProjectFile()` yazıcısı şu anda yalnız `project.json`, README ve boş `models/`, `textures/`, `history/`, `checkpoints/` girişleri ekler. Üretilen GLB `generated/` dizininde dışarıda kalır. Recent-projects listesi `.my3d` dosyasını hatırlar; GLB'yi ayrıca takip etmez.

Arşiv güvenlik limitleri M06 için somut blokerdir: `electron/project-archive.ts` archive en çok 20 MiB, tek giriş 5 MiB, toplam açılmış içerik 8 MiB sınırı koyuyor; `readProjectJsonFile()` arşivin tamamını buffer olarak okur. R4 GLB'si 40,666,068 bayttır. Sadece metadata alanına absolute `glbPath` kaydetmek mevcut davranışı sürdürür ama proje başka bilgisayara/klasöre taşınınca modeli taşımaya yetmez. `sceneData.objects` da şu an boş placeholder'dır ve açılışta non-empty scene data reddedilir; henüz uygulanmamış scene graph'ı kullanarak modeli saklamak doğru değildir.

**Önerilen taşınabilir format tasarımı:** mevcut v1 okuyucuyu geriye dönük tutup v2 `.my3d` container tanımlamak; her completed modeli `models/<opaque-asset-id>.glb` gibi güvenli göreli ZIP girdisinde saklamak; generation metadata'da yalnız göreli archive asset ID, boyut, SHA-256 ve kaynak job kimliği bulundurmak. Arşiv açılırken normalize edilmiş path, duplicate/case collision, symlink, entry/count/uncompressed total, compression ratio, GLB signature/header, checksum ve disk alanı sınırları doğrulanmalı. 40 MiB+ varlık için mevcut tüm-archive-buffer yaklaşımı ve 20/5/8 MiB limitleri yeniden tasarlanmalı; kontrollü disk staging/streaming ve atomik save-as adımı uygulanmalı. V1 projeler açılmaya devam etmeli; boş olmayan proje scene data şartı değişmeden bırakılmalı. Kaynak fotoğrafın arşive eklenmesi ayrı ürün kararıdır; bugün source image referansları mutlak filesystem path olarak kalır.

Bu karar verilmeden önce bir alternatif de değerlendirilebilir: `.my3d` yanına sidecar asset directory. Sidecar v1 formatını korur ama `.my3d` tek başına taşınabilir olmaz, Save As/kopyalama/rename/recent recovery daha karmaşıktır. Kullanıcının proje ile birlikte taşınabilirlik hedefi için v2 embedded asset yolu daha tutarlıdır.

## 8. M04 Quality Control koruması ve uyumluluk

M04 mevcut `geometry-generation` sonucundan project scope/job/index bileşimiyle `assetId` üretir; M04 IPC renderer'dan dosya yolu değil `assetId`, profil ve analyzer version alır. Main aynı active scope içinde tamamlanmış generation sonucunu çözümler, `generatedRoot` containment ve `quality-source` dosya snapshot/hash kontrolü yapar, GLB byte'larını `electron/quality-worker.ts` worker-thread analizine verir. Bu ayrım korunmalıdır:

- `model-quality` yeni bir generation job değildir; generation'ın tamamlanmasının ardından ayrı, kullanıcı tarafından başlatılan analiz işidir.
- Generation result kaydedilirken M04 analiz raporu uydurulmamalı veya eski heuristik `qualityReport` ile karıştırılmamalıdır. UI'da varsa legacy üretim istatistiği ve M04 analizi ayrı isim/alan/iş akışı olmalıdır.
- M04 `quality-*` dosyaları, IPC'leri, job şeması/API'leri ve testleri bu entegrasyon planında değişiklik kapsamı dışıdır.
- M04 parser limitleri 500,000 vertex ve 1,000,000 triangle; R4 örnek GLB 1,129,613 vertex / 2,259,160 face içerdiğinden mevcut kalite analiz API'si bunu `FILE_LIMIT_EXCEEDED` ile reddeder. M06 aynı modelin QC tarafından analiz edilebileceğini varsaymamalıdır. Bu entegrasyon için kabul kriteri, model viewer'da açılabilir olmasıdır; QC uyumluluğu ayrı bir gate olarak kullanıcıya “bu dosya mevcut analiz sınırını aşıyor” biçiminde açıklanmalıdır. QC limitlerini artırmak/analiz çekirdeğini değiştirmek bu görevin ve M04'ün kapsamı dışıdır.

## 9. Risk analizi

| Risk | Olasılık | Etki | Önlem |
|---|---|---|---|
| VRAM yetersizliği veya başka GPU işinin belleği tüketmesi | Orta | Yüksek: inference OOM/worker exit | RTX 4070 R4 gözlemi yaklaşık 5.1 GiB ek kullanım gösterir; başka kartlar/arka plan işleri değişkenlik yaratır. Başlamadan CUDA/GPU/VRAM preflight, tek concurrency, OOM hata kodu, kullanıcıya kısa açıklama, retry öncesi GPU bellek temizliği ve farklı çözünürlük profili ancak ölçümlü olarak eklenmeli. |
| Checkpoint eksik/yanlış sürüm veya internet fallback'i | Orta | Yüksek | Hazır durumu gerçek pinned checkpoint/revision/hash'e bağla; otomatik üretim sırasında sessiz Hub indirme yapma. İndirici ile inference'ı ayır, cache/checkpoint yoksa açık kurulum talimatı döndür. |
| Worker exception/çökmesi ve yetersiz tanı | Orta | Yüksek | Python try/except ile sınırlı `failed` protokolü; stderr/traceback'i renderer'dan uzak tut, kontrollü log rotasyonu/1 MiB sınırı ve job ID korelasyonu; exit-code, timeout ve mesaj yokluğu için ayrı test. |
| IPC progress/result kaybı veya geç gelen event'in yanlış projeye uygulanması | Düşük-Orta | Yüksek | UUID + active projectScopeId doğrula; event sonrası UI `jobs()` ile state reconcile etsin; tamamlanan sonucu yalnız aynı project ID/path oturumunda uygula; result'ı tekrar okuma idempotent olsun. Mevcut `App` path/id stale guard'ını koru. |
| Dosya yolu traversal, symlink/junction veya renderer'ın arbitrary local read yapması | Düşük | Kritik | Renderer'a `generatedRoot` path yetkisi verme; opak asset ID/job result index kullan, main tarafında job scope + generated root + normal file + GLB sınırı doğrula. Mevcut `model:read` root check'ini gevşetme. |
| Büyük GLB IPC ve Three.js bellek/parse yükü | Orta | Yüksek | R4 40.7 MB; read/GLB limitini açık tut, tek görüntüleme, loading/error durumları, cleanup/dispose, ölçümlü performans testi; üst limitte kontrollü hata. |
| `.my3d` arşiv limitlerinin GLB'yi dışarıda bırakması/format uyumsuzluğu | Yüksek | Yüksek | V1'i geriye dönük destekle; V2 embedded asset ve yeni bounded streaming limits için migration/security tests yaz. Arşiv içeriği verify edilmeden original projeyi overwrite etme; aynı volume temp+atomic rename. |
| Kaynak görüntünün kuyrukta değiştirilmesi/silinmesi veya yetkinin yeniden açılışta düşmesi | Orta | Orta-Yüksek | Job başlangıcında revalidate, input snapshot/hash al; UI retry'da gerekirse yeniden seçtir. Proje içindeki kaynak path'in taşınabilir olmadığı kullanıcıya açık olsun. |
| İptal sırasında Windows process/GPU kaynağının kalması | Orta | Yüksek | `WorkerManager` kill ve shutdown akışını gerçek Windows Electron testinde doğrula; cancellation acknowledgement/timeout sonrası terminal job durumunu ve stale output cleanup'ı denetle. |
| M04 QC limitini aşan üretim | Yüksek (R4 çözünürlüğünde) | Orta | M04'ü değiştirmeden limit üstünü UI'da desteklenmiyor göster; generation viewer çalışmasını QC sonucu ile karıştırma. Gelecekte çözünürlük/decimation ayrı ve açık kullanıcı tercihi olmalı. |
| Retry veya app crash sonrası kayıp/stale file reference | Orta | Orta | Job ID tabanlı izole output, atomik publish, open/retry preflight ve dosya var/hash kontrolü; garbage collector yalnız referanssız eski output'ları retention sonrası silsin. |

## 10. Önerilen M06 uygulama aşamaları

Sıra bağımlılık esaslıdır. Dosya isimleri hedef kapsamı gösterir; bu rapor sırasında hiçbir kod dosyası değiştirilmedi.

| Aşama | Amaç | Muhtemel değişecek / yeni dosyalar | Test ve kabul kriteri | Geri dönüş |
|---|---|---|---|---|
| M06.1 — Contract ve güvenli asset çözümleme | Generation result/job/index ile renderer viewer arasında path'siz sözleşme kur; yeni job type ekleme. | Değişecek: `src/types.ts`, `electron/preload.ts`, `electron/main.ts`, gerekirse `electron/project-session.ts`. Yeni: küçük `electron/generated-assets.ts` resolver/validator (ancak net sınır varsa). M04 quality modülleri yok. | Unit test: doğru active scope job'u açılır; başka scope, queued/failed job, invalid index, traversal, symlink, 100 MiB üstü ve bozuk GLB reddedilir. IPC test: renderer path gönderemez. Kabul: generated GLB `Viewport` read sınırından geçer; library read sözleşmesi kırılmaz; M04 API'si aynı kalır. | Yeni IPC'yi geri al; mevcut library-only `readModel` korunur. Job ve `.my3d` kayıtları değişmeden kalır. |
| M06.2 — Worker/preflight/hata protokolü | Runtime/weight readiness'ini gerçek hale getir; hata ve iptal sonuçlarını tutarlı hale getir. | Değişecek: `electron/main.ts`, `electron/worker-manager.ts` yalnız gerekirse tanısal hook, `scripts/hunyuan-shape.py`, `src/types.ts` EngineStatus. Yeni: worker protocol tests, gerekirse `electron/hunyuan-runtime.ts`. Setup/checkpoint dosyaları M06 boyunca yeniden kurulmaz. | Python unit: runtime/checkpoint bilgisi; protokol testleri success/progress/failed/timeout/abort; CUDA GPU smoke; no-download fail davranışı. Kabul: readiness eksik checkpoint'i “ready” göstermez; stable error code görünür; traceback renderer/job summary'ye sızmaz. | Yeni status alanlarını optional tut; eski `ready/sourcePresent/runtimePresent` kullanımı çalışır. Worker adapter yalnız Hunyuan işinde geri alınabilir. |
| M06.3 — UI generation akışını tamamla | Görsel başına/single-batch seçim, aktif job durumu, cancel/retry, sonuç seçimi ve viewer güncellemesini bağla. | Değişecek: `src/App.tsx`, `src/Viewport.tsx`, `src/types.ts`, `src/styles.css`. Yeni: küçük generation view/UI component ve `tests/generation-ui.test.tsx`. | Renderer tests: loading/progress/error/cancel/retry, stale project event, batch result seçimi; existing JobManager tests. Electron smoke: real job end-to-end, progress, GLB open, no texture. Kabul: tamamlanan model mevcut Three viewport'ta açılır; kullanıcı açık feedback alır; project dirty state doğru. | Feature flag veya UI'dan yeni launch control'ünü kapat; API ve job records backward compatible bırakılır. |
| M06.4 — Proje varlık sözleşmesi / v2 kararı ve implementasyonu | GLB ve generation metadata'yı `.my3d` ile taşınabilir yap; V1 okuyucuyu koru. | Değişecek: `src/project-core.ts`, `src/types.ts`, `electron/project-management.ts`, `electron/project-archive.ts`, `electron/security.ts`, `electron/main.ts`, `src/App.tsx`, `docs/project-format.md`. Yeni: bounded archive streaming/asset helper ve fixture tests gerekebilir. QC dosyaları kapsam dışı. | Test: v1 open/save uyumluluğu, v2 round-trip (R4 boyutlu GLB), checksum mismatch, oversized/archive bomb, duplicate/case path, symlink, corrupt GLB, disk failure atomicity, Save As/recent reopen ve moved project. Kabul: tek `.my3d` ile generation mesh taşınır ve tekrar görüntülenir; failure original arşivi bozmaz. | V1 okuma ve mevcut save formatı saklanır; V2 yazmayı kapatıp yeni dosya oluşturmayı durdur, var olan dosyalar atomik kaydetme nedeniyle bozulmadan kalır. V2 yayımlandıktan sonra destructive downgrade yapılmaz. |
| M06.5 — Güvenlik, performans, kurtarma ve kabul | UI/worker/storage birleşimini gerçek Windows ortamında doğrula; GC/log/cleanup sınırlarını tamamla. | Değişecek: `electron/main.ts`, `electron/job-manager.ts` yalnız eksik lifecycle noktaları; tests. Yeni: `tests/generation-integration.test.ts`, opsiyonel GPU smoke script. | WorkerManager gerçek child process ile cancel/timeout/crash; 40 MB+ GLB viewer RSS/parse; archive Save As/reopen; queued/running restart; generated orphan GC; tüm TypeScript, Vitest, build ve M04 regressions. Kabul: gerçek GPU inference -> viewer -> save -> close -> recent reopen -> viewer; M04 mevcut suite değişmeden geçer. | Cleanup/GC default disabled; yeni lifecycle jobs opt-in; app code rollback yaparken `.my3d` V1 open/save ve mevcut jobs.json korunur. |

### Uygulama sırasıyla ilgili karar noktası

M06.1 başlamadan önce ürün sahibi `.my3d` v2 embedding ile sidecar arasında taşınabilirlik kararını onaylamalı; mevcut hedef “proje dosyasıyla birlikte taşınabilir model” ise bu rapor v2 embedding'i önerir. Archive limit ve streaming güvenlik tasarımı, proje kodu değişmeden önce ayrı test fixture'larıyla netleştirilmelidir. M06.2 ve M06.3 ilerlerken v1 serialization değiştirilmeden mevcut generation viewer akışı test edilebilir; v2 storage işine geçiş ayrı faz olmalıdır.

## 11. Nihai kararlar

- **Genel mimari değerlendirmesi:** Main-owned process/job mimarisi ve R4'te kanıtlanmış Hunyuan runtime gerçek üretimi destekleyecek seviyede. Worker/job entegrasyonunun önemli bölümü zaten kodlanmış; görüntüleme ve kalıcı/taşınabilir proje varlığı eksik.
- **Entegrasyona hazır bileşenler:** Hunyuan Python worker/runtime/checkpoint; `geometry-generation` JobType; JobManager FIFO/progress/cancel/retry/recovery; güvenli preload/IPC temeli; görsel seçme/validation; Three.js GLTFLoader; `.my3d` v1 ve son projeler altyapısı; ayrı M04 QC akışı.
- **Eksik bileşenler:** generatedRoot varlıkları için path'siz, scope-korumalı viewer read API'si; gerçek checkpoint/CUDA preflight; yapılandırılmış worker hata/log yolu; project taşınabilir output depolama ve büyük ZIP için V2/streaming limitleri; büyük GLB için viewer performans doğrulaması.
- **Kritik riskler:** `model:read` generated GLB'yi library path sınırı nedeniyle açamaz; `.my3d` 20 MiB sınırı R4 GLB boyutundan küçük; R4 geometrisi M04 analizindeki 500k vertex/1m triangle sınırını aşıyor; worker traceback şu an kullanıcıya güvenli biçimde sınıflanmış hata olarak yansımıyor.
- **Önerilen M06 uygulama sırası:** contract/path güvenliği → runtime/status ve worker error/cancel → UI generation/viewer → `.my3d` taşınabilir asset v2 → Windows GPU/IPC/storage/recovery tam uçtan uca kabul.
- **İlk kodlama aşaması önerisi:** M06.1'de main-process generated asset resolver + opak `jobId/resultIndex` tabanlı preload API ve testler. Bu, bugünkü viewer'ın ana engelini çözer ve renderer'ın arbitrary file path erişimini genişletmeden üretim GLB'sini açar.
- **PASS / FAIL kararı:** **PASS (mimari inceleme ve tasarım teslimatı).** M06 gerçek üretim entegrasyonu henüz tamamlanmadığı için uygulama/ürün kabulü **FAIL / beklemede** durumundadır; ana sebep generated GLB'nin mevcut `model:read` root kısıtından geçememesi ve `.my3d` içinde taşınamamasıdır.

## 12. Başlangıç ve bitiş Git doğrulaması

Görev başında branch `feature/m04-quality-control`, HEAD `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b` idi. Başlangıç `git status --short --branch`:

```text
## feature/m04-quality-control...origin/feature/m04-quality-control
 M electron/main.ts
 M scripts/hunyuan-shape.py
 M scripts/setup-hunyuan3d.ps1
?? docs/M00_ENVIRONMENT_RECOVERY.md
?? docs/M00_HUNYUAN_FIRST_GENERATION.md
?? docs/M00_HUNYUAN_RUNTIME.md
?? docs/M00_RECOVERY_AUDIT.md
?? scripts/download-hunyuan3d-shape.py
```

Bu görev başında mevcut olan değişiklikler kullanıcı çalışma ağacının parçası olarak korundu. Görev sonunda aynı branch ve HEAD'de yalnız bu yeni rapor untracked olarak eklendi. Kaynak kod diff'i oluşmadı; R4'ten kalan `electron/main.ts`, `scripts/hunyuan-shape.py`, `scripts/setup-hunyuan3d.ps1` değişiklikleri aynen duruyor. M04 `electron/quality-*`, `src/quality-*`, `tests/quality-*` ve `docs/QUALITY_CONTROL.md` dosyalarında değişiklik yoktur. Commit, push veya branch işlemi yapılmadı.
