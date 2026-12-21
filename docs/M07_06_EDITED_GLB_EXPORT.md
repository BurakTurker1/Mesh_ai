# M07-06 — Düzenlenmiş Sahne GLB Dışa Aktarma

## Sonuç

**PARTIAL PASS** — otomatik GLB üretimi/round-trip, transform ve PBR doğrulaması, güvenli dosya akışı, testler ve build başarılı. Gerçek Electron penceresinde dosya seçme ve dışa aktarılan dosyayı uygulama içinde açma elle doğrulanmadı; masaüstü doğrulaması tamamlanana kadar genel sonuç PASS değildir.

## Git ve korunan durum

- Başlangıç branch: `feature/m04-quality-control`
- Başlangıç HEAD: `667cd532ff4be35095f4b65b98b7421c45fb911a`
- Başlangıç çalışma ağacında M07-06 öncesinden gelen modified/untracked dosyalar vardı. Bunların tamamı korundu; `tests/quality-integration.test.ts` dahil önceden kirli dosyalar bu aşamada düzenlenmedi.
- Bitiş branch ve HEAD değişmedi. Commit/push yapılmadı.
- Bu aşamada yeni dosyalar: `src/model-export.ts`, `electron/export-stream.ts`, `tests/model-export.test.ts`, `tests/export-stream.test.ts`, `docs/M07_06_EDITED_GLB_EXPORT.md`.

## Mimari ve export akışı

- `src/Viewport.tsx` içindeki mevcut `EditableModelRoot` dışa aktarma kaynağıdır. Grid, ışıklar, placeholder ve TransformControls helper'ı root'un dışında olduğundan dışarı alınmaz.
- Yeni `src/model-export.ts`, root'u Three.js `Object3D.clone(true)` ile kopyalar; materyalleri referans paylaşımını koruyacak şekilde bir kez klonlar ve Three.js `GLTFExporter.parseAsync(..., { binary: true })` ile GLB üretir. Kaynak sahne, canlı materyaller ve GLB dosyası değiştirilmez. Root, exporter'ın GLTF Scene hiyerarşisinde çocuk node olarak tutulur; böylece position/rotation/scale korunur.
- Viewport'ta “Düzenlenmiş GLB dışa aktar” düğmesi yalnızca düzenlenebilir model yüklenince etkinleşir. Materyal override'ları zaten aktif Three.js materyalinde bulunduğundan Base Color, roughness, metalness, opacity/transparency export'a dahil olur.
- `electron/preload.ts` yeni dar `exportEditedModel(project, bytes)` metodunu sunar. Büyük GLB, 256 KiB parçalar halinde aktarılır; tek bir büyük IPC mesajı gönderilmez.
- Main process kanalları `project:export-edited:begin/chunk/finish/abort` güvenilir renderer sender doğrulamasından geçer. Başlangıçta mevcut proje şeması ve aktif `projectId` denetlenir; native save dialog yalnız `.glb` hedefi sunar. Opaque UUID aktarım oturumu renderer kimliğine bağlanır; parça offset/sırası ve boyutu doğrulanır. En çok iki açık aktarım, 512 MiB toplam GLB ve oturum başına beş dakika sınırı vardır.
- `electron/export-stream.ts`, hedef klasörde özel izinli geçici dosyaya yazar. GLB header, JSON chunk/glTF 2.0 belgesi ve chunk sınırları doğrulanır; ardından hedef yolu tekrar güvenli biçimde kontrol edilip rename ile yayımlanır. İptal/başarısızlık geçici dosyayı siler; doğrulama başarısız olduğunda var olan hedef dosya korunur.
- Eski `project:export` akışı ve kütüphane dışa aktarması yerinde kaldı. Yeni “düzenlenmiş model” akışı viewport'tan kullanılabilir.

## Değiştirilen dosyalar

