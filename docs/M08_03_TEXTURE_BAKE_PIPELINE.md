# M08-03 — Texture Bake Pipeline

## Sonuç

**PASS (küçük deterministik fixture kapsamı).** UV0 koordinatlarından rasterize edilen Base Color PNG oluşturuldu, PNG GLB’ye gömüldü ve çıktı `GLTFLoader` ile yeniden yüklendi. Kaynak GLB baytları, pozisyon, UV ve sahne transformları testte korundu. Büyük R4 GLB üzerinde bake çalıştırılmadı; yüksek poligon ölçeği doğrulanmış değildir.

## Başlangıç Git durumu

- Branch: `feature/m04-quality-control`
- HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıçta çalışma ağacı temiz değildi. Önceden değiştirilmiş dosyalar: `docs/project-format.md`, `electron/job-manager.ts`, `electron/main.ts`, `electron/security.ts`, `src/App.tsx`, `src/project-core.ts`, `src/types.ts`, `tests/project.test.ts`, `tests/security.test.ts`, `tests/quality-integration.test.ts`.
- Başlangıçtaki untracked M00/M08-01/M08-02 raporları, `scripts/requirements-uv.txt`, `scripts/setup-uv-worker.ps1`, `scripts/uv-mapping-worker.py` ve `tests/uv-mapping-worker.test.ts` korundu. Hiçbir kullanıcı değişikliği geri alınmadı.

## Mimari ve dosya değişiklikleri

- `scripts/texture-bake-worker.py` — UV üçgenlerini barycentrik enterpolasyonla RGBA atlasına rasterize eder; material Base Color faktörünü, `COLOR_0` vertex renklerini ve desteklenen gömülü/data URI Base Color PNG/JPEG görselini birleştirir. RGB linear uzayda çarpılır ve PNG için sRGB’ye kodlanır. Alpha da çarpılır. Ada çevresine en yakın dolu texel ile sınırlı dilation/padding uygular. Çıktı PNG’yi yeni GLB bufferView/image/texture olarak ekler ve ilgili materyallerin Base Color değerlerini bake edilmiş texture’a bağlar.
- `scripts/requirements-bake.txt` — NumPy 2.2.6, Pillow 12.3.0 ve SciPy 1.15.3 sürümlerini sabitler. `runtime/uv` zaten bu sürümlere sahipti; kurulum veya ortam değişikliği yapılmadı. `scripts/setup-uv-worker.ps1` beklenen sürümleri ve xatlas 0.0.11’i doğruluyor.
- `electron/main.ts`, `electron/job-validation.ts`, `electron/job-result-validation.ts`, `electron/security.ts`, `electron/job-manager.ts`, `src/job-types.ts`, `src/types.ts` — Mevcut job/worker, kapsam doğrulama, IPC sonuç doğrulaması ve kontrollü `generated` erişimine `texture-bake` türünü ekler. İş onaylanmış ve UV’li model gerektirir; CPU’da `runtime/uv` Python’ını çalıştırır, ilerleme/iptal sinyallerini mevcut WorkerManager üzerinden taşır, çıktı PNG/GLB biçimini ve konumunu doğrular.
- `electron/temporary-files.ts` — Başarı/hata/iptal sonrasında bake worker’ın geçici girdilerini ve çıktılarını temizlemek için ortak yardımcı.
- `src/App.tsx` — UV atlası hazır olduğunda “Base Color Bake” job düğmesi ve sonuç bilgisi. Job tamamlanınca baked GLB viewport model kaynağı olur. Bake edilmiş Base Color/opacity override’ları beyaza/1’e normalleştirilir; Roughness/Metalness ve transform korunur, M07 kaynak kimliği değişim davranışıyla geçmiş model kaynağına taşınmaz.
- `tests/texture-bake-worker.test.ts`, `tests/job-manager.test.ts` — Deterministik GLB, worker round-trip, hata/iptal ve job yaşam döngüsü testleri.
- `docs/M08_03_TEXTURE_BAKE_PIPELINE.md` — Bu rapor.

