# Mesh AI

Mesh AI, Windows üzerinde yerel çalışan yapay zekâ destekli bir 3B üretim, düzenleme ve kalite kontrol masaüstü uygulamasıdır. Gerçek image-to-3D üretimi Hunyuan3D-2mini Turbo'nun shape-only pipeline'ını kullanır. M07 temel model düzenleme ve GLB dışa aktarma, M08 ise CPU tabanlı UV ve deterministik PBR texture pipeline'ı sağlar. Otomatik testler geçmiştir; tam M08 Electron masaüstü akışı bu ortamda doğrulanamamıştır.

> M07 özellikleri otomatik doğrulama kapsamındadır. Native Electron üzerinde gerçek modelle Undo/Redo, materyal düzenleme, `.my3d` yeniden açma ve düzenlenmiş GLB kaydetme akışları henüz uçtan uca masaüstünde doğrulanmamıştır.

## Özellikler

- Electron masaüstü uygulaması; React, TypeScript ve Three.js arayüzü.
- Güvenli native dosya dialoguyla görsel seçimi, dosya/içerik doğrulaması ve nesne odağı/kırpma alanı.
- Hunyuan3D-2mini Turbo ile yerel NVIDIA CUDA GPU üzerinde gerçek şekil üretimi. Test edilen kurulum Windows 11 ve RTX 4070 12 GB'tır.
- JobManager/WorkerManager üzerinden kalıcı generation işleri; gerçek worker aşaması ve progress bilgisi, queued/running/completed/failed/cancelled durumları, cancel ve eski işi koruyan yeni Job ID'li generation retry.
- Üretilen GLB'yi güvenli main-process erişimiyle Three.js GLTFLoader viewport'unda görüntüleme.
- Sürümlü `.my3d` v2 proje arşivi; GLB proje içine gömülür, proje yeniden açılınca yeniden yüklenir.
- GLB modelinde X/Y/Z taşıma, döndürme ve ölçekleme; sayısal transform alanları, Reset ve ortak Undo/Redo geçmişi.
- Mesh'lerin kullandığı temel `MeshStandardMaterial` / `MeshPhysicalMaterial` materyallerinde Base Color, roughness, metalness, opacity ve materyal adı düzenleme.
- Düzenlenmiş Three.js model root'unu GLB olarak dışa aktarma; GLTFExporter çıktısı GLTFLoader ile round-trip test edilir.
- xatlas ile CPU tabanlı UV atlas üretimi; 512, 1024 ve 2048 çözünürlük seçenekleri.
- Vertex color, materyal Base Color ve desteklenen mevcut kaynak texture'lardan deterministik Base Color bake.
- glTF packed Metallic-Roughness haritası ve mevcut vertex normal'larını temsil eden tangent-space Normal Map; map'lerin GLB'ye gömülmesi ve `.my3d` v2 içinde taşınması.
- Texture Editor'da Base Color, Metallic-Roughness ve Normal map önizlemesi, 3B preview, çözünürlük/padding ayarı ve bake job'larını yeniden çalıştırma/iptal etme.
- M08 dilation bellek iyileştirmesi: deterministik 2048 fixture ölçümünde aynı RGBA çıktı ile daha düşük working set; ölçüm gerçek R4 büyük mesh performansını temsil etmez.
- M04 Quality Control: desteklenen GLB 2 alt kümesinde geometri, topoloji, normal, UV varlığı ve temel materyal/texture referans analizi; proje kapsamına bağlı kalıcı analiz job'ları.
- M06 güvenli native dosya seçim ve GLB erişimi, main-process proje oturumu doğrulaması, `.my3d` v2 arşivleme ve kontrollü dosya yazımı.
- Türkçe arayüz ve yerel öncelikli iş akışı.

## Üretim kapsamı ve sınırlamalar

