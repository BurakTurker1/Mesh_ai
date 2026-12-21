# M08-04 — PBR Texture Maps

## Sonuç

**PASS — deterministik fixture ve gerçek CPython 3.10 worker doğrulaması kapsamında.** UV0 tabanlı Metallic-Roughness ve tangent-space Normal PNG’leri üretiliyor, mevcut Base Color haritasıyla birlikte GLB’ye gömülüyor ve `GLTFLoader` ile yeniden yükleniyor. Kaynak GLB baytları ve test edilen position, NORMAL, UV ve transform verileri korunuyor. Büyük R4 mesh üzerinde bake çalıştırılmadı.

## Başlangıç Git durumu

- Branch: `feature/m04-quality-control`
- HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıç çalışma ağacında zaten değişmiş tracked dosyalar: `docs/project-format.md`, `electron/job-manager.ts`, `electron/job-result-validation.ts`, `electron/job-validation.ts`, `electron/main.ts`, `electron/security.ts`, `src/App.tsx`, `src/job-types.ts`, `src/project-core.ts`, `src/types.ts`, `tests/job-manager.test.ts`, `tests/project.test.ts`, `tests/quality-integration.test.ts`, `tests/security.test.ts`.
- Başlangıçta M00/M08 raporları, M08-02/M08-03 worker ve testleri, UV setup/requirements dosyaları ve `electron/temporary-files.ts` untracked durumdaydı. Hepsi korundu.

## Mimari ve değiştirilen dosyalar

- Yeni `scripts/pbr-map-worker.py`: M08-03 worker’ının GLB parser, materyal kimliği ve override doğrulama yardımcılarını kullanır. CPU üzerinde Metallic-Roughness ve tangent-space normal atlaslarını üretir; yeni PNG’leri ve texture referanslarını yeni GLB kopyasına ekler. Hata durumunda çıktı yollarını siler.
- Yeni `tests/pbr-map-worker.test.ts`: GLTFExporter ile küçük deterministik, farklı normal/UV ve üç ayrı materyal faktörü içeren fixture oluşturur; pixel, kanal, mesh, map bağlantısı ve round-trip davranışını inceler.
- `src/job-types.ts`, `electron/job-manager.ts`, `electron/job-validation.ts`, `electron/job-result-validation.ts`, `electron/main.ts`: `pbr-map-generation` job türünü, onaylı UV’li girdi koşulunu, worker progress/cancel, kontrollü generated output erişimi ve sonuç doğrulamasını mevcut protokole ekler.
- `src/App.tsx`: UV atlası hazır olduğunda PBR map job düğmesi. Tamamlanan işin GLB’sini görüntüleme/kayıt kaynağı yapar; yeni GLB kaynak değiştiği için roughness/metalness override’larını nötr değere alır. Önceki `archiveAsset` hash’i yeni GLB için geçersiz olacağından temizlenir; proje kaydı M06’nın aynı mevcut `texture.glbPath` alanı üzerinden yeni GLB’yi arşivler.
- `tests/job-manager.test.ts`: yeni job türü, UV gating ve sonuç metadata doğrulaması.
- Yeni `docs/M08_04_PBR_TEXTURE_MAPS.md`: bu rapor.

M08-03 Base Color worker’ı, M08-02 UV worker’ı, Python ortamı ve bağımlılık dosyaları değiştirilmedi. Yeni Python bağımlılığı eklenmedi; var olan pinli `runtime/uv` ortamındaki NumPy 2.2.6, Pillow 12.3.0 ve SciPy 1.15.3 kullanıldı.

## Metallic-Roughness üretimi

PNG RGBA8 olarak yazılır: **R=0**, **G=roughness**, **B=metalness**, **A=255**. G ve B değerleri UV üçgenlerinde materyal faktörlerinden enterpole edilir. M07 materyal override değerleri varsa onlar kullanılır. Böylece materyale göre ayrı renk değerleri atlasın doğru yüzlerine yazılır. Çözünürlük 512/1024/2048’dir; uygulama ayarı yoksa kaynak UV atlası çözünürlüğü kullanılır. Var olan UV padding değeri, 0–32 piksel doğrulamasıyla aktarılır ve boş texeller en yakın kaplı texelden dilate edilir.

glTF’deki `metallicFactor` ve `roughnessFactor` çıktı GLB kopyasında 1’e ayarlanır; kaynak faktörler dokuya taşındığı için bu normalizasyon çarpımı iki kez uygulamayı önler. Kaynak GLB’nin baytları ve materyalleri değiştirilmez. Var olan metallic-roughness texture veya ilgili materyal extension’ı bulunduğunda sessizce üzerine yazmak yerine görev açık hatayla durur.

