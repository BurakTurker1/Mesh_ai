# Mesh AI

<div align="center">

**Yerel yapay zekâ ile görselden 3B geometri üretin.**

Windows masaüstü için Hunyuan3D destekli, proje ve kalite kontrol iş akışlarına sahip bir 3B üretim uygulaması.

[![Milestone](https://img.shields.io/badge/milestone-M06%20complete-176B87)](docs/M06_03_R1_FINAL_VERIFICATION.md)
[![Platform](https://img.shields.io/badge/platform-Windows%2011-0078D4)](#sistem-gereksinimleri)
[![License](https://img.shields.io/badge/license-not%20specified-lightgrey)](#lisans)
[![Repository](https://img.shields.io/badge/GitHub-Mesh%20AI-181717?logo=github)](https://github.com/BurakTurker1/Mesh_ai)

[Özellikler](#öne-çıkan-özellikler) · [Kurulum](#kurulum) · [Kullanım](#kullanım) · [Mimari](#proje-mimarisi) · [Roadmap](#yol-haritası)

</div>

---

## İçindekiler

- [Proje hakkında](#proje-hakkında)
- [Öne çıkan özellikler](#öne-çıkan-özellikler)
- [Ekran görüntüleri](#ekran-görüntüleri)
- [Teknoloji altyapısı](#teknoloji-altyapısı)
- [Sistem gereksinimleri](#sistem-gereksinimleri)
- [Kurulum](#kurulum)
- [Kullanım](#kullanım)
- [Proje mimarisi](#proje-mimarisi)
- [Tamamlanan geliştirmeler](#tamamlanan-geliştirmeler)
- [Yol haritası](#yol-haritası)
- [Test ve doğrulama](#test-ve-doğrulama)
- [Katkıda bulunma](#katkıda-bulunma)
- [Lisans](#lisans)
- [İletişim](#iletişim)

## Proje hakkında

Mesh AI, bir ürün görselini yerel Hunyuan3D shape-generation worker'ına göndererek 3B geometri oluşturan Windows masaüstü uygulamasıdır. React ve TypeScript tabanlı arayüz Electron içinde çalışır; güvenli dosya ve süreç işlemleri Electron main process tarafından yönetilir. Oluşturulan GLB Three.js viewport'unda incelenebilir ve `.my3d` proje arşivine gömülerek başka bir konumda yeniden açılabilir.

Proje; yerel AI tabanlı model üretimini, generation job takibini ve desteklenen GLB alt kümesinde kalite raporlamasını tek geliştirme iş akışında bir araya getirir. Hedef kullanıcılar, Windows üzerinde yerel 3B üretim ve kalite kontrol iş akışlarını değerlendiren geliştiriciler ve 3B içerik üreticileridir.

**Mevcut durum:** M06 — gerçek 3B üretim entegrasyonu tamamlandı. M07 — Model Editing & Export planlanan sonraki aşamadır. Shape-only pipeline kaynak fotoğrafı mesh texture'ı olarak üretmez.

## Öne çıkan özellikler

- Electron tabanlı Windows masaüstü uygulaması; React, TypeScript ve Three.js renderer.
- Hunyuan3D-2mini Turbo ile NVIDIA CUDA GPU üzerinde gerçek image-to-3D shape üretimi.
- Kalıcı `JobManager` ve `WorkerManager`: queued, running, completed, failed ve cancelled yaşam döngüsü, progress aşamaları ve retry.
- Güvenli native görsel seçimi, içerik doğrulaması ve ana süreçte sınırlı IPC erişimi.
- GLB modelinin Three.js `GLTFLoader` viewport'unda görüntülenmesi.
- `.my3d` v2 arşivine model gömme, yeniden açma ve taşınabilir model referansı.
- M04 Quality Control: desteklenen GLB 2 alt kümesinde geometri, topoloji, normal, UV varlığı ve temel materyal/texture referansı analizi.

M04 raporlama ve analiz sağlar; mesh onarımı veya tüm glTF/OBJ/STL çeşitleri için genel amaçlı parser değildir. Shape-only üretim UV unwrap, texture generation, PBR materyal üretimi veya mesh düzenleme sunmaz.

## Ekran görüntüleri

Repository'de yayımlanmış, doğrulanabilir uygulama ekran görüntüsü bulunmadığından burada temsili görsel kullanılmıyor. İleride `docs/screenshots/` altında gerçek Windows uygulamasından alınan, kişisel dosya yolları ve kullanıcı verisi içermeyen şu görüntüler eklenebilir:

1. Boş generation ekranı ve görsel seçimi.
2. Tamamlanmış generation job ve GLB viewport.
3. Yeniden açılmış `.my3d` projesi.
4. M04 Quality Control sonuç görünümü.

## Teknoloji altyapısı

| Katman | Teknoloji |
|---|---|
| Masaüstü | Electron 45.6.0 |
| Arayüz | React 19, TypeScript 5.9 |
| 3B görüntüleme | Three.js 0.180, GLTFLoader |
| Model üretimi | Hunyuan3D-2mini Turbo, shape-only pipeline |
| Worker | Python 3.10 x64, PyTorch ve yerel Python worker |
| GPU hesaplama | NVIDIA CUDA; doğrulanmış PyTorch CUDA runtime 12.8 |
| İş kuyruğu | Node.js JobManager / WorkerManager |
| Proje dosyası | `.my3d` sürüm 2, ZIP tabanlı metadata ve model asset'leri |
| Test/build | Vitest, TypeScript, Vite, tsup |

## Sistem gereksinimleri

| Bileşen | Doğrulanmış bilgi |
|---|---|
| İşletim sistemi | Gerçek UI/inference kabulü Windows 11 üzerinde yapıldı. Diğer platformlar bu doğrulamada test edilmedi. |
| Node.js | Vite 7 gereksinimi: `^20.19.0` veya `>=22.12.0`; npm gerekir. |
| Python | Gerçek Hunyuan runtime için Python 3.10 x64; doğrulanan sürüm 3.10.11. |
| GPU | NVIDIA CUDA uyumlu GPU ve sürücü gerekir. RTX 4070 12 GB üzerinde test edildi; bu minimum GPU gereksinimi değildir. |
| Bellek | Doğrulama GPU'sunda 12.282 MiB toplam bellek vardı; başka kartlar ve VRAM eşikleri için minimum değer belirlenmedi. |
| Disk | Shape checkpoint'i yaklaşık 3,82 GB ondalık boyutundadır; Python ortamı, kaynak checkout'u ve generation çıktıları ayrıca yer ister. Kesin toplam disk alt sınırı belirlenmedi. |

Doğrulanmış Python paketleri: PyTorch 2.7.1+cu128, CUDA runtime 12.8, Transformers 4.49.0 ve Diffusers 0.32.2. PyTorch wheel'i CUDA runtime'ını içerir; NVIDIA sürücüsü uyumlu olmalıdır. CPU-only model üretimi doğrulanmamıştır.

## Kurulum

### 1. Repository ve Node bağımlılıkları

```powershell
git clone https://github.com/BurakTurker1/Mesh_ai.git
cd Mesh_ai
npm ci
```

### 2. Hunyuan3D runtime ve shape checkpoint

Bu adımlar gerçek generation için gereklidir. Python 3.10 x64, `py` launcher ve uyumlu NVIDIA sürücüsü önceden kurulmuş olmalıdır. Kaynak checkout'u test edilmiş resmi revizyona sabitlenir:

```powershell
git clone https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git runtime/hunyuan3d/source
git -C runtime/hunyuan3d/source checkout f8db63096c8282cb27354314d896feba5ba6ff8a
.\scripts\setup-hunyuan3d.ps1
.\runtime\hunyuan3d\Scripts\python.exe scripts\download-hunyuan3d-shape.py
```

İndirme script'i resmi model revision'ını, beklenen dosya boyutunu ve yayımlanmış checkpoint SHA-256 değerini denetler; kesilmiş indirmeyi `.partial` üzerinden devam ettirebilir. Checkpoint ve runtime Git'e dahil edilmez. Model ağırlıkları Tencent lisansına tabidir; [model lisansını](https://huggingface.co/tencent/Hunyuan3D-2mini/blob/f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6/LICENSE) inceleyin.

### 3. Uygulamayı çalıştırma

```powershell
npm run dev
```

Üretim bundle'ı ve tip kontrolleri için:

```powershell
npm run build
```

## Kullanım

1. `npm run dev` ile uygulamayı başlatın.
2. Yeni bir proje oluşturun veya mevcut `.my3d` projesini açın.
3. Native dosya dialogundan desteklenen bir görsel seçin.
4. Generation'ı başlatın; job kimliği ve worker'ın gerçek aşama/progress bilgisini izleyin.
5. Tamamlanan GLB modelini Three.js viewport'unda inceleyin.
6. Projeyi `.my3d` olarak kaydedin. Üretilen model proje arşivine dahil edilir.
7. Projeyi daha sonra yeniden açarak modeli yükleyin.

Retry yeni Job ID üretir ve önceki işi geçmişte tutar. İşler ekranı kuyruktaki veya çalışan job'ı iptal etmeyi sunar. Worker gerçek yüzde sağlamadığında uygulama sahte yüzde üretmez.

## Proje mimarisi

```text
Mesh_ai/
├── electron/       # Main process, preload, IPC, JobManager ve güvenlik sınırları
├── src/            # React arayüzü, Three.js viewport, proje ve job tipleri
├── scripts/        # Hunyuan shape worker, runtime hazırlama ve checkpoint indirme
├── tests/          # Vitest birim ve entegrasyon testleri
├── docs/           # Tasarım, milestone ve doğrulama raporları
├── runtime/        # Yerel Python runtime, kaynak checkout ve model ağırlıkları (Git dışı)
├── generated/      # Yerel geçici üretim çıktıları (Git dışı)
└── library/        # Yerel model kütüphanesi (Git dışı)
```

```mermaid
flowchart LR
  UI[React renderer] -->|dar kapsamlı window.meshApi| PRE[Preload]
  PRE -->|doğrulanan IPC| MAIN[Electron main]
  MAIN --> JOB[JobManager / WorkerManager]
  JOB --> PY[Python Hunyuan3D shape worker]
  PY -->|GLB| STORE[Kontrollü generated alanı]
  STORE -->|doğrulanmış byte erişimi| VIEW[Three.js GLTFLoader viewport]
  STORE -->|asset gömme| PROJECT[.my3d v2 arşivi]
  PROJECT -->|yeniden açma| VIEW
```

Renderer genel dosya sistemi erişimi almaz. Görsel seçimi native dialog ile yapılır; job ve model erişimi IPC tarafında proje kapsamı ve dosya doğrulamalarıyla sınırlandırılır.

## Tamamlanan geliştirmeler

| Milestone | Kapsam | Durum |
|---|---|---|
| M01 | Electron güvenlik temelleri ve IPC sınırları | Tamamlandı |
| M02 | Proje yönetimi ve `.my3d` formatı | Tamamlandı; güncel writer v2, v1 okuma uyumluluğu sürer |
| M03 | Kalıcı JobManager, worker ve job lifecycle | Tamamlandı |
| M04 | GLB Quality Control analizi ve raporlama | Tamamlandı; belgelenmiş GLB alt kümesiyle sınırlı |
| M05 | Texture/UV/PBR denemeleri ve araştırmaları | Araştırma/spike; tamamlanmış UV unwrap veya PBR üretim özelliği yok |
| M06 | Hunyuan3D gerçek shape generation entegrasyonu | Tamamlandı; Windows/RTX 4070 kabulüyle doğrulandı |

## Yol haritası

Aşağıdaki aşamalar önerilen gelecek çalışmalardır; henüz tamamlanmış özellikler değildir.

### M07 — Model Editing & Export

- [ ] Model taşıma, döndürme ve ölçeklendirme.
- [ ] Kamera ve viewport iyileştirmeleri.
- [ ] Mesh bilgileri.
- [ ] GLB/GLTF ve OBJ dışa aktarma.
- [ ] Düzenlenmiş modeli `.my3d` içinde saklama.

### M08 — Materials & Textures

- [ ] UV tabanlı texture workflow araştırması.
- [ ] PBR materyal sistemi.
- [ ] Texture generation entegrasyonu.
- [ ] Texture önizleme ve düzenleme.

### M09 — Performance & Optimization

- [ ] GPU/VRAM yönetimi.
- [ ] Büyük mesh optimizasyonu.
- [ ] Bellek yönetimi.
- [ ] Üretim performansı iyileştirmeleri.

### M10 — Packaging & Distribution

- [ ] Windows paketleme ve EXE installer.
- [ ] BAT/yardımcı başlatma seçenekleri.
- [ ] Model ve bağımlılık yönetimi.
- [ ] Kullanıcı dostu kurulum.

## Test ve doğrulama

Yerel kontroller:

```powershell
npm run typecheck
npm test
npm run build
git diff --check
```

M06-03-R1 raporunda gerçek Windows UI'den generation, Hunyuan3D inference, GLB mesh bütünlüğü, Three.js viewport, `.my3d` kaydetme/yeniden açma ve VRAM örneklemesi doğrulandı. `nvidia-smi` ile 1 saniye aralıkta ölçülen tepe **7.087 / 12.282 MiB** idi. Üretim öncesi ortalamaya göre yaklaşık ek kullanım **5.140 MiB** olarak hesaplandı; aynı sırada başka GPU süreçleri de vardı ve bu değer Hunyuan sürecine kesin olarak atfedilemez. Ayrıntı için [M06-03-R1 Final Verification](docs/M06_03_R1_FINAL_VERIFICATION.md) raporuna bakın.

Son kayıtlı otomatik test sonucu: **138 geçti, 4 atlandı, 0 başarısız**. Atlamalar opt-in GPU integration testi ve Windows link izinlerine bağlı senaryolardı. Build başarılı olmakla birlikte Vite büyük bundle boyutu uyarısı verdi. En güncel yayın testi sonuçları `docs/M06_GITHUB_RELEASE.md` içinde kayıtlıdır.

## Katkıda bulunma

1. Bir değişiklik önermeden önce ilgili milestone raporlarını ve mevcut mimariyi inceleyin.
2. Değişikliği dar kapsamlı tutun; generation, JobManager veya M04 Quality Control sözleşmelerini değiştiren önerileri testleriyle birlikte açıklayın.
3. Bağımlılık eklemeden önce gerekçesini belirtin ve lisans/Windows uyumluluğunu doğrulayın.
4. `npm run typecheck`, `npm test`, `npm run build` ve `git diff --check` kontrollerini çalıştırın.
5. Pull request açıklamasında değişikliği, test sonuçlarını ve kullanıcıya görünen etkileri belirtin. Model ağırlığı, kullanıcı `.my3d` projesi veya kişisel veri eklemeyin.

## Lisans

Repository kökünde Mesh AI kaynak kodu için bir `LICENSE` dosyası bulunmuyor; bu nedenle proje lisansı burada ilan edilmemiştir. Kaynak kodun yeniden kullanımı veya dağıtımı için hak sahiplerinden lisans açıklaması alınmalıdır. Hunyuan3D checkpoint'i ayrı olarak Tencent'in [Hunyuan 3D 2.0 Community License](https://huggingface.co/tencent/Hunyuan3D-2mini/blob/f90a0f7df7d5e6f71109cf333f6a95a0ae3194a6/LICENSE) koşullarına tabidir.

## İletişim

Kaynak kodu, milestone raporları ve proje güncellemeleri: [github.com/BurakTurker1/Mesh_ai](https://github.com/BurakTurker1/Mesh_ai).
