# M00-R4 — Hunyuan3D Gerçek Model Üretimi ve GLB Doğrulaması

Tarih: 2026-12-16 (Europe/Istanbul)  
Proje: `C:\Mesh\Mesh_ai`  
Sonuç: **PASS**

## 1. Checkpoint, kaynak ve lisans

Resmî [Hunyuan3D-2 shape-generation belgeleri](https://github.com/Tencent-Hunyuan/Hunyuan3D-2/blob/main/README.md) shape üretimi için 6 GB VRAM bildiriyor; 16 GB gereksinimi shape+texture birleşik akışı içindir. Shape-only 0.6B Mini serisinin hızlı seçeneği **Hunyuan3D-DiT-v2-mini-Turbo** (`tencent/Hunyuan3D-2mini`, `hunyuan3d-dit-v2-mini-turbo`) olarak seçildi. Turbo checkpoint bir Diffusion Transformer modelidir; worker yalnız shape pipeline'ını çalıştırdı, texture üretmedi.

- Resmî model kartı: [Tencent/Hunyuan3D-2mini](https://huggingface.co/tencent/Hunyuan3D-2mini)
- İndirilen resmî dosya: [model.fp16.safetensors](https://huggingface.co/tencent/Hunyuan3D-2mini/blob/f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6/hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors)
- Repo revizyonu: `f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6`
- Checkpoint: 3,822,584,202 bayt (yaklaşık 3.56 GiB / 3.82 GB ondalık)
- Dosya: `runtime/hunyuan3d/models/Hunyuan3D-2mini/hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors`
- Upstream LFS SHA-256 ve indirilen dosyanın SHA-256 değeri eşleşti: `bdbcef30dd0149a281e17d5b5b1fdad1122c904e098a42f3100e04e03c247bc4`
- Repo lisans kopyası: `runtime/hunyuan3d/models/Hunyuan3D-2mini/LICENSE` (17,828 bayt)

Lisans [Tencent Hunyuan 3D 2.0 Community License Agreement](https://huggingface.co/tencent/Hunyuan3D-2mini/blob/f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6/LICENSE)'dır; OSI onaylı açık kaynak lisansı değildir. Lisans AB, Birleşik Krallık ve Güney Kore'yi bölge tanımından hariç tutuyor; Türkiye listelenen istisnalar arasında değildir. 1 milyondan fazla aylık aktif kullanıcısı olan ürün/hizmet için ek lisans talebi şartı vardır. Dağıtım ve ürün kullanımı öncesi tam lisans koşullarının gözden geçirilmesi gerekir.

İndirme tekrar çalıştırılabilir `scripts/download-hunyuan3d-shape.py` ile yapılır. Script sabit repo revizyonundan dosyaları proje içine alır, yarım kalan `.partial` dosyasını HTTP Range ile sürdürür, boyutu denetler, checkpoint SHA-256'sını doğrular ve tamamlanan dosyayı atomik olarak yerine koyar. Model/test artefaktları `.gitignore` nedeniyle Git'e eklenmez.

## 2. Runtime ve GPU

| Bileşen | Doğrulanan değer |
|---|---|
| Python | CPython 3.10.11, x64; `runtime/hunyuan3d/Scripts/python.exe` |
| PyTorch | 2.7.1+cu128 |
| PyTorch CUDA runtime | 12.8 |
| Transformers | 4.49.0 |
| Diffusers | 0.32.2 |
| GPU | NVIDIA GeForce RTX 4070, 12 GB |
| Kullanılabilir CUDA | `torch.cuda.is_available() == True` |
| VRAM örneklemesi | 1 saniye aralıkla tepe 6,495 MiB / 12,282 MiB; worker öncesi yaklaşık 1,348 MiB. Yaklaşık ek kullanım 5,147 MiB. |

İlk gerçek yükleme denemesi `transformers==5.20.2` ile DINOv2 conditioner checkpoint katman adları uyuşmadığı için `load_state_dict` aşamasında hata verdi. Transformers 5.x'in adlandırma değişikliği Hunyuan'ın yükleme koduyla uyumsuz olduğundan runtime `transformers==4.49.0` ve uyumlu `diffusers==0.32.2` sürümlerine alındı; shape importu tekrar doğrulandı. Bu sürümler `scripts/setup-hunyuan3d.ps1` içinde sabitlendi. İlk denemenin tam stdout/stderr traceback'i [generation-transformers5-error.log](../runtime/hunyuan3d/test-output/generation-transformers5-error.log) dosyasında korunmuştur.

## 3. Girdi ve üretim

Test girdisi sade açık arka planlı, mavi seramik vazo illüstrasyonudur: `runtime/hunyuan3d/test-input/blue-ceramic-vase.png` (512×512 RGB). Girdi üretim için proje içinde saklandı.

Gerçek worker `scripts/hunyuan-shape.py`, doğrulanmış yerel checkpoint'i kullanarak 40 diffusion adımı ve octree resolution 320 ile RTX 4070 üzerinde çalıştırıldı. Texture generation, özel rasterizer ve texture CUDA eklentileri kullanılmadı. Worker mevcut JSON protokolüyle progress ve tamamlanma mesajları verdi.

- Sonuç: başarılı; worker exit code 0 ve son mesaj `completed`
- GLB: `runtime/hunyuan3d/test-output/blue-ceramic-vase.glb`
- GLB boyutu: 40,666,068 bayt
- Worker toplam süresi (model yükleme, inference, export dahil): 62.94 saniye
- Diffusion sampling: 40 adım, yaklaşık 12 saniye
- Volume decoding: 4,135 dilim, yaklaşık 28 saniye
- GPU kullanım örnekleri: 58; tepe toplam VRAM: 6,495 MiB; tepe GPU kullanımı: %100

## 4. Mesh ve GLB doğrulaması

GLB, `pygltflib` ile GLB 2.0 olarak ve `trimesh` ile sahne/mesh olarak parse edildi. GLB magic `glTF`, asset version `2.0` ve bir adet mesh doğrulandı.

- Vertex: **1,129,613**
- Face: **2,259,160**
- Mesh boş değil: **evet**
- Tüm vertex koordinatları finite: **evet** (NaN/Inf yok)
- Bounding box min: `[-1.0006673, -1.0011801, -1.0008330]`
- Bounding box max: `[0.9935980, 0.9951275, 0.9945896]`
- Boyut: `[1.9942654, 1.9963076, 1.9954226]`

Makinece okunabilir doğrulama çıktısı: `runtime/hunyuan3d/test-output/validation.json`.

## 5. Testler ve önceki sonuçla karşılaştırma

| Kontrol | Sonuç | R3 karşılaştırması |
|---|---|---|
| Gerçek Python/Hunyuan inference | PASS; gerçek ağırlıkla çıktı oluşturuldu | R3'te henüz denenmemişti |
| Mesh/GLB parse ve sayısal kontroller | PASS; pygltflib + trimesh | R3'te henüz denenmemişti |
| Worker JSON protokolü | PASS; aynı job ID, sıralı progress, son `completed`; ayrıca mevcut JobManager worker-protocol testleri geçti | R3 runtime-check protokolü PASS idi |
| `npx tsc --noEmit` | PASS | R3 `npm run typecheck` PASS idi |
| `npm test` | PASS; 13 dosya, 130 geçti, 1 atlandı, 0 başarısız | Aynı: 130 geçti / 1 atlandı |
| `npm run build` | PASS; Vite ana JS chunk 819.12 kB uyarısı mevcut | Aynı build PASS ve aynı chunk uyarısı |
| `git diff --check` | PASS | R3 PASS idi |

Tek atlanan test, `tests/quality-integration.test.ts` içindeki Windows kaynak symlink testidir; symlink izin/platform koşulu karşılanmadığında skip eder. M04 QC testleri koştu. Build'in 500 kB chunk uyarısı önceki R3 sonucu ile aynıdır.

## 6. Dosya değişiklikleri

Bu R4 çalışmasında değiştirilen/eklenen kaynak ve rapor dosyaları:

- `scripts/hunyuan-shape.py`: yerel doğrulanmış checkpoint mevcutsa onu seçme desteği.
- `scripts/setup-hunyuan3d.ps1`: Hunyuan conditioner uyumluluğu için Transformers/Diffusers sürüm pinleri.
- `scripts/download-hunyuan3d-shape.py`: sabit revizyonlu, devam ettirilebilir indirme ve SHA-256 doğrulaması.
- `docs/M00_HUNYUAN_FIRST_GENERATION.md`: bu rapor.

`electron/main.ts`, `docs/M00_RECOVERY_AUDIT.md`, `docs/M00_ENVIRONMENT_RECOVERY.md` ve `docs/M00_HUNYUAN_RUNTIME.md` bu görev başlamadan önce çalışma ağacında değişmiş/untracked durumdaydı; R4 sırasında değiştirilmedi. Runtime model, girdi, çıktı ve log dosyaları Git tarafından ignore edilir. Büyük checkpoint Git'e eklenmemiştir.

## 7. Sorunlar ve sonraki aşama

İlk yükleme Transformers 5.x checkpoint anahtar uyuşmazlığıyla başarısız oldu; tam traceback korunmuş ve sürüm pinlemesiyle giderilmiştir. İkinci üretim başarıyla tamamlandı. Bilinen proje sınırları: upstream lisansı bölgesel ve koşulludur; runtime bağımlılıklarının shape-only alt kümesinde `pip check` çıktısında demo/texture eklentileri (ör. gradio/xatlas) eksik görünmeye devam eder. Bu bileşenler bu üretimde kullanılmadı.

Önerilen sonraki adım: üretilen GLB'yi uygulama Three.js viewport'unda açıp kullanıcı tarafından görsel inceleme ve mevcut M04 Quality Control analiziyle değerlendirmek. Bu R4 doğrulaması GLB'nin yapısal ve sayısal geçerliliğini kapsar; estetik/üretim kalitesi onayı değildir.

## 8. Git ve M04 bütünlüğü

- Branch: `feature/m04-quality-control`
- HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`
- Branch değiştirilmedi; commit veya push yapılmadı.
- M04 Quality Control kaynak, test ve `docs/QUALITY_CONTROL.md` dosyalarında Git diff yoktur; test koşusunda QC testleri çalışmıştır.
- `git diff --check`: temiz.

## Nihai karar

**PASS** — Gerçek Hunyuan3D shape-only inference, resmî checkpoint ağırlıklarıyla tamamlandı ve dolu, sonlu koordinatlı, GLB 2.0 olarak parse edilebilen mesh doğrulandı.
