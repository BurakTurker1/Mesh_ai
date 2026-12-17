# Mesh AI

Mesh AI, Windows üzerinde yerel çalışan yapay zekâ destekli bir 3B üretim ve kalite kontrol masaüstü uygulamasıdır. M06 generation entegrasyonu tamamlanmıştır; gerçek image-to-3D üretimi Hunyuan3D-2mini Turbo'nun shape-only pipeline'ını kullanır.

> M06 tamamlandı. Sonraki planlanan aşama M07 — Model Editing & Export'tur. M07 kapsamındaki mesh düzenleme ve ek dışa aktarma iş akışları bu sürümde tamamlanmış özellikler olarak sunulmaz.

## Özellikler

- Electron masaüstü uygulaması; React, TypeScript ve Three.js arayüzü.
- Güvenli native dosya dialoguyla görsel seçimi, dosya/içerik doğrulaması ve nesne odağı/kırpma alanı.
- Hunyuan3D-2mini Turbo ile yerel NVIDIA CUDA GPU üzerinde gerçek şekil üretimi. Test edilen kurulum Windows 11 ve RTX 4070 12 GB'tır.
- JobManager/WorkerManager üzerinden kalıcı generation işleri; gerçek worker aşaması ve progress bilgisi, queued/running/completed/failed/cancelled durumları, cancel ve eski işi koruyan yeni Job ID'li generation retry.
- Üretilen GLB'yi güvenli main-process erişimiyle Three.js GLTFLoader viewport'unda görüntüleme.
- Sürümlü `.my3d` v2 proje arşivi; GLB proje içine gömülür, proje yeniden açılınca yeniden yüklenir.
- M04 Quality Control: desteklenen GLB 2 alt kümesinde geometri, topoloji, normal, UV varlığı ve temel materyal/texture referans analizi; proje kapsamına bağlı kalıcı analiz job'ları.
- Türkçe arayüz ve yerel öncelikli iş akışı.

## Üretim kapsamı ve sınırlamalar

Hunyuan entegrasyonu bu aşamada shape-only geometri üretir. Kaynak fotoğraf mesh'e texture olarak uygulanmaz; UV unwrap, profesyonel PBR texture üretimi, mesh düzenleme ve M07 export iş akışları bu tamamlanmış M06 kapsamına dahil değildir.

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

M06 final doğrulamasında typecheck/build geçti; test paketi 138 geçti, 4 atlandı, 0 başarısız oldu. Skip'ler opt-in gerçek inference testi ve Windows link izni isteyen senaryolardır. Gerçek Windows UI üretimi, GLB doğrulaması, `.my3d` save/reopen ve VRAM ölçümü için [M06-03-R1 Final Verification](docs/M06_03_R1_FINAL_VERIFICATION.md) raporuna bakın. Generation uygulaması ve UI akışı [M06-03 raporunda](docs/M06_03_GENERATION_WORKFLOW_UX.md) açıklanır; R1 sonradan tamamlanan son doğrulamayı belgeler.

## M06 dokümantasyonu

- [M06 mimari tasarımı](docs/M06_INTEGRATION_DESIGN.md)
- [M06-01 GLB erişim ve proje depolama](docs/M06_01_GLB_STORAGE.md)
- [M06-02 generation job](docs/M06_02_GENERATION_JOB.md)
- [M06-02 R3 Windows runtime recovery](docs/M06_02_R3_RUNTIME_RECOVERY.md)
- [M06-03 Generation Workflow & UX](docs/M06_03_GENERATION_WORKFLOW_UX.md)
- [M06-03-R1 Final Verification](docs/M06_03_R1_FINAL_VERIFICATION.md)

## Yerel dosyalar

Python runtime'ı, Hunyuan3D kaynak checkout'u ve checkpoint'ler `runtime/`; geçici generation çıktıları `generated/`; yerel model kütüphanesi `library/` altındadır. Bu veriler repoya gönderilmez. `.my3d` test veya kullanıcı projeleri de otomatik olarak stage edilmemelidir.
