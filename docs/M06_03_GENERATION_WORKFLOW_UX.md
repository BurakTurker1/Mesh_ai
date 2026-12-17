# M06-03 — Generation Workflow & UX

Tarih: 2026-12-17 (Europe/Istanbul)
Proje: `C:\Mesh\Mesh_ai`
Karar: **PARTIAL PASS**

> Bu rapor M06-03 ilk doğrulama turunun kısmi sonucudur. Kalan `.my3d` save/reopen ve tepe VRAM kontrolleri tamamlandı; son karar için [M06-03-R1 Final Verification](M06_03_R1_FINAL_VERIFICATION.md) raporuna bakın.

## 1. Başlangıç Git durumu

- Branch: `feature/m04-quality-control`
- HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`
- Başlangıç çalışma ağacında M00/M06 dosyalarına ait çok sayıda mevcut değişiklik vardı. Bunlar korundu.
- `tests/quality-integration.test.ts` başlangıçta zaten değiştirilmişti; bu görevde değiştirilmedi. Branch değiştirilmedi; commit, push, reset, clean veya checkout yapılmadı.

## 2. Mimari değerlendirme ve önceden çalışan özellikler

Mevcut `JobManager` kuyruk, gerçek durum/progress, kalıcı job geçmişi ve worker iptalini zaten sağlıyordu. `WorkerManager` Hunyuan shape worker'ını job kimliğiyle başlatıyor; generation IPC'si geçerli proje oturumunu doğruluyor. Job kayıtları mevcut repository üzerinden saklanıyor. R3 masaüstü testinde Electron, görsel seçimi, gerçek inference ve Three.js görünümü; ayrıca `.my3d` kaydetme/yeniden açma daha önce doğrulanmıştı. Bu altyapılar yeniden yazılmadı.

Mevcut genel `retry()` aynı job kaydını tekrar kullanıp eski sonucu üzerine yazıyordu. Bu generation geçmişini koruma gereksinimini karşılamadığından yalnız geometri üretimi için ayrı `retryGeneration()` eklendi; QC retry yolu ve API davranışı olduğu gibi bırakıldı.

## 3. Değişiklikler

- `src/job-types.ts`: Eski kayıtlarla uyumlu isteğe bağlı `retryOf` ilişkisi eklendi; UUID ve kendine referans doğrulaması var.
- `electron/job-manager.ts`: Başarısız/iptal edilmiş geometri job'ı için önceki kaydı koruyan, yeni UUID oluşturan ve `retryOf` ile ilişkilendiren retry metodu eklendi.
- `electron/main.ts`: `jobs:retry` generation retry metoduna bağlandı. QC retry aynı generic metotta kaldı.
- `src/App.tsx`: Job geçmişine GLB yolunu ve sonuç yükleme hatasını ekler; aktif generation sırasında eski modeli gizler; durum, gerçek aşama/yüzde, süre, worker, hata ve GLB bilgilerini gösterir.
- `src/Viewport.tsx`: GLB yüklenirken ve yükleme başarısız olduğunda ayrı, anlaşılır durum gösterir; eski async yüklemelerin yeni proje görünümünü bozmasını önler.
- `src/styles.css`: Viewport yükleniyor/hata mesajları için görünüm stilleri eklendi.
- `tests/job-manager.test.ts`: Generation retry'nin yeni ID üretmesi, eski başarısız job'ı koruması ve persistence/reload davranışı testi eklendi.

## 4. Arayüz ve gerçek UI akışı

Windows masaüstü Electron uygulamasında `MODEL.jpg` native dosya dialoguyla seçildi, renderer önizlemesi göründü ve generation job oluşturuldu. Job ilk olarak `queued` durumunda gösterildi; “Bekleyen kuyruğu başlat” sonrasında `running` oldu. UI worker'dan gelen gerçek aşamaları (`Görsel 1 hazırlanıyor`, `Model worker başlatıldı`) ve gerçek progress değerlerini (%6, %9, %100) gösterdi; tahmini yüzde kullanılmadı.

- Job ID: `b74faf1e-7533-4cfd-ae01-2760e0609114`
- Worker: `worker-29992`
- UI zamanları: 17.12.2026 01:14:54–01:15:59; job süresi **1 dk 4 sn**
- Son durum: `completed`; UI başarı mesajı verdi.
- UI'de üretilen model viewport'ta yüklendi ve **724.788 üçgen** gösterildi.

Job geçmişi ekranı job tipi, durum, aşama, gerçek progress, oluşturulma/başlangıç/bitiş zamanları, süre, worker, Job ID, hata ayrıntısı ve tamamlanan GLB'ye ayrılmış alanları gösteriyor. İptal beklerken buton `İptal ediliyor…` olarak güncelleniyor. Başarısız generation için tekrar deneme yeni job kaydı oluşturuyor; önceki kayıt `retryOf` ilişkisiyle görünür kalıyor. QC retry mantığı değişmedi.

## 5. Gerçek Hunyuan3D üretimi ve GLB doğrulaması

- Girdi: Native dialog ile seçilmiş `MODEL.jpg`; worker kopyaları `generated/generation-CVYM1q/source-input.jpg` (18.759 bayt) ve doğrulanmış `processed-input.png` (202.961 bayt).
- Checkpoint: R4'te doğrulanmış yerel `Hunyuan3D-DiT-v2-mini-Turbo`, `runtime/hunyuan3d/models/Hunyuan3D-2mini/hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors`. İndirilmedi/değiştirilmedi.
- Runtime: CPython 3.10.11 x64, PyTorch 2.7.1+cu128, CUDA runtime 12.8, NVIDIA GeForce RTX 4070 (12.282 MiB toplam VRAM).
- Gerçek GLB: `generated/generation-CVYM1q/geometry/mesh.glb`, **13.054.004 bayt**.
- `trimesh` ile Python runtime'da parse sonucu: 1 mesh, **362.980 vertex**, **724.788 face**; boş değil; tüm koordinatlar sonlu. Bounds min `[-0.9991003, -0.9762792, -0.7281896]`, max `[1.0037072, 0.9004586, 0.7290620]`.
- Three.js viewport yüklemesi: PASS; UI aynı üçgen sayısını gösterdi.
- Bu job sırasında tepe VRAM örnekleyicisi çalışmadı. Üretim sonrasındaki `nvidia-smi` örneği 1.737 MiB kullanım / 12.282 MiB toplam gösterdi; bu değer inference tepe kullanımı değildir. R4'ün ayrı ölçümü tepe 6.495 MiB idi ve bu çalışmanın ölçümü olarak sunulmuyor.

## 6. Job lifecycle, retry/cancel ve persistence testleri

- Job oluşturma ve kimlik: PASS; canlı UI job ID'si JobManager geçmişinde aynı kaldı.
- Queued → running → completed ve gerçek progress: PASS; canlı masaüstü UI'si.
- Failed/cancelled generation retry: PASS; yeni UUID, eski kayda `retryOf`, eski kaydın korunması ve repository üzerinden reload birim testi.
- Cancel: PASS; mevcut JobManager/WorkerManager iptal davranışı test paketindeki testlerle doğrulandı. Bu çalışmada canlı inference'ı iptal etmedim.
- Job geçmişi persistence/reload: PASS; ilgili JobManager testleri.
- Uygulama yeniden açılışında job geçmişi: repository/persistence testleri PASS. Bu görev sırasında Electron uygulaması yeniden başlatılarak job listesi ayrıca UI'den tekrar kontrol edilmedi.
- `.my3d` kaydetme ve yeniden açma: önceki R3 masaüstü doğrulamasında PASS (arşive GLB gömülmesi ve yeniden açıldığında viewport yüklemesi belgeli). Bu görevde tamamlanan yeni modeli kaydetmeyi tekrar denedim; native Kaydet eyleminden sonra UI erişilebilirliği kayboldu, ardından proje düğmeleri devre dışı göründü. Bu nedenle **bu yeni job için kaydetme/yeniden açma tekrarı doğrulanamadı**; R3'teki önceki doğrulama korunuyor.

## 7. Otomatik kontroller

| Komut | Sonuç |
|---|---|
| `npm run typecheck` | PASS, exit 0 |
| `npx vitest run tests/job-manager.test.ts` | PASS, 49/49 |
| `npm test` | PASS, 138 geçti, 4 atlandı, 0 başarısız |
| `npm run build` | PASS; Vite ana chunk için mevcut 500 kB üstü uyarı devam ediyor |
| `git diff --check` | PASS |

Atlananlar: Hunyuan opt-in entegrasyon testi varsayılan çalıştırmada GPU başlatmadı; Windows izinleri nedeniyle hard-link/symlink tabanlı testler skip edildi. Testler kaldırılmadı/zayıflatılmadı. Mevcut çalışma ağacı önce de değişiklik içerdiğinden sonuç başlangıç kirli çalışma ağacına kıyasla raporlanmalıdır.

## 8. M04 ve bilinen sınırlamalar

Bu görevde M04 Quality Control kaynaklarına, API davranışına veya testlerine değişiklik yapılmadı. `tests/quality-integration.test.ts` içindeki mevcut diff başlangıçtan beri vardı. Tam test paketi QC testlerini çalıştırdı; platform izinlerine bağlı senaryolar skip oldu.

Kalan doğrulama: bu yeni generation sonucunu `.my3d` içine kaydedip yeniden açma native dialog nedeniyle bu oturumda tamamlanamadı. Canlı generation retry ve cancel buton etkileşimleri yerine JobManager testleri kullanıldı; gerçek üretimin kendisi UI'den tamamlandı. Retry sırasında yeni Job ID gösterimi UI bağlantısında mevcut ve backend ilişkisi test edildi, ancak canlı başarısız UI job'ıyla uçtan uca tekrar denenmedi. Inference tepe VRAM ölçümü bu koşuda alınmadı.

## 9. Git kapanış durumu ve karar

- Bitiş branch/HEAD başlangıçla aynı: `feature/m04-quality-control` / `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`.
- Önceden mevcut kullanıcı değişiklikleri korundu; M04'ün başlangıçtaki dirty dosyası da bu milestone'da değiştirilmedi.
- Commit/push yapılmadı. Rapor `docs/M06_03_GENERATION_WORKFLOW_UX.md` eklendi.

**PARTIAL PASS** — Gerçek UI job lifecycle/progress, Hunyuan3D inference, geçerli GLB doğrulaması ve viewport görüntüleme tamamlandı. Retry/history/cancel backend davranışı test edildi. Fakat yeni üretilen GLB için `.my3d` kaydetme/yeniden açma bu oturumda doğrulanamadı; bu yüzden tam kabul için PASS denmiyor.
