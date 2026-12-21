# M08-06 — Project Persistence & GLB Export

## Sonuç

**PARTIAL PASS.** `.my3d` V2, mevcut gömülü GLB varlık mekanizmasıyla texture içeren Base Color ve PBR GLB’lerini taşınabilir biçimde saklıyor. M07 GLTFExporter çıktısı şimdi self-contained GLB referans kontrollerinden geçiyor. Gerçek PNG bytes, Base Color/MR/Normal referansları, GLTFLoader round-trip, model taşınması ve atomik hata davranışı deterministik testlerle doğrulandı. Electron masaüstünde gerçek kaydet/kapat/aç akışı bu görevde çalıştırılmadığı için talimattaki koşul uyarınca sonuç PARTIAL PASS.

## Başlangıç Git durumu

- Branch: `feature/m04-quality-control`
- HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıçta modified tracked dosyalar: `docs/project-format.md`, `electron/job-manager.ts`, `electron/job-result-validation.ts`, `electron/job-validation.ts`, `electron/main.ts`, `electron/security.ts`, `src/App.tsx`, `src/Viewport.tsx`, `src/job-types.ts`, `src/project-core.ts`, `src/styles.css`, `src/types.ts`, `tests/job-manager.test.ts`, `tests/project.test.ts`, `tests/quality-integration.test.ts`, `tests/security.test.ts`.
- Başlangıçta untracked M00/M08 raporları, M08 worker/setup/test dosyaları, `electron/temporary-files.ts`, `electron/texture-preview.ts` ve `src/TextureEditor.tsx` mevcuttu. Bu dosyalar korundu.

## Persistence mimarisi

M06 `.my3d` V2 zaten model GLB’lerini SHA-256 doğrulamalı `models/<sha256>.glb` girdisi olarak ZIP arşivine gömüyor. M08-03/04 Base Color, Metallic-Roughness ve Normal PNG’lerini çıktı GLB’sinin bufferView’lerine gömüyor ve materyal slotlarına bağlıyor. Böylece proje kaydı bağımsız PNG’ler yerine tek, self-contained textured GLB’yi mevcut `generation.texture.archiveAsset` referansıyla saklıyor. Üç map PNG’si yeni asset türü/metadata alanı olmadan korunuyor; GLB içindeki material/texture/image/sampler referansları map bağlantılarını taşımaya devam ediyor.

Arşive yeni şema veya migration eklenmedi. Mevcut `uvResolution` ve Base Color `bake` metadata’sı kayıtlı kalıyor; PBR haritalarının gerçek boyutları ve slot’ları GLB içinde bulunuyor. V1 ve texture içermeyen V2 projeler aynı açılış yolunu kullanmaya devam ediyor. Eski dosya yalnızca açılırken normalize edilir; fiziksel arşiv ancak kullanıcı kaydettiğinde yazılır. Archive/entry/expanded limits, hash doğrulaması ve atomik temp-file → rename akışı korunuyor.

M08-05 Texture Editor’ın proje taşındıktan sonra görev klasörüne bağlı kalmaması için eklenen `project:read-texture` IPC’si yalnız açık `.my3d` arşivindeki doğrulanmış model hash’i ve izin verilen texture rolünü alır. Main process arşiv modelini M06 okuyucusuyla doğrular, GLB içindeki ilgili material slot → texture → PNG bufferView bağlantısını bulur ve arşiv dışına yazmadan PNG bytes döndürür. Renderer, tamamlanmış iş çıktısını okuyamazsa arşivdeki GLB texture’ına geri döner. 3B preview de arşivlenmiş model hash’ini `project:read-asset` üzerinden açar.

Gömülü GLB’de bozuk, eksik, dış URI’ye bağlı, beklenmeyen MIME’lı veya bounds dışı PNG referansları texture okuma sırasında kontrollü hataya dönüşür; proje arşivi ve GLB okunmadan değiştirilmez. Eski projede texture yoksa map paneli unavailable durumunu gösterir.

## GLB export

M07 `exportEditedModelGlb` mevcut Three.js `GLTFExporter` hattını korur: çalışma modelinin kopyasını çıkarır, shared materyalleri bir kez klonlar ve live sahneyi değiştirmeden GLB oluşturur. `src/model-export.ts` artık GLB’nin self-contained yapısını ayrıca doğrular: tek GLB buffer’ı ve BIN chunk’ı, bufferView sınırları, gömülü image bufferView/mimeType’ları, texture image/sampler indeksleri ve materyallerin Base Color, Metallic-Roughness, Normal, AO/Emissive texture referansları.

GLTFExporter’ın mevcut Three.js desteği `map`, `metalnessMap`/`roughnessMap`, `normalMap`, sampler wrap/filter ayarları, UV, NORMAL, TANGENT ve transform verisini GLB’ye yazar. Testte üç harita GLTFLoader ile tekrar yüklendi; Base Color sRGB, MR ve Normal linear/no-color semantiğinde bulundu. GLB içindeki PNG bytes export öncesi/sonrası karşılaştırıldı. Export sonrasında da geometry attribute’ları ve yeni transform değerleri korundu. Main process’in temp GLB stream, limit, container kontrolü ve atomik hedefe geçişi değiştirilmedi.

## Değiştirilen ve yeni dosyalar

