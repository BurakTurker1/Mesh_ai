# M08-05 — Texture Preview & Editor

## Sonuç

**PARTIAL PASS.** Editör ekranı, kanallı PNG önizlemesi, bağımsız 3B önizleme ve mevcut bake işlerini yeniden çalıştırma akışı uygulandı. Typecheck, tam otomatik test paketi, build ve diff-check geçti. Electron masaüstünde görsel/etkileşim doğrulaması ve bu ekran üzerinden gerçek bake’in yeniden çalıştırılması bu oturumda yapılmadı; bu nedenle uçtan uca masaüstü kabulü açık.

## Başlangıç durumu

- Branch: `feature/m04-quality-control`
- HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıç çalışma ağacında zaten değişmiş tracked dosyalar: `docs/project-format.md`, `electron/job-manager.ts`, `electron/job-result-validation.ts`, `electron/job-validation.ts`, `electron/main.ts`, `electron/security.ts`, `src/App.tsx`, `src/job-types.ts`, `src/project-core.ts`, `src/types.ts`, `tests/job-manager.test.ts`, `tests/project.test.ts`, `tests/quality-integration.test.ts`, `tests/security.test.ts`.
- Başlangıçta untracked M00/M08 raporları, M08 worker/setup dosyaları, `electron/temporary-files.ts` ve UV/Base Color/PBR test dosyaları da vardı. Bunlar korunmuştur.
- Branch veya HEAD değiştirilmedi. Reset, clean, checkout, commit ve push çalıştırılmadı.

## Mimari ve değiştirilen dosyalar

- Yeni `src/TextureEditor.tsx`: harita/kanal seçimi, ölçekleme ve sığdırma görünümü, çözünürlük/padding kontrolleri, bake işinin durumu/iptali ve bağımsız 3B model önizlemesi.
- `src/App.tsx`: “Texture Editor” gezinme sayfası; mevcut `texture-bake` ve `pbr-map-generation` JobManager görevlerini yeniden kullanır. Mevcut worker/job akışları değişmedi. Çözünürlük ve padding, var olan proje alanlarından alınır ve iş oluşturulurken mevcut worker’lara gider.
- `src/Viewport.tsx`: aynı Three.js `Viewport` bileşenini düzenleme kapalı olarak ikinci bir preview alanında kullanabilmek için opsiyonel ışık yoğunluğu kontrolü eklendi. Ana viewport kendi varsayılan ışığını korur; preview kapatılınca renderer, kontroller ve sahne kaynağı bileşenin mevcut cleanup’ıyla dispose edilir.
- `src/styles.css`: harita ve model preview panelleri ile responsive yerleşim.
- `electron/main.ts`, `electron/preload.ts`, `src/types.ts`: yeni, dar kapsamlı `textures:read-generated` IPC’si.
- Yeni `electron/texture-preview.ts` ve `tests/texture-preview.test.ts`: job/harita eşleşmesi ve PNG imza/çözünürlük doğrulaması.
- Yeni `docs/M08_05_TEXTURE_PREVIEW_EDITOR.md`: bu rapor.

Bu görevde `.my3d` metadata şeması, GLB formatı, kalıcı asset yönetimi, M04 Quality Control API’si ve M08 worker kodları değiştirilmedi.

## Önizleme ve güvenlik davranışı

IPC renderer’dan dosya yolu almaz. Sadece UUID biçimindeki görev kimliği ve `base-color`, `metallic-roughness` veya `normal` rolü kabul edilir. Main process görev kaydını aktif proje kapsamına göre bulur; görev tamamlanmış olmalı ve `validatedJobResult` ile geçerli bulunmalıdır. İstenen PNG yolu yalnızca görev tipinin ilgili sonuç alanından seçilir, generated kök dizinine göre doğrulanır ve `readFileOnce` ile en fazla 32 MiB, symlink takip etmeden okunur. PNG imzası ve kare 512/1024/2048 boyutları kontrol edilir.

Harita paneli gerçek PNG verisini canvas’ta gösterir. Base Color için RGB ve RGBA; Metallic-Roughness ve Normal için RGB ve R/G/B kanalları seçilebilir. 50%, sığdır, 200% ve 400% görünüm seçenekleri vardır. Eşzamanlı 3B panel `Viewport`/GLTFLoader ile görev GLB’sini açar; OrbitControls ile model döndürme ve yakınlaştırma, ayrıca preview’e özel ışık kaydırıcısı sağlar. Model ve texture mevcut tamamlanmış job çıktılarından gelir; yeni iş kendine ait yeni çıktı yolu kullandığı için önceki texture, iş sürerken yerinde kalır.