## Algoritma ve kapsam

Varsayılan çözünürlük proje ayarıdır (`1024×1024`); 512 ve 2048 de desteklenir. Varsayılan padding atlas boyutunun yaklaşık yüzde 0,5’i, en az 2 piksel ve en fazla 32 pikseldir; M08-02 UV metadata’sındaki padding değeri açıkça aktarılır. Her üçgen UV uzayında piksel merkezlerinde rasterize edilir ve barycentrik ağırlıklarla vertex rengi, materyal faktörü, varsa kaynak texture ve alpha enterpole edilir. Boş texeller en yakın kaplı texelden padding mesafesine kadar doldurulur.

UV’siz, aralık dışı veya sonlu olmayan UV verisi güvenli hata üretir; kaynak GLB’ye yazılmaz. Farklı materyallerin aynı texel alanını paylaşması bake sırasında saptanır ve yanlış renk üretmek yerine görev durdurulur. Texture referansı UV0 ile sınırlıdır. Harici dosya URI’si, KTX/texture extension’ları ve üçgen olmayan primitive’ler bu worker’da desteklenmez.

PNG, glTF Base Color texture’ı olarak GLB içerisine gömülür; ayrı PNG aynı kontrollü job klasöründe önizleme/teslim çıktısıdır. Mevcut `.my3d` v2 kayıt yolu `generation.texture.glbPath` dosyasını arşive gömer; bake GLB’si bu yolda olduğundan texture ayrı dosya yoluna bağımlı değildir. Arşivleme davranışı bu görevde değiştirilmedi. Masaüstünde kaydet/aç turu ayrıca elle doğrulanmalıdır.

## Testler ve doğrulama

- Python: `runtime/uv/Scripts/python.exe` CPython 3.10.11 x64; NumPy 2.2.6, Pillow 12.3.0, SciPy 1.15.3. Python worker testi gerçek pinli ortamda çalıştı.
- Bake fixture: tek bir iki materyalli vertex-color mesh ve ayrı tek renk materyalli ikinci mesh; toplam dört üçgen. 512, 1024 ve 2048 atlasları üretildi. PNG RGBA boyutu doğrulandı; kaplı piksellerden fazla alpha-dolu pixel bulunması padding/dilation’ı doğruladı. GLB PNG texture’ı gömülü olarak tekrar `GLTFLoader` ile açıldı; materyal map’leri sRGB color space ile yüklendi.
- Geometri: çıktı mesh pozisyon dizileri, UV dizileri ve root transformu girdi fixture’ıyla eşleşti; kaynak GLB dosya baytları aynı kaldı. Şeffaf materyal için alpha ve `BLEND` davranışı tekrar yüklenen GLB’de doğrulandı.
- Geçersiz UV: UV0’sız GLB reddedildi; worker’ın yazmış olabileceği PNG/GLB çıktısı bırakmadığı doğrulandı.
- İptal: WorkerManager AbortSignal ile aktif Python worker durduruldu; çağıranın geçici dosyaları `removeTemporaryFiles` ile kaldırıldı.
- JobManager: `texture-bake` job kimliği, ilerleme, tamamlanma ve sonuç mevcut kalıcı job yaşam döngüsünde test edildi; UV/onay koşulu ve sonuç metadata şeması doğrulandı.
- Ölçülen fixture bake süresi / tepe worker çalışma kümesi: 512 — 47 ms / 62,033,920 bayt; 1024 — 144 ms / 70,881,280 bayt; 2048 — 560 ms / 188,968,960 bayt. Bunlar küçük fixture’a ait, işlem başlangıç yükü dahildir ve yüksek poligon modele genellenemez.
- `npm run typecheck`: PASS.
- Hedefli `npx vitest run tests/texture-bake-worker.test.ts`: PASS, 3 test.
- Tam `npm test`: PASS, 23 dosya geçti, 183 test geçti, 1 dosya ve 4 test atlandı. Atlananlar: Hunyuan gerçek generation entegrasyonu için `M06_REAL_HUNYUAN=1` ayarlı değildi; Windows ortamında symlink/junction ve hard-link işlemleri izin hatası verdiği için güvenlik testlerinin 3 koşullu senaryosu skip edildi. Tam test paketi içindeki mevcut `model-access` ve proje arşiv testleri R4 GLB’yi kullandı; bu M08-03 bake fixture’ına eklenmedi ve bake worker üzerinde çalıştırılmadı.
- `npm run build`: PASS, exit code 0. Vite bundle boyutu için mevcut 500 kB üstü uyarısı var; build’i engellemedi.
- `git diff --check`: PASS.
- Gerçek Electron masaüstü bake UI smoke testi bu aşamada yapılmadı. GLTFLoader round-trip ve worker doğrulaması otomatik Node/Python testidir; masaüstü gözlemi yerine geçmez.