Hunyuan entegrasyonu shape-only geometri üretir; kaynak fotoğraftan AI texture/paint üretmez. M08 Base Color bake mevcut vertex/material renklerini ve desteklenen kaynak texture örneklerini UV atlasına aktarır. Metallic-Roughness map materyal faktörlerinden paketlenir. Normal map mevcut vertex normal'larını temsil eder; yeni yüzey detayı üretmez. Ambient Occlusion bake, texture painting, AI texture generation, gelişmiş shader ve node tabanlı materyaller desteklenmez. Texture pipeline CPU kullanır; GPU hızlandırma yoktur. R4 boyutundaki (yaklaşık 1,13 milyon vertex / 2,26 milyon yüz) modelde UV unwrap/bake tamamlanmış değildir ve büyük model desteği doğrulanmamıştır. GLB export ve `.my3d` persistence otomatik GLTFLoader/fixture testlerinden geçmiştir; M08-08'de gerçek masaüstü açılış ve texture akışı doğrulanamamıştır.

M04 Quality Control analiz ve raporlama sağlar; mesh'i otomatik onarmaz ve üretim kalitesini tek başına garanti etmez. Analiz kapsamı genel amaçlı her glTF/OBJ/STL dosya kombinasyonunu desteklediği anlamına gelmez; GLB 2 alt kümesi ve bilinen parser sınırlamaları için [M04 belgesine](docs/QUALITY_CONTROL.md) bakın.

Hunyuan3D model ağırlıkları birkaç GiB boyutundadır, Tencent lisans koşullarına tabidir ve Git'e eklenmez. Kullanım ve dağıtım öncesinde [Tencent Hunyuan 3D 2.0 Community License](https://huggingface.co/tencent/Hunyuan3D-2mini/blob/f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6/LICENSE) koşullarını inceleyin.

## Gereksinimler

- Windows 11; M06 gerçek UI/inference kabulü bu ortamda Windows 11 üzerinde yapıldı. Diğer Windows sürümleri bu release doğrulamasında test edilmedi.
- Node.js 20 veya üzeri ve npm.
- Gerçek geometri üretimi için Python 3.10 x64, NVIDIA CUDA uyumlu GPU sürücüsü ve yeterli GPU belleği. Doğrulanmış runtime: PyTorch 2.7.1+cu128, CUDA runtime 12.8, Transformers 4.49.0, Diffusers 0.32.2.
- RTX 4070 12 GB üzerinde gerçek image-to-3D üretimi doğrulanmıştır. Bu sonuç diğer GPU modellerinde aynı çalışma/performans garantisi vermez. CPU-only generation doğrulanmamıştır.

PyTorch CUDA wheel'i kendi CUDA runtime'ını sağlar; ayrıca CUDA Toolkit kurulumunu bu README zorunlu kılmaz. NVIDIA sürücüsü ilgili CUDA runtime ile uyumlu olmalıdır.

## Kurulum

### Uygulama

Proje kökünde Node bağımlılıklarını kilitli sürümlerle yükleyin:

```powershell
npm ci
```

### Hunyuan3D yerel runtime'ı

Gerçek generation için aşağıdaki adımlar gerekir. Python 3.10 x64 ve NVIDIA sürücüsü önceden kurulmuş olmalıdır. Resmî Hunyuan3D deposunu beklenen proje içi dizine alın, doğrulanmış shape-only ortamını kurun ve checkpoint'i sabitlenmiş resmî revizyondan indirin:

```powershell
git clone https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git runtime/hunyuan3d/source
git -C runtime/hunyuan3d/source checkout f8db63096c8282cb27354314d896feba5ba6ff8a
.\scripts\setup-hunyuan3d.ps1
.\runtime\hunyuan3d\Scripts\python.exe scripts\download-hunyuan3d-shape.py
```

İndirme yardımcı script'i mevcut `.partial` dosyasını devam ettirir, boyutu/checksum'ı denetler ve modeli `runtime/hunyuan3d/models/` altına kaydeder. Ağırlıklar, runtime, `generated/` üretim sonuçları ve yerel projeler `.gitignore` kapsamındadır.

Model card, checkpoint ve lisans bağlantıları yukarıdadır. Runtime kurulumu ve model indirmesi repo içindeki sürüm kontrollü script'lerle yapılır; model dosyaları depoya eklenmez.

## Çalıştırma

```powershell
npm run dev
```

Bu komut Vite geliştirme sunucusunu ve Electron masaüstü uygulamasını başlatır. Production bundle üretmek için:

```powershell
npm run build
```

## Doğrulama

```powershell
npm run typecheck
npm test
npm run build
git diff --check
```