Yeniden bake düğmeleri mevcut CPU worker görevlerini kullanır. Çözünürlük 512/1024/2048; padding 1–32 px aralığında ayarlanır. JobManager’ın gerçek progress mesajı ve iptal API’si kullanılır; sahte yüzde üretilmez. Başarısız/iptal edilmiş görevde eski tamamlanmış çıktı önizlemede kalır.

## Testler ve kontroller

- `npm run typecheck`: **PASS**.
- Hedefli: `npx vitest run tests/texture-preview.test.ts tests/pbr-map-worker.test.ts tests/texture-bake-worker.test.ts tests/job-manager.test.ts`: **PASS**, 4 dosya / 64 test.
- `npm test`: **PASS**, 25 dosya geçti, 1 dosya atlandı; 193 test geçti, 4 test atlandı. Atlamalar: Hunyuan gerçek inference testi için çevresel opt-in, symlink/hard-link oluşturma izni gerektiren üç güvenlik senaryosu. M04 hard-link senaryosu Windows `EPERM` nedeniyle atlandı; test değiştirilmedi.
- `npm run build`: **PASS**. Vite’ın 500 kB üstü JS chunk uyarısı mevcut; UI bundle’ı 915.99 kB minified / 247.67 kB gzip.
- `git diff --check`: **PASS**. PowerShell Git, iki dosyada LF/CRLF dönüşüm uyarısı verdi; whitespace hatası raporlamadı.
- Yeni test, worker türü ve harita rolü eşleşmesini, desteklenen PNG çözünürlüklerini ve hatalı imza/boyutları kapsar. M08-03/04 mevcut fixture testleri ayrıca Base Color/PBR worker’larını, round-trip, çözünürlük ve iptali test etti.
- Electron ekranı, kanal değişimi, gerçek ışık etkileşimi, aktif bake iptali ve gerçek UI’dan açılmış texture’ın görsel sonucu masaüstünde elle kontrol edilmedi.

## M04 ve önceki işlerin korunması

M04 kaynak kodu veya QC davranışı bu görev kapsamında değiştirilmedi. `tests/quality-integration.test.ts` başlangıçta zaten kullanıcı değişikliği olarak modified durumdaydı; bu görevde açılıp düzenlenmedi. M04’teki Windows hard-link testi olduğu gibi tutuldu ve izin nedeniyle atlandı. Başlangıçtaki diğer modified/untracked dosyalar da silinmedi veya geri alınmadı.

## Bilinen sınırlamalar ve sonraki doğrulama

- Kanal görünümü RGB/R/G/B/A ayrıştırmasıdır; ayrı yan yana “önce/sonra” karşılaştırma modu yoktur. Aynı ekranda harita ve 3B materyal görünümü yan yana gösterilir.
- 3B preview ana Viewport’tan ayrı bir renderer açar; unmount sırasında kaynakları temizlenir. RTX 4070 üzerinde eşzamanlı renderer VRAM etkisi masaüstünde ölçülmedi.
- Rerun çıktısının doğru çözünürlük/padding ile üretildiği mevcut M08-03/04 worker testleriyle desteklenmektedir; yeni ekran üzerinden gerçek model job’ı çalıştırılmadı.
- Sonraki doğrulama: Electron’da 3D modeli ve üç haritayı açıp kanal/zoom/ışık kontrollerini kullanın; 512, 1024, 2048 ve değiştirilmiş padding ile iki bake görevi başlatın; birini iptal edin, birini tamamlatın ve eski texture’ın görev boyunca görünür kaldığını kontrol edin. İş çıktısını `.my3d` kaydet/aç akışında M06’nın mevcut GLB arşiv davranışıyla yeniden doğrulayın.

## Bitiş durumu

- Branch: `feature/m04-quality-control`
- HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıçtaki modified/untracked dosyalar korundu. Bu görev ek olarak mevcut dirty `electron/main.ts`, `src/App.tsx`, `src/Viewport.tsx`, `src/styles.css`, `src/types.ts` dosyalarına düzenleme yaptı; `electron/preload.ts` yeni modified oldu. Yeni dosyalar: `electron/texture-preview.ts`, `src/TextureEditor.tsx`, `tests/texture-preview.test.ts`, bu rapor.