Kanal semantiği, Khronos glTF 2.0 ile aynı: roughness G’de, metalness B’de ve ikisi de linear veri. [Khronos glTF 2.0 materyal standardı](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)

## Normal Map üretimi ve sınırları

Worker her triangle için UV türevlerinden tangent/bitangent yönünü hesaplar; UV üçgeni dejenere veya frame kararsızsa `NORMAL_TANGENT_UNDEFINED` ile durur. Kaynak `NORMAL` eksik, sıfır veya geçersizse normal map üretmez. Vertex normal’ları normalize edip triangle interpolasyonuyla rasterize eder, tangent-space bazına dönüştürür ve normal PNG’yi glTF `normalTexture` alanına bağlar. Kaynak geometriye tangent/NORMAL attribute yazılmaz.

Girdi mesh’inin aynı vertex normal alanı korunduğu için bake edilen tangent-space sonuç **neutral normal** değeridir (yaklaşık `[128,128,255]`). Bu, mevcut smooth/flat vertex normal’larını yeni geometri detayı eklemeden aynı mesh üzerinde temsil eder; heykel detayı veya yüksek çözünürlüklü başka bir mesh’ten normal transferi üretmez. Neutral tangent normal, istemcinin seçtiği geçerli tangent frame’den bağımsız olarak mevcut yüzey normalini ifade eder. Bu nedenle glTF’de yeni TANGENT attribute gerektirmez; GLTFLoader mevcut normal’ları kullanır ve normal texture’ı linear veri olarak yükler. Normal texture glTF semantiği tangent-space’tir. [Khronos glTF 2.0 — normal texture](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)

Mevcut normal texture varsa görev onu ezmez, hata verir. Normal haritası mevcut vertex normal’larını paketler; high-poly/low-poly normal bake’i veya yeni ayrıntı üretimi olarak değerlendirilmemelidir.

## GLB ve proje entegrasyonu

Her iki PNG yeni bufferView/image/texture girdileri olarak GLB içine gömülür. İlgili materyallerde `pbrMetallicRoughness.metallicRoughnessTexture` ve `normalTexture` atanır. Kaynak Base Color texture ve bağlantıları korunur. GLB tekrar `GLTFLoader` ile açıldığında Base Color `map`, aynı packed texture’dan `roughnessMap` ve `metalnessMap`, ayrıca `normalMap` mevcuttur. Üç PBR haritası `THREE.NoColorSpace` ile, Base Color ise sRGB ile yüklenir.

Yeni `.my3d` metadata şeması eklenmedi. Mevcut project sistemi yeni `texture.glbPath` dosyasını v2 model arşivine gömer; bağımsız PNG dosyaları GLB içinde bulunduğu için yeniden açılış GLB’ye bağlıdır. UI’da gerçek Electron kaydet/kapat/aç akışı bu görevde elle çalıştırılmadı.

## Testler ve ölçümler

