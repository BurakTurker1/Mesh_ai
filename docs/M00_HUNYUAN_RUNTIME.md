# M00-R3 — Hunyuan3D Runtime Hazırlığı ve GPU Doğrulaması

Denetim tarihi: 2026-12-16
Proje: `C:\Mesh\Mesh_ai`
Branch: `feature/m04-quality-control`
Başlangıç HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`

## Sonuç özeti

**Shape-only Hunyuan3D runtime hazır ve GPU/worker zinciri model checkpoint'i indirmeden doğrulandı.** Gerçek model üretimi bu görevde yapılmadı; ilk üretimde gerekli ağırlıklar henüz indirilmemiştir.

## 1. Resmî uyumluluk ve seçilen sürümler

- Tencent deposu README'si Windows'u desteklenen işletim sistemi olarak listeliyor ve PyTorch'u resmî PyTorch kaynağından ayrı kurmayı söylüyor. Shape API'si `hy3dgen.shapegen.Hunyuan3DDiTFlowMatchingPipeline` olarak gösteriliyor. Texture için ayrı `custom_rasterizer` ve `differentiable_renderer` kurulum adımları vardır; bu görevde bunlar çalıştırılmadı. [Tencent Hunyuan3D-2 README](https://github.com/Tencent-Hunyuan/Hunyuan3D-2/blob/main/README.md)
- README kesin Python sürümü sabitlemiyor. Mevcut makinede Python 3.10.11 x64 vardı; resmî PyTorch sürüm tablosunda PyTorch `2.7.1` + `torchvision 0.22.1` + CUDA 12.8 wheel eşleşmesi bulundu ve bu CPython 3.10 Windows ortamına kuruldu/test edildi. [PyTorch previous versions](https://pytorch.org/get-started/previous-versions/)
- NVIDIA `nvidia-smi`: RTX 4070, driver 610.88, CUDA UMD 13.3. Kurulan PyTorch binary'si CUDA 12.8 raporladı. NVIDIA CUDA 12.8 Windows sürücü gereksinimini 572.61 olarak listeliyor; sürücü bunun üstünde ve gerçek CUDA tensor testi başarılı. [NVIDIA CUDA 12.8 release notes](https://docs.nvidia.com/cuda/archive/12.8.2/)
- PyTorch wheel'leri ve Hunyuan shape importu hazır; resmi ağırlık/model checkpoint dosyaları indirilmedi.

## 2. Python, CUDA ve GPU

| Bileşen | Sonuç |
|---|---|
| Python ortamı | `runtime/hunyuan3d/Scripts/python.exe` proje venv'i; CPython 3.10.11, 64-bit Windows |
| PyTorch | `2.7.1+cu128` |
| torchvision | `0.22.1+cu128` |
| `torch.version.cuda` | `12.8` |
| NVIDIA GPU | `NVIDIA GeForce RTX 4070` |
| Sürücü | `nvidia-smi` 610.88; Windows driver 32.0.16.1088; CUDA UMD 13.3 |
| `torch.cuda.is_available()` | `True` |
| CUDA tensor | GPU üzerinde matris testi başarılı; ilk doğrulama toplamı `3920.0`. Worker probe tensor toplamı `4.0`. |

CUDA Toolkit/Visual Studio C++ derleyicisiyle özel texture extension derlenmedi. Shape importu ve mevcut worker için bu derleyici adımı gerekmedi; texture/UV custom CUDA extensions görev kapsamı dışında bırakıldı. Ninja ve pybind11 Python paketleri shape requirements grubunda kuruldu, ancak bu görev sırasında yerel CUDA uzantısı derlenmedi.

## 3. Hunyuan3D kaynak kodu

- Resmî kaynak `runtime/hunyuan3d/source` konumuna klonlandı; venv ile kaynak ağacı birbirinden ayrıdır.
- Kaynak checkout branch'i `main`; HEAD/commit `f8db63096c8282cb27354314d896feba5ba6ff8a`, commit tarihi `2025-10-28` (`Update LICENSE`). Checkout temizdir.
- Source `hy3dgen==2.0.2` olarak venv'e editable ve `--no-deps` ile bağlandı. Shape import zincirinde ek olarak `scikit-image` gerekir; kaynak dosyası bunu `surface_extractors.py` içinde import ediyor.
- Hunyuan kaynak lisansı Tencent Hunyuan lisans koşullarına tabidir; kaynak `setup.py` bunu açıkça belirtir. Ürünü yayımlama/ticari kullanımdan önce lisans uygunluğu ayrıca incelenmelidir.

## 4. Kurulan shape bağımlılıkları

Proje venv'ine kurulan doğrudan paketler ve doğrulanan sürümler:

```text
torch==2.7.1+cu128
torchvision==0.22.1+cu128
diffusers==0.41.0
einops==0.8.2
opencv-python==5.1.0.95
transformers==5.20.2
omegaconf==2.4.0
tqdm==4.70.2
trimesh==5.2.5
pymeshlab==2025.7.post1
pygltflib==1.16.5
accelerate==1.15.0
scikit-image==0.25.2
PyYAML==6.0.5
ninja==1.13.2
pybind11==3.1.0
hy3dgen==2.0.2 (editable, local source)
```

Shape importu için gereken bu grup kuruldu. Upstream `setup.py` metadata'sı aynı pakete demo/API ve texture tarafı gereksinimlerini de eklediğinden `pip check` eksik `fastapi`, `gradio`, `onnxruntime`, `rembg`, `uvicorn` ve `xatlas` bildiriyor. Bunlar bu görevde özellikle kurulmayan demo/texture ekleridir; `hy3dgen.shapegen` importu başarılıdır. Gerçek uygulamada kullanılacak Python paket listesi şu an tam transitive lockfile ile sabitlenmiş değildir.

Pip varsayılan kullanıcı cache'ini `C:\Users\kajek24\AppData\Local\pip\Cache` altında kullandı; kaynak/venv/model dosyaları proje içindedir. Model cache'i bu cache'e indirilmedi. Bu ayrım, istenen proje dizini dışına yazan pip cache yan etkisi olarak kayda geçirilmiştir.

## 5. Mesh AI worker entegrasyonu

Yapılan kod değişiklikleri:

- [electron/main.ts](/C:/Mesh/Mesh_ai/electron/main.ts:36): Hunyuan kaynak yolu artık `runtime/hunyuan3d/source`; interpreter aynı runtime kökündeki `Scripts/python.exe` konumundadır. UI engine readiness kontrolü bu kaynak ve Python venv'i bulur.
- [scripts/setup-hunyuan3d.ps1](/C:/Mesh/Mesh_ai/scripts/setup-hunyuan3d.ps1): Önceden `engines/Hunyuan3D-2` ve CUDA 12.1 varsayımıyla çelişen betik `runtime/hunyuan3d/source`, doğrulanmış PyTorch 2.7.1/cu128 ve shape-only paket listesiyle eşitlendi. Var olan venv silinmez/üzerine yazılmaz; işlem başarısızlığında her native komut kontrol edilir; sonda GPU tensor ve shape import testi yapılır.
- [scripts/hunyuan-shape.py](/C:/Mesh/Mesh_ai/scripts/hunyuan-shape.py): Worker kaynak ağacını proje içindeki `runtime/hunyuan3d/source` konumundan import edebilir. `HF_HOME` kullanıcı tarafından verilmemişse `runtime/hunyuan3d/models/huggingface` konumuna ayarlanır. `--runtime-check` seçeneği checkpoint indirmeden CUDA/GPU doğrular ve normal worker ile aynı `progress`/`completed` JSON protokolünü kullanır; `modelLoaded:false` açıkça döner.

Worker, Electron'un mevcut `WorkerManager`'ı tarafından sabit Python executable, doğrulanmış argümanlar, proje çalışma dizini ve `shell:false` ile başlatılır. Python child process ana süreç ortam değişkenlerini miras alır. Kaynak ayrıca worker içinde `sys.path`'e eklenerek import yolu venv'den bağımsız açıkça belirtilir. Gerçek üretim yolu halen checkpoint yükleyip GLB yazma sorumluluğunu aynı worker'da taşır.

## 6. Test sonuçları

| # | Kontrol | Durum | Sonuç |
|---:|---|---|---|
| 1 | Python sürüm/mimari | PASS | Python 3.10.11, 64-bit Windows; proje venv'i çalışıyor. |
| 2 | PyTorch import | PASS | `torch==2.7.1+cu128`, `torchvision==0.22.1+cu128`. |
| 3 | CUDA kullanılabilirliği | PASS | `torch.cuda.is_available()` → `True`; runtime CUDA `12.8`. |
| 4 | GPU adı | PASS | `NVIDIA GeForce RTX 4070`. |
| 5 | GPU tensor testi | PASS | CUDA matris/tensor işlemleri ve `torch.cuda.synchronize()` tamamlandı. |
| 6 | Hunyuan shape import | PASS | `from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline` başarılı; model yüklenmedi. |
| 7 | Mesh AI worker startup | PASS | Gerçek `WorkerManager` ile Python worker `--runtime-check` başlatıldı; progress ve completed JSON mesajları doğrulandı, worker id bağlanıp temizlendi. |
| 8 | Worker hata/log kontrolü | PASS | Hatalı job ID denemesinde `WorkerManager` güvenli `WORKER_EXIT` verdi; Python traceback/stderr renderer protokolüne aktarılmadı. |
| — | Gerçek model üretimi | NOT VERIFIED | Checkpoint indirme ve image-to-shape çıkarımı özellikle yapılmadı. |
| — | `pip check` | PARTIAL | Yalnız shape dışı upstream metadata ekleri eksik (yukarıdaki liste). |

Ek doğrulamalar:

- `scripts/setup-hunyuan3d.ps1` mevcut venv'de tekrar çalıştırıldı; yeniden venv oluşturmadı, seçilen sürümler zaten kurulu olduğunu doğruladı ve GPU tensor + shape import kontrolü başarılı bitti.
- `npm run typecheck`: PASS.
- `npm test`: 130 passed, 1 skipped, 0 failed. Tek skip Windows kaynak symlink testidir; platform izin kodu nedeniyle bağlantı oluşturulamamıştır. M04 QC testleri koşuda yer aldı ve QC dosyaları değişmedi.
- `npm run build`: PASS. Ana Vite chunk 819.12 kB olduğundan mevcut 500 kB uyarısı devam ediyor.
- `npm start`: PASS (smoke). Electron/React arayüzü açıldı; canlı UI `HUNYUAN3D HAZIR` gösterdi.

## 7. Checkpoint ve cache

Worker `from_pretrained("tencent/Hunyuan3D-2mini", subfolder="hunyuan3d-dit-v2-mini-turbo")` çağrısını gerçek üretim sırasında yapar. İlk üretim için bu Hub repo/model checkpoint dosyalarının indirilmesi gerekir. Cache konumu worker tarafından `HF_HOME` override edilmemişse:

```text
C:\Mesh\Mesh_ai\runtime\hunyuan3d\models\huggingface
```

Runtime-check bu dizini oluşturmadı; checkpoint dosyası indirilmedi. İlk gerçek üretimde gereken ağırlıklar birkaç GB olabilir; indirme başlamadan önce gerekli depolama alanı ve model lisansı kontrol edilmelidir.

## 8. Çözülemeyen sorunlar ve riskler

- Model checkpoint'i yok; tek görselden gerçek GLB üretimi, VRAM/çıkarım süresi, mesh export ve kalite raporu bu aşamada doğrulanmadı.
- `engineStatus` dosya/runtime varlığına dayanıyor; uygulama açılışında Python import/CUDA probe'u çalıştırmıyor. M00-R3 bunu gerçek worker testiyle doğruladı ama sonraki başlatmalarda readiness kodu yalnız yüzeysel varlık kontrolü olarak kalıyor.
- Hunyuan upstream metadata'sındaki demo/API/texture bağımlılıkları shape-only kurulumda eksik olduğundan `pip check` tam temiz değil. Shape importu ve worker probe'u geçiyor; texture/UV bu aşamada desteklenmiyor.
- Doğrudan Hunyuan dependency grubu için Python lock/constraint dosyası henüz yok; paketlerin gelecekteki son sürümleri aynı sonucu garanti etmez.
- Büyük model ağırlıkları ve cache, kurulum sonrasında internet gerektirir; çevrimdışı ilk kurulum doğrulanmadı.
- Hunyuan lisans koşulları ürünün dağıtım/kullanım kararında incelenmelidir.

## 9. Sonraki aşama

M00-R3 kabul kriterleri — kaynak, Python, PyTorch, CUDA, Hunyuan importu ve worker başlangıcı — PASS. **M00-R4'e runtime hazırlığı açısından geçilebilir.** Gerçek model üretim görevi başlamadan önce ayrı bir kontrollü adımda Hunyuan checkpoint'ini `runtime/hunyuan3d/models/huggingface` cache'ine indirin; ardından gerçek tek görsel worker işini çalıştırıp GLB'nin alınmasını, Three.js'te açılmasını ve mevcut M04 Quality Control analizinden geçmesini doğrulayın. Bu raporda gerçek üretim başarılı olarak işaretlenmemiştir.

## Git ve dosya bütünlüğü

- Branch/HEAD değişmedi; commit/push yapılmadı.
- Değişen tracked dosyalar: `electron/main.ts`, `scripts/setup-hunyuan3d.ps1`, `scripts/hunyuan-shape.py`.
- Yeni rapor: `docs/M00_HUNYUAN_RUNTIME.md`.
- `runtime/hunyuan3d/source` ve `runtime/hunyuan3d` `.gitignore` kapsamındadır; source/venv çalışma alanında yer alır ancak Git'e eklenmez.
- M04 `electron/quality-*`, `docs/QUALITY_CONTROL.md` ve `tests/quality-*` dosyalarında diff yoktur.
- `git diff --check` son kontrolde temizdir.
