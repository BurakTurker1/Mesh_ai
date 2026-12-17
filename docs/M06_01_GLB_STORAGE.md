# M06-01 — GLB erişim ve proje depolama altyapısı

Tarih: 2026-12-16
Proje: `C:\Mesh\Mesh_ai`
Branch: `feature/m04-quality-control`
HEAD: `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b`

## Karar

**PASS.** Gerçek R4 Hunyuan3D GLB’si güvenli IPC üzerinden okundu, Three.js `GLTFLoader` ile parse edildi, `.my3d` arşivine gömüldü ve taşınmış proje kopyasından checksum doğrulamasıyla tekrar okundu. Eski v1 `.my3d` arşivi açılıp kaydedilebildi. M04 Quality Control dosyaları ve testleri değişmedi.

## Kök nedenler ve çözüm

- `model:read` yalnızca `library/` altını kabul ediyordu; Hunyuan çıktısı `generated/` altında olduğundan görüntüleyiciye verilemiyordu. Yeni main-process denetimi kütüphane içi GLB’leri ve yalnızca etkin proje kapsamındaki tamamlanmış geometry/texture işlerinin doğrulanmış, tam eşleşen çıktı yollarını kabul ediyor. Preload yalnızca `readModel(path)` ile sınırlı kaldı; renderer’a genel dosya sistemi API’si verilmedi.
- Yol mutlak olmalı; dosya gerçek yolu izinli kökün içinde kalmalı, normal dosya ve `.glb` olmalı, symlink/başka dizin ve path traversal reddedilmeli. Üretilen GLB, header/length kontrolünden sonra en çok 100 MiB olarak okunuyor. Proje içi dosya okumada renderer yolu yerine 64 karakterlik içerik hash’i kullanılıyor.
- `model:read` yanıtı Node `Buffer` yerine kopyalanabilir `Uint8Array` olarak dönüyor. Proje modeli için yeni `project:read-asset` IPC’si yalnızca açık `.my3d` içindeki metadata referansını çözüyor; sabit `models/<sha256>.glb` adı, boyut, ZIP CRC, GLB başlığı ve SHA-256 doğrulanıyor.
- Önceki `.my3d` yazıcısı modelleri arşive koymuyordu ve arşiv tavanı 20 MiB idi. Format v2, generation ve texture GLB varlıklarını hash’li arşiv girdileri olarak saklıyor. ZIP sınırları kaldırılmadı: arşiv 128 MiB, tek girdi 100 MiB, açılmış toplam 128 MiB, 256 girdi ve sıkıştırma oranı 100 ile sınırlı; ZIP64 hâlâ reddediliyor. Proje sahipliği fingerprint’i de aynı arşiv tavanını kullanıyor.
- Arşiv içeriği çıkarılmıyor. Proje kapanıp yeniden açıldığında görüntüleyici dosya yolunu değil, arşiv asset kimliğini kullanıyor; proje başka klasöre taşınsa da model arşivden yükleniyor. Eksik, CRC’si bozuk veya hash’i uyuşmayan model kontrollü hata olarak döner.

## `.my3d` uyumluluğu

Okuyucu v1 ve v2’yi kabul eder. Eski v1 dosyaları bellekteki ek alanlarla açılır ve sonraki kayıtta v2 olarak yazılır; mevcut kaynak yolları ve generation metadata korunur. `generation.archiveAsset` ile opsiyonel texture asset referansı taşınabilir GLB’yi tanımlar. Kaydetme sırasında aynı içerik hash’ine sahip dosyalar tek girdide birleştirilir.

ZIP arşivi doğrulama için belleğe alınır. Üst sınır 128 MiB olduğundan kaynak tüketimi sınırlıdır; ancak AdmZip yazımı ve arşiv doğrulaması büyük projelerde geçici olarak ek bellek kullanabilir. Tek model sınırı 100 MiB, toplam arşiv sınırı 128 MiB’dir.

## Gerçek R4 GLB doğrulaması