- Fixture: tek multi-material mesh, ikinci mesh, üç ayrı roughness/metalness seti, birbirinden ayrık UV adaları, yönü değişen vertex normal’ları ve transform. Büyük R4 GLB bake testi yok.
- Kanal doğrulaması: örnek texel’lerde ilk materyal için G≈0.25/B≈0.8, ikinci için G≈0.75/B≈0.1; R=0 ve A=255. Atlas padding’i, boş alanda non-neutral texel sayısının kaplanan alanı aşmasıyla kontrol edildi.
- Normal doğrulaması: yönü değişen source NORMAL girdileri, çıktı GLB’de aynı değerlerde; normal texel tangent-space neutral `[128,128,255]` çevresinde ve linear color space’te. UV seam/padding ve round-trip test edildi.
- Bozuk girdiler: NORMAL’sız mesh, UV’siz mesh, mevcut MR texture ve mevcut normal texture reddedildi; worker kısmi GLB/PNG bırakmadı.
- İptal: WorkerManager AbortSignal ile çalışan Python process durdu; geçici GLB ve iki PNG temizlendi.
- Çözünürlük/performans (dört yüzlü fixture; Windows çalışma kümesi örneklemesi 100 ms): 512 — 69 ms / 61,636,608 bayt (~58.8 MiB); 1024 — 266 ms / 121,212,928 bayt (~115.6 MiB); 2048 — 1,065 ms / 288,096,256 bayt (~274.8 MiB). Worker’ın bu fixture’daki RSS/working-set tepe ölçümüdür; gerçek büyük mesh süresi veya bellek tahmini değildir.
- `npm run typecheck`: PASS.
- Hedefli `npx vitest run tests/pbr-map-worker.test.ts tests/texture-bake-worker.test.ts tests/job-manager.test.ts`: PASS, 59 test.
- Tam `npm test`: PASS, 24 test dosyası geçti, 188 test geçti; 1 dosya ve 4 test atlandı. Atlananlar önceki M08-03 taban çizgisinde de vardı: bir gerçek Hunyuan generation testi (çalıştırmak için `M06_REAL_HUNYUAN=1` gerekir), Windows symlink/junction izinlerine bağlı bir güvenlik testi ve M04 testindeki hard-link/symlink izinlerine bağlı iki senaryo.
- İlk tam paket çalıştırmasında dört geçersiz/unsupported GLB senaryosunu ayrı Python süreçleriyle başlatan yeni test, Vitest varsayılan 5 saniye sınırına takıldı. Bu test için 90 saniyelik açık timeout tanımlandı; tam paket tekrar çalıştırıldığında test geçti. Bu düzeltme yalnız test zaman aşımını kapsar, assertion/skip koşullarını değiştirmez.
- Karşılaştırma: M08-03 raporunda 183 test geçti / 4 atlandı; şimdi 188 geçti / 4 atlandı. Bu milestone’da 5 yeni test eklendi, yeni başarısızlık yok.
- Tam test paketi içindeki mevcut model erişim/arşiv testleri R4 GLB’yi yükledi; yeni PBR worker testleri yalnızca küçük deterministik fixture kullandı.
- `npm run build`: PASS, exit code 0. Vite’ın mevcut 500 kB bundle boyutu uyarısı var.
- `git diff --check`: PASS.
- Gerçek Electron UI ve `.my3d` masaüstü round-trip elle doğrulanmadı. GLTFLoader otomasyon testi gerçek masaüstü testi yerine geçmez.

## Bilinen sınırlamalar ve büyük model durumu

- 1,13 milyon vertex / 2,26 milyon face R4 model üzerinde bake yapılmadı. M08-02’de unwrap’ın tamamlanamadığı biliniyor; bu görev büyük mesh desteğini onaylamaz.
- Worker triangle başına UV bounding-box raster ara dizileri ve iki çift çözünürlük boyutlu atlas/mask kullanır; SciPy dilation ayrıca mesafe ve en yakın pixel indeks dizileri oluşturur. 2048’de dört yüzlü fixture’ın ~275 MiB çalışma kümesine çıkması bellek maliyetinin yalnızca atlas boyutundan gelmediğini gösterir. Büyük mesh için tile tabanlı rasterizasyon, tepe bellek sınırı ve perf fixture gerekir.
- Var olan metallic-roughness/normal map, extension’lı materyal, geçersiz UV, degenerate UV triangle ve unsupported glTF texture yapıları birleştirilmez; görev açık hata verir.
- Normal map yalnızca mevcut vertex normal alanını tangent-space neutral map olarak temsil eder. Yeni mikro yüzey detayı, başka mesh’ten transfer, normal map UI veya painting yoktur.

## M04 ve kullanıcı değişiklikleri

M04 QC kaynak koduna bu görevde değişiklik yapılmadı. `tests/quality-integration.test.ts` başlangıçta kullanıcı değişikliği olarak zaten dirty idi; korundu. Başlangıçta dirty/untracked olan diğer dosyalar geri alınmadı, silinmedi veya yeniden düzenlenmedi. Hunyuan3D runtime/checkpoint ve M08-02/03 worker dosyaları değiştirilmedi. Yeni Python bağımlılığı kurulmadı.

Bu görevde üzerine ek çalışma yapılan mevcut dirty dosyalar: `electron/job-manager.ts`, `electron/job-result-validation.ts`, `electron/job-validation.ts`, `electron/main.ts`, `src/App.tsx`, `src/job-types.ts`, `tests/job-manager.test.ts`. Başlangıçta dirty/untracked dosyaların tamamı görev sonunda yerinde kaldı. Yeni dosyalar: `scripts/pbr-map-worker.py`, `tests/pbr-map-worker.test.ts`, `docs/M08_04_PBR_TEXTURE_MAPS.md`.

## Son Git durumu

- Branch ve HEAD başlangıçla aynı: `feature/m04-quality-control`, `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`.
- Reset, clean, checkout, branch değiştirme, commit veya push yapılmadı.