- `electron/main.ts`: güvenli `project:read-texture` handler’ı eklendi.
- `electron/preload.ts`, `src/types.ts`: dar kapsamlı texture okuma API’si eklendi.
- `electron/project-management.ts`: doğrulanmış arşiv GLB’sinden map okuyan `readProjectTextureFile` eklendi.
- Yeni `electron/glb-textures.ts`: GLB chunk/material/image/bufferView bağlantısı doğrulama ve PNG extraction; GLB’deki hizalama için son en fazla üç zero byte ayrıştırılır.
- `src/TextureEditor.tsx`: iş çıktısı yoksa veya artık bulunmuyorsa arşivlenmiş GLB texture/model fallback’i.
- `src/model-export.ts`: GLTFExporter çıktısı için self-contained GLB ve texture referans kontrolleri.
- Yeni `tests/project-texture-roundtrip.test.ts`: küçük deterministik mesh ve M08 Python worker’larıyla Base Color-only, Base Color+MR ve üç-map export/persistence testleri; archive move, byte equality, GLTFLoader round-trip, eksik/bozuk referans ve atomik save hata testi.
- Yeni `docs/M08_06_PROJECT_PERSISTENCE_GLB_EXPORT.md`: bu rapor.

`electron/main.ts`, `electron/preload.ts`, `src/types.ts` ve `src/TextureEditor.tsx` başlangıçta zaten kullanıcı/M08-05 değişikliği taşıyordu; bu milestone’da yalnız belirtilen eklemeler yapıldı. `.my3d` schema, `project-archive.ts`, job workers, Hunyuan3D ve M04 kaynaklarına dokunulmadı. Yeni bağımlılık eklenmedi.

## Test sonuçları

- `npm run typecheck`: **PASS**.
- Python worker hedefli kontrol: `npx vitest run tests/project-texture-roundtrip.test.ts tests/pbr-map-worker.test.ts tests/texture-bake-worker.test.ts` — **PASS**, 3 dosya / 9 test. Worker testleri gerçek pinli `runtime/uv` CPython ortamında küçük fixture GLB’leri kullandı; R4 büyük GLB normal bake testi olarak çalıştırılmadı.
- Persistence/export hedefli test: `tests/project-texture-roundtrip.test.ts` — **PASS**, 3 test. PNG bytes Base/MR/Normal rollerinde arşiv GLB’siyle birebir eşleşti; export GLB GLTFLoader ile tekrar açıldı. Base only ve Base+MR projelerinde mevcut olmayan map slot’ları kontrollü hata verdi. Bozuk view ref ve arşivden silinmiş GLB kontrollü hata verdi. Rename hatasında eski `.my3d` byte’ları aynı kaldı, geçici arşiv silindi.
- `tests/project-management.test.ts`: **PASS**, 13 test; mevcut legacy V1 açılışı, no-texture V2 ve moved archive/R4 asset senaryoları geçti. R4 GLB testi mevcut proje yönetimi paketinde zaten bulunuyor; bu görevde büyük model bake yapılmadı.
- `tests/model-export.test.ts`, `tests/export-stream.test.ts`: **PASS**, sırasıyla 1 ve 4 test. Mevcut export atomik hatasında hedef GLB’nin korunması ve temp temizliği doğrulandı.
- Tam test: **PASS**, `npx vitest run --testTimeout=15000` ile 26 dosya geçti, 1 dosya atlandı; **196 geçti, 4 atlandı**. M08-05 taban çizgisi 193 geçti / 4 atlandı; bu milestone üç yeni test ekledi, kalıcı test hatası yok. Yeniden çalıştırılan varsayılan `npm test` turunda mevcut `tests/uv-mapping-worker.test.ts` self-test’i 5 saniyelik Vitest sınırını bir kez aştı; test tek başına geçti ve 15 saniye timeout ile tam paket geçti. Hiçbir assertion/skip koşulu değiştirilmedi. Atlananlar: gerçek Hunyuan inference opt-in testi ve Windows symlink/hard-link izinlerine bağlı üç güvenlik senaryosu; M04 hard-link kapsamı değiştirilmedi.
- `npm run build`: **PASS**. Vite mevcut büyük chunk uyarısını verdi: ana JS bundle 919.01 kB minified / 248.41 kB gzip.
- `git diff --check`: **PASS**. Git, CRLF dönüşüm uyarısı gösterdi; whitespace hatası yok.
- Gerçek Electron masaüstünde proje kaydet/kapat/aç ve texture editor ekranı doğrulanmadı.

## Sınırlamalar

- `.my3d` ZIP toplamı 128 MiB, tek model varlığı 100 MiB sınırında kalır. Kaynak GLB ve farklı textured GLB birlikte sınırı aşarsa kaydetme açık hatayla durur ve mevcut arşivi korur; limitler kaldırılmadı.
- Texture Editor tek map role için ilk materyal texture slot’unu önizler. M08-03/04 worker’larının ortak atlas çıktısı tek PNG olduğundan mevcut pipeline ile tutarlıdır; farklı materyal başına bağımsız texture set seçimi bu görev kapsamında yoktur.
- PNG integrity kontrolü GLB referansı, PNG imzası, çözünürlük, chunk sınırları/IEND ve archive SHA/CRC doğrulaması yapar; texture resampling veya AI düzenleme yapmaz.
- Büyük R4 mesh üzerinde ek performans veya bellek iddiası ölçülmedi.

## M04 QC ve Git durumu

M04 QC kaynak dosyalarında bu görev kaynaklı değişiklik yoktur. `tests/quality-integration.test.ts` başlangıçta dirty idi ve korunmuştur; bir hard-link testi Windows `EPERM` nedeniyle atlandı, test dosyası değiştirilmedi. Diğer başlangıç dirty/untracked kullanıcı dosyaları da silinmedi veya geri alınmadı.

- Bitiş branch: `feature/m04-quality-control`
- Bitiş HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92` (başlangıçla aynı)
- Commit/push yapılmadı; branch değiştirme/reset/clean/checkout yapılmadı.