M08-08 doğrulamasında `npm run typecheck`, UV/Base Color/PBR/persistence/parity hedefli testler ve `npm run build` başarılı oldu. Tam test paketi: 28 dosyanın 27'si geçti, 197 test geçti ve 4 test atlandı. Atlananlar gerçek Hunyuan inference için opt-in test ve Windows hard-link/symlink izinlerine bağlı güvenlik testleridir; ürün testleri kaldırılmadı. Build'de Vite ana JavaScript chunk'ı 500 kB uyarı sınırını aştı, build başarılıdır. Son Electron başlatma denemesinde Vite hazır oldu ancak Electron `2147483651` (`0x80000003`) koduyla çıktı; masaüstü doğrulama adımları tamamlanamadı ve kök neden belirlenemedi.

Native Windows raporlarında Electron/React/Three.js penceresinin açıldığı bir oturum kaydedilmiştir. Ancak transform düzenleme, M07-04/05 geçmiş ve materyal işlemleri, düzenlenmiş GLB save dialog/IPC ve kaydedilen GLB'nin uygulamada yeniden açılması gerçek masaüstünde tamamlanmış uçtan uca şekilde doğrulanmamıştır. Otomatik testler masaüstü doğrulamasının yerine geçmez. Geçmiş raporlar ve kabul ayrıntıları [M07 genel denetiminde](docs/M07_FINAL_REVIEW.md) listelenir.

M06 gerçek üretim, GLB mesh doğrulaması, `.my3d` save/reopen ve VRAM ölçümü için [M06-03-R1 Final Verification](docs/M06_03_R1_FINAL_VERIFICATION.md) raporuna bakın. Generation uygulaması ve UI akışı [M06-03 raporunda](docs/M06_03_GENERATION_WORKFLOW_UX.md) açıklanır.

## M06 dokümantasyonu

- [M06 mimari tasarımı](docs/M06_INTEGRATION_DESIGN.md)
- [M06-01 GLB erişim ve proje depolama](docs/M06_01_GLB_STORAGE.md)
- [M06-02 generation job](docs/M06_02_GENERATION_JOB.md)
- [M06-02 R3 Windows runtime recovery](docs/M06_02_R3_RUNTIME_RECOVERY.md)
- [M06-03 Generation Workflow & UX](docs/M06_03_GENERATION_WORKFLOW_UX.md)
- [M06-03-R1 Final Verification](docs/M06_03_R1_FINAL_VERIFICATION.md)
- [M07 genel denetimi ve doğrulaması](docs/M07_FINAL_REVIEW.md)
- [M07-01 mimari denetimi](docs/M07_01_ARCHITECTURE_AUDIT.md)
- [M07-04 Undo / Redo](docs/M07_04_UNDO_REDO.md)
- [M07-05 materyal düzenleme](docs/M07_05_MATERIAL_EDITING.md)
- [M07-06 düzenlenmiş GLB dışa aktarma](docs/M07_06_EDITED_GLB_EXPORT.md)

## M08 texture pipeline

- [M08-01 texture pipeline mimari denetimi](docs/M08_01_TEXTURE_PIPELINE_ARCHITECTURE.md)
- [M08-02 UV Mapping Foundation](docs/M08_02_UV_MAPPING_FOUNDATION.md)
- [M08-03 Base Color texture bake](docs/M08_03_TEXTURE_BAKE_PIPELINE.md)
- [M08-04 PBR texture maps](docs/M08_04_PBR_TEXTURE_MAPS.md)
- [M08-05 Texture Preview & Editor](docs/M08_05_TEXTURE_PREVIEW_EDITOR.md)
- [M08-06 proje persistence ve GLB export](docs/M08_06_PROJECT_PERSISTENCE_GLB_EXPORT.md)
- [M08-07 GPU/memory optimization](docs/M08_07_GPU_OPTIMIZATION.md)
- [M08 nihai entegrasyon raporu](docs/M08_FINAL_INTEGRATION_REPORT.md)

## Yerel dosyalar

Python runtime'ı, Hunyuan3D kaynak checkout'u ve checkpoint'ler `runtime/`; geçici generation çıktıları `generated/`; yerel model kütüphanesi `library/` altındadır. Bu veriler repoya gönderilmez. `.my3d` test veya kullanıcı projeleri de otomatik olarak stage edilmemelidir.
