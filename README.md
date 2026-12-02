# Mesh AI

> Sürüm kapsamı, güvenlik ve bilinen sınırlamalar için [Değişiklik Günlüğü](CHANGELOG.md) dosyasına bakın.

Windows için yerel öncelikli 3B varlık üretim ve kalite kontrol masaüstü stüdyosu.

Mesh AI; Electron, React/TypeScript ve Three.js tabanlıdır. Proje dosyaları, güvenlik-kontrollü Electron main process tarafından; kalıcı görevler ve model kalite analizi ise proje kapsamına bağlı iş kuyruğuyla yönetilir. Gerçek geometri üretimi yerel Python/CUDA motorlarının kurulu olmasını gerektirir.

## Özellikler

- Hunyuan3D ile fotoğraftan dokusuz GLB geometri üretimi
- Tek görsel ve toplu üretim modları
- Nesne odağı için kırpma alanı
- Three.js ile gerçek GLB mesh önizlemesi ve tel kafes görünümü
- Geometri kalite kontrolü, GLB/OBJ dışa aktarma ve `.my3d` proje kapsayıcısı
- GLB kalite raporları: geometri, topoloji, normaller, UV varlığı ve materyal/texture referans kontrolleri
- Kalıcı görev yöneticisi: ilerleme, iptal, açık retry ve yeniden başlatma recovery akışları
- Yerel varlık kütüphanesi: modeli kalıcı olarak kaydeder ve tekrar görüntüler
- Tamamen Türkçe arayüz, yerel öncelikli çalışma

## Güvenlik ve proje yönetimi

- Electron 45.6.0; `contextIsolation`, `sandbox` ve `webSecurity` açık, `nodeIntegration` kapalıdır.
- Sınırlı preload API'si (`window.meshApi`), IPC sender/payload doğrulamaları, dosya yolu/tür kontrolleri ve `shell: false` alt süreçleri kullanılır.
- `.my3d`, `project.json` içeren ZIP tabanlı sürümlü proje formatıdır. Proje oluşturma, açma, kaydetme, Farklı Kaydet ve son projeler main process üzerinden yürütülür.
- Görev kuyruğu FIFO çalışır; aynı anda tek görev yürütür. Görevler kalıcı kaydedilir, iptal edilebilir ve açık retry ile yeniden denenebilir. Proje sahipliği/kapsamı main process'te doğrulanır.

## M04 — Kalite kontrolü

Kalite kontrolü, aynı proje kapsamındaki tamamlanmış ve doğrulanmış geometri işlerinden türetilen GLB asset'lerini analiz eder. GLB 2'nin desteklenen alt kümesinde geometri/topoloji, normaller, UV koordinatlarının varlığı ve materyal/texture referanslarını denetler; ölçümleri ve bulguları Türkçe raporlar. Analiz Node worker thread'inde yürütülür; ilerleme, iptal, retry ve kaynak dosya değişikliği kontrolleri bulunur. Ayrıntılar için [M04 Quality Control](docs/QUALITY_CONTROL.md) belgesine bakın.

Kalite kontrolü UV unwrap veya materyal üretmez. Mevcut palette worker gerçek UV texture atlası değil, vertex color üretir. Base color, metallic/roughness, normal, AO ve emissive haritalarından oluşan profesyonel PBR üretimi henüz uygulanmamıştır. GLB analiz kapsamı genel amaçlı glTF/OBJ/STL desteği değildir.

## Üretim akışı

1. Fotoğraf ekleyin ve hedef nesneyi kırpın.
2. **Tek görsel** modunda bir model; **Toplu üretim** modunda her fotoğraf için ayrı model üretin.
3. Dokusuz mesh'i önizlemede inceleyip onaylayın.
4. Modeli kütüphaneye ekleyin veya GLB/OBJ olarak dışa aktarın.

> Tek fotoğrafta görünmeyen yüzeyler tahmin edilir. İnsan için baştan ayağa tek kişi, sade arka plan ve doğru kırpma en iyi sonucu verir.

## Gereksinimler

- Windows 10/11
- NVIDIA CUDA uyumlu GPU (test edilen: RTX 4070, 12 GB VRAM)
- Python 3.10
- Node.js 20+

## Çalıştırma

```powershell
npm install
npm run dev
```

```powershell
npm run typecheck
npm test
npm run build
```

## Git ve yerel modeller

`runtime/`, `engines/`, `generated/`, `library/` ve yerel yedekler Git'e gönderilmez. İlk üretimde model ağırlıkları yerel önbelleğe indirilir.

## Doku durumu

Mevcut doku worker'ı fotoğraftan UV unwrap veya PBR atlası üretmez; palet renklerini mesh vertex renklerine yazar. Bu çıktı gerçek texture/PBR olarak değerlendirilmemelidir. UV unwrap ve gerçek PBR materyal desteği M05 kapsamındadır ve henüz başlamamıştır.

## Test ve doğrulama durumu

2026-12-02 M04 release kontrolünde `npm run typecheck`, `npm test`, `npm run build` ve `git diff --check` başarılıdır. Vitest sonucu 129 geçti, 2 symlink testi atlandı. Normal Windows oturumunda `npm start` Vite ve Electron penceresini açtı; React arayüzü yüklendi ve İşler ekranındaki Yenile işlemi `window.meshApi.jobs()` üzerinden boş görev listesini aldı. Kaydedilmiş aktif proje bulunmadığından `qualityAssets()` çağrısı yapılmadı. Junction/reparse dışa yönlendirme testi ayrıca başarılıdır; kalite kaynağı dosya symlink testi izin nedeniyle atlanmıştır. Gerçek geometri üretimi ve gerçek GLB uçtan uca analizi doğrulanmadı.

## Bilinen sınırlamalar

- Hunyuan3D/TripoSR Python, ağırlıklar ve CUDA runtime bu depoya dahil değildir; gerçek geometri üretimi yerel kurulum ve uyumlu donanım gerektirir.
- Gerçek kullanıcı üretimi GLB ile uçtan uca M04 analizi doğrulanmamıştır. Test GLB'leri sentetik fixture'lardır.
- M04 yalnız belgelenen GLB 2 alt kümesini işler; harici texture'ları raster olarak çözümlemez.
- M04'ün gerçek Windows Electron yaşam döngüsü ve `window.meshApi` IPC akışı kabul testiyle doğrulanmalıdır. Symlink/junction testleri izin yoksa SKIPPED sayılır.
- M05 UV unwrap, gerçek PBR texture üretimi ve materyal export'u henüz uygulanmamıştır.
- Vite production bundle'ı 500 kB üzeri boyut uyarısı verir.

Güvenlik, proje formatı ve aşama kapsamı için [Değişiklik Günlüğü](CHANGELOG.md) ve [Güvenlik modeli](docs/SECURITY.md) dosyalarına bakın.

## Lisans notu

Hunyuan3D kaynak kodu ve ağırlıkları Tencent lisans koşullarına tabidir. Ticari kullanımdan önce bu koşulları inceleyin.