- Girdi: `runtime/hunyuan3d/test-output/blue-ceramic-vase.glb` (40,666,068 bayt).
- Üretilen model Hunyuan3D GLB’si olarak mevcut dosyadan okundu; Three.js `GLTFLoader.parse` başarılı oldu.
- Mesh: 1,129,613 vertex, 2,259,160 face; boş değil. Tüm position koordinatları sonlu.
- Bounding box min `[-1.0006673, -1.0011801, -1.0008330]`, max `[0.9935980, 0.9951275, 0.9945896]`; değerler sonlu ve hacim boş değil.
- `.my3d` arşivi 14,926,825 bayt oldu. Taşınan kopya tekrar açıldı; çıkarılan model boyutu ve içerik doğrulaması metadata ile eşleşti.

## Değiştirilen ve oluşturulan dosyalar

Bu görev kapsamında düzenlenen: `electron/main.ts`, `electron/preload.ts`, `electron/project-archive.ts`, `electron/project-management.ts`, `electron/project-ownership.ts`, `electron/security.ts`, `src/App.tsx`, `src/Viewport.tsx`, `src/project-core.ts`, `src/types.ts`, `tests/project-management.test.ts`, `docs/project-format.md`.

Yeni: `electron/model-access.ts`, `tests/model-access.test.ts`, `docs/M06_01_GLB_STORAGE.md`.

Başlangıçta zaten kullanıcı tarafından değiştirilmiş olan `electron/main.ts`, `scripts/hunyuan-shape.py`, `scripts/setup-hunyuan3d.ps1` ve M00/M06 dokümanları korunmuştur. Bu görev Hunyuan Python ortamına veya checkpoint’e dokunmadı; yeni bağımlılık eklemedi.

## Testler

- `npx tsc --noEmit`: başarılı.
- İlgili testler: `tests/model-access.test.ts` ve `tests/project-management.test.ts`, başarılı. Gerçek R4 GLB erişimi ve Three.js parse’ı, yetkisiz dizin/traversal, 40 MB model gömme-taşıma-açma, eksik/bozuk model ve v1 uyumluluğu kapsandı.
- Worker protokol testleri: tam pakette `tests/job-manager.test.ts` içinden başarılı.
- `npm test`: 14 dosya geçti; 136 test geçti, 1 mevcut test atlandı. M04 kalite testleri de geçti.
- `npm run build`: başarılı. Vite yalnızca mevcut büyük renderer chunk’ı (819.28 kB) için boyut uyarısı verdi.
- `git diff --check`: başarılı.
- Başlangıçta bu görev için ayrıca kaydedilmiş bir tam test baseline sonucu yoktu; bu nedenle sayısal önce/sonra karşılaştırması yapılamadı. Mevcut tam paket sonucu yukarıdadır.

## M04 ve Git kontrolü

M04 Quality Control kaynakları, API davranışı ve test dosyaları değişmedi; M04 dosyaları için `git status`/diff sorgusu boş döndü. Başlangıç ve bitiş branch’i `feature/m04-quality-control`, HEAD `bbe1a8c591a6dfd4ee3cae9c40823b155c9ca14b` olarak aynı kaldı. Başlangıçtaki tüm kullanıcı değişiklikleri yerinde; yalnızca yukarıda belirtilen görev dosyaları eklendi/değiştirildi. Commit veya push yapılmadı.

## Bilinen sınırlar ve sonraki aşama

- GLB erişim ve ZIP bütçesi şimdilik 100 MiB tek model / 128 MiB arşiv ile sınırlı; daha büyük modeller için streaming ZIP okuyucu ve disk-temelli staging gerekir.
- Görsel seçimi, generation UI ve generation akış değişiklikleri bu aşamanın dışında tutuldu. Sonraki aşamada mevcut asset kimliği arayüz ve kaydetme/açma akışıyla bütünleştirilebilir.
- Shape-only GLB parse edildi; texture generation bu doğrulamanın kapsamına dahil değil.
