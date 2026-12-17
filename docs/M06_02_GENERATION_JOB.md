# M06-02 — Görsel Seçimi ve Gerçek Generation Job Entegrasyonu

Tarih: 2026-12-17
Proje: `C:\Mesh\Mesh_ai`
Branch: `feature/m04-quality-control`
Başlangıç HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`

> Bu rapordaki UI kabulindeki FAIL, o tarihteki sandbox Electron başlangıç engelini anlatan tarihsel sonuçtur. Native Windows UI'den generation, gerçek GLB ve `.my3d` yeniden açma daha sonra [M06-02-R3](M06_02_R3_RUNTIME_RECOVERY.md) ve [M06-03-R1](M06_03_R1_FINAL_VERIFICATION.md) içinde PASS olarak doğrulandı.

## Karar

**FAIL (ürün kabulü); gerçek worker entegrasyonu PARTIAL olarak doğrulandı.** JobManager ve WorkerManager üzerinden gerçek RTX 4070 inference tamamlandı, GLB doğrulandı ve `.my3d` v2 içine kaydedilip tekrar açıldı. Ancak Electron uygulaması bu ortamda `2147483651` çıkış koduyla hemen kapandığı için UI üzerinden görsel seçme ve üretimi başlatma doğrulanamadı. Tam test paketinde ayrıca sandbox kaynaklı bir hard-link testi hatası var.

## Gerçek üretim sonucu

- Kullanılan worker: `scripts/hunyuan-shape.py`; Python: `runtime/hunyuan3d/Scripts/python.exe` (Python 3.10.11 x64).
- Checkpoint: `runtime/hunyuan3d/models/Hunyuan3D-2mini/hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors`; R4'te doğrulanmış mevcut yerel checkpoint kullanıldı, indirme veya ortam değişikliği yapılmadı.
- R4 ön kontrolünde doğrulanan runtime: PyTorch 2.7.1+cu128, CUDA 12.8. GPU: NVIDIA GeForce RTX 4070, 12,282 MiB toplam VRAM.
- Girdi: `runtime/hunyuan3d/test-input/blue-ceramic-vase.png`; test sırasında kopyası `generated/m06-02-real-1797455948508/source.png` altına alındı.
- Job türü `geometry-generation`; gerçek UUID `dba3ca5b-b704-47e1-9ca4-5e679ee93e84`. Job `completed`, progress `100` oldu; worker'a aynı job UUID'si aktarıldı.
- Çalışma süresi: 63.3 saniye (test çalıştırma raporundaki süre; başlangıç ve model yükleme dahil).
- GLB: `generated/m06-02-real-1797455948508/geometry/mesh.glb`, 40,666,068 bayt. Gerçek yerel checkpoint yüklendi ve shape pipeline 40 diffusion adımı ile çalıştı.
- Mesh parse sonucu: 1 mesh, 1,129,613 vertex, 2,259,160 face. Boş değil; tüm koordinatlar sonlu. Bounding box min `[-1.0006673, -1.0011801, -1.0008330]`, max `[0.9935980, 0.9951275, 0.9945896]`.
- Aynı GLB `generated/m06-02-real-1797455948508/result.my3d` içine gömüldü (14,926,945 bayt); proje tekrar açıldı, gömülü asset hash'iyle okundu ve GLB başlığı/boyutu eşleşti.
- `nvidia-smi` inference sonrasında RTX 4070 kullanımını 1,506 MiB gösterdi. Inference anlık tepe VRAM ölçümü bu koşuda örneklenmedi; R4 raporu yaklaşık 5.1 GiB ek kullanım kaydetmişti.

## Generation akışı ve dosya değişiklikleri

- Native Electron dosya diyaloğu için Hunyuan'a uygun resim uzantıları eklendi. Dosya normal dosya olmalı, 16 bayttan büyük ve 100 MiB veya daha küçük olmalı; uzantı ile gerçek imza eşleşmeli. PNG/JPEG/WEBP/TIFF/BMP kabul edilir. RAW formatları worker/Pillow uyumluluğu nedeniyle kabul edilmez.
- Main process Pillow ile görseli doğrular ve EXIF yönünü hesaba katarak 512 px önizleme üretir. Renderer'a `imagePreview(filePath)` preload API'si eklendi; keyfî dosya sistemi API'si verilmedi.
- Mevcut `geometry-generation` tipi kullanılır. Main, işe başlarken girdi görselini generation job çalışma alanına snapshot olarak alır. Python worker aynı JobManager kimliği ve WorkerManager protokolüyle başlar; geometry görünümünde worker'dan gelen aşama metni gösterilir, sahte yüzde kullanılmaz.
- Hunyuan worker yapılandırılmış hata durumları döndürür; worker stderr teknik logda job ID ile ilişkilendirilir, kullanıcıya kontrollü hata mesajları gösterilir.
- Gerçek inference'ı başlatan opt-in entegrasyon testi `tests/hunyuan-generation.integration.test.ts` olarak eklendi. `M06_REAL_HUNYUAN=1` ile yalnızca açıkça istenince GPU inference çalıştırır.

Değiştirilen/oluşturulan M06-02 dosyaları: `electron/main.ts`, `electron/preload.ts`, `electron/security.ts`, `electron/job-manager.ts`, `electron/worker-manager.ts`, `scripts/hunyuan-shape.py`, `src/App.tsx`, `src/types.ts`; yeni `electron/image-selection.ts`, `tests/image-selection.test.ts`, `tests/hunyuan-generation.integration.test.ts`, bu rapor.

M06-01 proje/GLB depolama altyapısı yeniden tasarlanmadı. Python ortamı ve checkpoint değiştirilmedi; bağımlılık kurulmadı.

## Test sonuçları

- `M06_REAL_HUNYUAN=1 npx vitest run tests/hunyuan-generation.integration.test.ts`: **başarılı**, gerçek GPU inference, JobManager ID/durum, WorkerManager çağrısı, GLB ve `.my3d` save/reopen doğrulandı.
- Mesh doğrulaması: **başarılı**, Python trimesh parse, geometri sayıları, finite koordinatlar ve bounds kontrol edildi.
- `npx tsc --noEmit`: **başarılı**.
- `npm test`: **137 geçti, 3 atlandı, 1 başarısız** (16 dosya). Başarısız: `tests/quality-integration.test.ts` içindeki hard-link senaryosu. Windows sandbox `fs.linkSync` için `EPERM` döndürdü (test satırı 86). Test veya M04 kaynakları değiştirilmedi.
- `npm run build`: **başarılı**. Vite mevcut büyük renderer chunk'ı için 500 kB uyarısı verdi; Electron main/preload/quality worker build edildi.
- `git diff --check`: **başarılı**.
- M04 `electron/quality-*`, `src/quality-*`, `tests/quality-*` ve `docs/QUALITY_CONTROL.md`: değişiklik yok.
- Önceki M06-01 raporundaki tam paket sonucu 136 geçti / 1 atlandı olarak kaydedilmiş. Bu koşuda test sayısı artmış; tek yeni çevre kaynaklı hata hard-link iznidir.

## Sınırlamalar ve kalan işler

- `npm run dev` Vite'i başlattıktan sonra Electron `2147483651` (`0x80000003`) koduyla hemen kapandı; doğrudan Electron çalıştırma denemesi de pencere açmadı. Bu nedenle gerçek native dialog akışı, renderer önizlemesi ve UI üzerinden job başlatma gözlemlenemedi. Otomatik imza doğrulama ve worker/job testi UI doğrulamasının yerini tutmuyor.
- Gerçek worker entegrasyon testi JobManager/WorkerManager'ı gerçek süreç ve GPU ile çalıştırır; Electron main IPC oturumunu tıklama yoluyla kapsamaz.
- İnference tepe VRAM değeri örneklenmedi. Sonraki kabul koşusunda Electron başlatma hatası giderilmeli; native görsel seçimi ve job akışı UI'dan denenmeli ve inference sırasında GPU belleği örneklenmelidir.
- Test artefaktları `generated/` altında bırakıldı; bu dizin Git tarafından ignore edilir. M04 QC API veya QC testlerinde değişiklik yapılmadı.

## Git durumu

Başlangıç branch ve HEAD korundu; branch `feature/m04-quality-control`, HEAD `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`. Başlangıçta var olan kullanıcı değişiklikleri muhafaza edildi. M06-02 değişiklikleri yukarıdaki dosyalarla sınırlı; M04 dosyaları değişmedi. Commit veya push yapılmadı.