## M04 ve önceki özellikler

M04 Quality Control kaynak kodları değiştirilmedi. `tests/quality-integration.test.ts` başlangıçta kullanıcı tarafından değiştirilmişti ve bu görevde düzenlenmedi. Mevcut M06 güvenli model okuma ve `.my3d` arşivleme yolları korunmuştur. Bake GLB’si job sonucu yoluyla kontrollü üretilmiş dosya olarak yetkilendirilir. M07 transform/materyal alanları korunur; Base Color ve opacity değerleri texture’a bake edildiği için aynı değeri ikinci kez uygulamayı önleyecek şekilde nötrlenir.

## Bilinen sınırlamalar ve riskler

- 1,13 milyon vertex / 2,26 milyon yüz R4 GLB üzerinde unwrap’ın daha önce tamamlanamaması nedeniyle bu bake aşamasında da büyük model çalıştırması yapılmadı. Rasterizer yüz başına UV bounding box geçici dizileri oluşturur; çözünürlük ve üçgen sayısı arttıkça CPU zamanı/çalışma kümesi büyür. Fixture’ın yaklaşık 180 MiB tepe kullanımı büyük mesh için güvenlik garantisi değildir.
- 2048 çözünürlükte atlasın RGBA belleği, kaplı/owner dizileri ve dilation ara dizileri aynı anda bellekte tutulur. Daha büyük atlas veya çok sayıda yüz için chunk/tile rasterizasyonu ve bellek sınırı gerekir.
- Materyallerin UV adaları çakışıyorsa bake reddedilir; otomatik UV yeniden açma bu aşamada yapılmaz.
- Harici Base Color görselleri ve uzantılar desteklenmediğinden, böyle modellerde anlaşılır hata ile durulur. Normal/Roughness/Metalness/AO haritaları, AI üretimi ve texture painting kapsam dışıdır.
- Electron masaüstünde UI, job iptali ve `.my3d` yeniden açma akışının manuel smoke testi sonraki doğrulamaya kalmıştır.

## M08-04 önerisi

Önce masaüstünde onaylı model → UV → bake → viewport → `.my3d` kaydet/kapat/aç akışını doğrulayın. Ardından ayrı bir performans milestone’unda daha orta boy fixture’larla mesh/çözünürlük bellek profili toplayın, tile tabanlı rasterizasyon ve güvenli yüz/atlas limitleri ekleyin. Sonraki texture haritalarına geçmeden önce farklı materyallerin çakışmayan UV atlaslarında renk/alpha semantiğini ve harici texture desteği kararını netleştirin.

## Son Git durumu

- Branch ve HEAD başlangıçla aynı: `feature/m04-quality-control`, `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`.
- Branch değiştirme, reset, clean, checkout, commit veya push yapılmadı.
- Başlangıçtaki kullanıcı değişiklikleri korundu. M04 QC kodunda bu görev kaynaklı değişiklik yoktur.