- `src/Viewport.tsx` — GLB export düğmesi, yükleme/başarı/hata durumu ve export callback'i.
- `src/App.tsx` — düzenlenmiş GLB export callback'inin proje IPC API'sine bağlanması.
- `src/types.ts` — preload `meshApi.exportEditedModel` tipi.
- `electron/preload.ts` — parça parça aktarım ve iptal akışı.
- `electron/main.ts` — native save dialog ve sender'a bağlı IPC aktarım oturumu.
- `src/model-export.ts` — yeni Three.js GLTFExporter adapter'ı.
- `electron/export-stream.ts` — yeni geçici dosya, sınırlandırılmış stream, GLB doğrulama ve atomik commit yardımcıları.
- `tests/model-export.test.ts` — Three.js exporter/GLTFLoader round-trip testi.
- `tests/export-stream.test.ts` — sıralı/boundary chunk, invalid GLB, iptal ve mevcut hedefi koruma testleri.
- `docs/M07_06_EDITED_GLB_EXPORT.md` — bu rapor.

`package.json` bağımlılıkları değişmedi. M04 QC, M06 güvenli model erişimi ve `.my3d` v2 arşiv sistemi bu aşamada değiştirilmedi. M07-04/05 geçmiş ve materyal uygulama kodları değiştirilmedi.

## Test ve doğrulama sonuçları

- GLB exporter round-trip: geçti. GLTFLoader ile parse edilen GLB'de position/rotation/scale, üç mesh, iki materyal, Base Color, roughness, metalness, opacity ve transparency kontrol edildi. Kaynak root transformu/materyal opacity'si ve paylaşılan material referansı aynı kaldı.
- Dosya stream testleri: 3/3 geçti. Parça sırası, temp-file commit, bozuk GLB durumunda eski hedefi koruma, temp temizliği ve `.glb` uzantısı sınandı.
- Hedefli testler: `tests/model-export.test.ts`, `tests/export-stream.test.ts` — 4/4 geçti.
- `npm run typecheck`: geçti.
- `npm test`: 20 test dosyası geçti, 1 dosya atlandı; 173 test geçti, 4 atlandı, başarısız test yok.
- Atlanan testler: M04 hard-link oluşturma denemesi Windows `EPERM` ortam kısıtı nedeniyle koşullu atlandı; ayrıca symlink izin/ortam koşullu ve gerçek Hunyuan GPU opt-in testleri varsayılan test komutunda çalışmadı. Testler değiştirilmedi veya koşulsuz skip yapılmadı.
- `npm run build`: geçti. Vite ana JS chunk'ı 500 kB uyarı eşiğini aştı; build başarılı.
- `git diff --check`: geçti. `src/Viewport.tsx` ve `src/styles.css` için LF/CRLF bilgilendirme uyarısı görüldü.

## Bilinen sınırlamalar ve masaüstü doğrulaması

- GLTFExporter'ın gerçek Chromium/Electron çalıştırması bu görevde açılmadı. Otomatik round-trip testi exporter çıktısını ve GLTFLoader parse'ını Node ortamında doğrular; gerçek native save dialog IPC zincirini tek başına doğrulamaz.
- Export stream 512 MiB üstünü reddeder. Bu sınır mevcut proje arşivi dosya sınırlarıyla uyumlu üst sınır olarak seçilmiştir.
- Texture içeren modellerin GLTFExporter ile Chromium'daki image/texture serileştirmesi otomatik testte kapsanmadı; masaüstünde ayrıca kontrol edilmelidir.
- M07-04 gerçek masaüstü Undo/Redo doğrulaması ve M07-05 gerçek masaüstü materyal doğrulaması açık kalmıştır; M07-06 bunları tamamlamış saymaz.
- Elle doğrulanması gerekenler: Electron'da düzenlenmiş model açma; her transform ve PBR alanını değiştirip GLB export; kaydetme dialogu iptali/var olan hedefi onaylama; GLB'yi tekrar içe aktarıp mesh/transform/materyalleri kontrol etme; texture içeren model, dosya izni hatası ve 512 MiB sınır davranışı; kaynak proje GLB'sinin unchanged kaldığını doğrulama.

## Kabul değerlendirmesi

Otomatik doğrulamada düzenlenmiş GLB gerçek Three.js GLTFExporter ile oluşturulup GLTFLoader ile yeniden açıldı. Güvenli parça aktarım ve atomik dosya davranışları birim testlerinde doğrulandı. Electron masaüstü akışı henüz denenmediği ve M07-04/M07-05 masaüstü doğrulamaları açık olduğu için sonuç **PARTIAL PASS**.
