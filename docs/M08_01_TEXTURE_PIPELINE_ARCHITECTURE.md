# M08-01 — UV Mapping ve PBR Texture Pipeline Mimari Denetimi

## Sonuç

**PASS (inceleme ve tasarım kapsamı).** Kaynak kod, proje belgeleri ve mevcut Python ortamı incelendi; gerçek UV unwrap veya PBR map üretimi olmadığı doğrulandı. Yalnızca bu rapor oluşturuldu; kod, bağımlılık, Python ortamı ve checkpoint değiştirilmedi.

## Git ve çalışma ağacı

- Başlangıç branch: `feature/m04-quality-control`
- Başlangıç HEAD: `12c1d5b498d786f6ab10c7f3a1024b76e0906f92`
- Başlangıçta mevcut değişiklikler: `tests/quality-integration.test.ts` modified; M00 raporları (`docs/M00_ENVIRONMENT_RECOVERY.md`, `docs/M00_HUNYUAN_FIRST_GENERATION.md`, `docs/M00_HUNYUAN_RUNTIME.md`, `docs/M00_RECOVERY_AUDIT.md`) untracked.
- Bu M08-01 görevi boyunca başlangıçtaki bu değişikliklere dokunulmadı.
- Bitiş branch/HEAD aynı kaldı. Yalnızca bu yeni rapor eklenmiştir.

## Kapsam ve kaynaklar

İncelenen başlıca kaynaklar: `scripts/apply-palette-texture.py`, `electron/main.ts` içindeki `generateTexture`, `electron/job-executor.ts`, `electron/worker-manager.ts`, `electron/project-archive.ts`, `electron/project-management.ts`, `electron/security.ts`, `src/types.ts`, `src/Viewport.tsx`, `src/model-materials.ts`, `src/model-export.ts`, `docs/project-format.md`, `docs/geometry-texture-pipeline.md`, M00 runtime/ilk üretim/denetim raporları, `docs/mvp9-release-checklist.md`, M07-05 ve M07-06 raporları, `CHANGELOG.md` ve `package.json`.

Kodda texture adı taşıyan görev ve UI akışı bulunması, gerçek texture generation bulunduğu anlamına gelmiyor. Aşağıdaki durum tablosu mevcut davranışı planlardan ayırır.

## Mevcut durum

| Özellik | Durum | Kaynak kodla doğrulanan durum |
|---|---|---|
| Hunyuan3D geometri üretimi | READY | `scripts/hunyuan-shape.py` shape-only gerçek worker olarak kullanılıyor; M00 ilk üretim raporu gerçek GLB üretimini kaydediyor. Kaynak fotoğraf mesh UV’sine projekte edilmiyor. |
| Palette renk worker’ı | PARTIAL | `scripts/apply-palette-texture.py` resmi 96×96’ya küçültüp 8 renge indiriyor, vertex XYZ konumundan palet rengi seçip `trimesh` vertex colors yazıyor. Bu, UV veya yüzey görüntüsü örnekleme değildir. |
| Texture preview / `palette.png` | PARTIAL | Main process’in `texturePath` alanıyla döndürdüğü görsel palet swatch’ıdır. Worker’daki “Doku atlası kaydediliyor” mesajı atlas üretildiğini kanıtlamaz; swatch ayrı PNG’dir. |
| UV analizi / unwrap / ada paketleme | MISSING | Uygulama kaynaklarında xatlas çağrısı, UV işleme ekranı, ada/padding kontrolü veya unwrap worker’ı yoktur. |
| Base Color map | MISSING | Texture işçisi bir image map’i oluşturup GLB materyaline bağlamaz. |
| Normal, Roughness, Metallic, AO map | MISSING | Worker çıktısı bu haritaları üretmiyor. M04 QC, GLB alt kümesinde UV varlığını ve temel texture referanslarını denetleyebilir; map üretmez ve texture raster içeriğini tam çözmez. |
| M07 materyal düzenleme | PARTIAL | `src/model-materials.ts` Standard materyalde renk, roughness, metalness, opacity ve ad değiştirir. Mevcut texture map’lerini düzenleme/generation, UV set yönetimi veya map preview API’si yoktur. |
| GLB içe aktarma / görüntüleme | READY | `src/Viewport.tsx` `GLTFLoader` ile modeli yükler ve Three.js sahnesinde gösterir. |
| Düzenlenmiş sahne GLB export | PARTIAL | `src/model-export.ts` GLTFExporter ile çalışma sahnesinin klonunu dışa aktarır; M07-06 raporu scalar PBR alanlarını doğrular. Yeni map oluşturma/atama ve raster texture round-trip henüz doğrulanmış değildir. |
| `.my3d` texture varlıkları | PARTIAL | V2 arşivinde `textures/` ayrılmıştır ama `project-management.ts` mevcut GLB asset’lerini `models/<sha256>.glb` olarak paketler; texture sonucu en fazla tek GLB referansı (`texture.archiveAsset`) taşır. Bağımsız, doğrulanan çoklu map manifesti/varlık kümesi yoktur. |
| Hunyuan3D Paint | BLOCKED | Resmi texture eklentileri kurulmamış; mevcut shape ortamı yalnız shape alt kümesidir. 12 GB GPU, resmi Paint gereksinimlerinin altındadır. |
| xatlas Python binding | MISSING | M00 belgeleri xatlas’ın daha önce kurulum/politika engeline takıldığını söylüyor. Bu denetimde proje venv’inde salt okunur keşif `xatlas: None` döndürdü. |

### M05, xatlas ve CPython 3.10 bulguları

`CHANGELOG.md`, M00 raporları ve MVP9 kontrol listesi aynı sınıra işaret ediyor: opsiyonel texture-atlas uzantısı Windows uygulama kontrolü nedeniyle kullanılamamış ve palette worker vertex color üretmiş. M00 kayıtlarında CPython 3.10 x64 mevcut olmakla birlikte o tarihte xatlas bulunmadığı/kurulmadığı yazılıdır; güncel `runtime/hunyuan3d` yorumlayıcısında da Python 3.10.11 x64 ve `xatlas` modülü yoktur. Bu denetim paket kurmamıştır. PyPI şu an CPython 3.10 Windows x64 wheel’i listeliyor; dolayısıyla eski engelin “platformda wheel yok” olduğu sonucu çıkarılamaz. İndirme/kurulum politikası, binary provenance ve gerçek unwrap testi ayrıca çözülmelidir. [xatlas PyPI dosyaları](https://pypi.org/project/xatlas/)

Upstream Hunyuan setup’ı texture için ayrı `custom_rasterizer` ve `differentiable_renderer` derlemeleri tarif ediyor. Bu bileşenler shape-only ortama dahil edilmemiştir; kurulum ve sürüm eşleşmesi ayrıca paketlenip izole edilmelidir. [Hunyuan3D-2 texture kurulumu](https://github.com/Tencent-Hunyuan/Hunyuan3D-2)

## Teknoloji ve format değerlendirmesi

### UV unwrapping

**Birincil aday: xatlas.** C++ atlas üretim çekirdeği ve Python binding; mevcut Python worker/`trimesh` hattına uyumlu bir sınır sağlar. Paketleme, işin Electron renderer’ında değil kontrollü Python worker’da yapılmasını kolaylaştırır. Unwrap pipeline chart oluşturma, parametrizasyon ve packing adımlarını içerir; seam noktalarında aynı geometrik vertex için UV bakımından ayrılmış vertex/index üretilebilir. Böyle bir yeniden eşleme yapılırsa normals, vertex colors, tangents, skin/morph verileri ve yüz/indeks ilişkileri de `vmapping`/eşleme üzerinden doğru kopyalanmalıdır. xatlas binding’inin CPython 3.10 x64 için yayınlanmış wheel’i bulunması olumlu; fakat kabul kriteri gerçek Windows ortamında güvenilir yükleme, deterministik çıktı, iptal ve mesh attribute bütünlüğü olmalıdır.

UV kalite ölçümleri en az: UV set varlığı, 0–1 aralığı, sıfır alanlı/degenerate adalar, ada padding, çakışma, kaplanan atlas alanı ve seam kaynaklı vertex artışı. Otomatik paketleme tek başına iyi texel density veya az distorsiyon garantilemez. Başlangıçta atlas başına tek UV0 seti, sabit padding ve yeniden unwrap edilebilir kaynak mesh tercih edilmeli. İkinci AO/lightmap UV seti ancak AO yaklaşımı gerçekten gerektiriyorsa eklenmeli.

Alternatifler: Blender’ın Python API/bake sistemi olgun bir CPU/GPU baking yolu sunabilir, ancak uygulamaya ikinci bir büyük runtime ve süreç/format köprüsü ekler; ilk MVP için zorunlu kılınmamalı. Tamamen JS tabanlı unwrap kitaplığı daha kolay renderer dağıtımı sunsa da bu repoda mevcut değil; kalite/performans ve glTF seam uyumluluğu kanıtlanmadan xatlas yerine seçilmemeli.

### PBR haritaları ve glTF uyumu

Önerilen PBR seti:

- `baseColor`: sRGB renk uzayı; alpha varsa glTF alpha mode/opacity davranışı açıkça yönetilmeli.
- `normal`: tangent-space normal, doğrusal (non-color) veri; tangent üretimi/normal yönü GLB round-trip ile kontrol edilmeli.
- `metallicRoughness`: iki ayrı UI kontrolü sunulabilir, fakat glTF’de tek texture ile paketlenmesi verimli ve standarttır; roughness G kanalında, metalness B kanalında, linear renk uzayı.
- `occlusion`: ayrı texture; glTF’de R kanalında, linear veri. Three.js `aoMap` için ek UV seti beklentisi vardır; bu tasarımda UV1 veya AO map kullanımı açıkça kararlaştırılmalı ve exporter/load testine bağlanmalıdır.

Khronos glTF 2.0 materyal standardı base color’ın sRGB olmasını ve metalness/roughness’ın tek haritada B/G kanallarında bulunmasını tanımlar. Three.js `MeshStandardMaterial` aynı ayrımı `map`, `normalMap`, `roughnessMap`, `metalnessMap`, `aoMap` API’leri ile sunar; roughness/metalness map’leri non-color veri, `aoMap` ise R kanalını kullanır ve ikinci UV seti ister. [Khronos glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html), [Three.js MeshStandardMaterial](https://threejs.org/docs/pages/MeshStandardMaterial.html)

### Texture üretim seçenekleri

1. **Referans görselli, yerel Hunyuan Paint:** Hunyuan3D-2’nin shape/paint aşamalarını ayırması mevcut pipeline’a doğal bağlanır; mesh ve görseli paint aşamasına verir. Ancak Tencent’in resmi README’sinde shape için 6 GB, shape+texture için 16 GB belirtiliyor. RTX 4070 12 GB aynı birleşik hattın altında kalır. Hunyuan3D-2.1 Paint dokümanı 512 çözünürlük/6 view için yaklaşık 21 GB; 2.1 genel sayfası shape için 10 GB, texture için 21 GB ve birleşik kullanım için 29 GB bildiriyor. Bu nedenle mevcut 12 GB kartta resmi Paint hattı için güvenilir PASS sözü verilemez. Daha büyük VRAM’li GPU veya harici GPU çalışma ortamı gerekir; model quantization/offload ancak ayrıca doğrulanmış deney olarak ele alınmalı, ürün varsayılanı olmamalıdır. [Hunyuan3D-2 gereksinimleri ve API](https://github.com/Tencent-Hunyuan/Hunyuan3D-2), [Hunyuan3D-2.1 gereksinimleri](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1), [Hunyuan3D-2.1 Paint README](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/hy3dpaint/README.md)
2. **Yerel geleneksel bake:** UV atlası üretildikten sonra base-color görünüm aktarımı (projection/bake), geometry-derived normal ve AO üretimi; roughness/metalness için güvenli varsayılanlar veya kullanıcı maskeleri. 12 GB GPU üzerinde AI inference gerektirmeden CPU/GPU ile uygulanabilir. Yansıyan/fotoğraf örneklemesi, gölgeleri albedo’ya gömmemek, arka yüz/occlusion ve seam dilation kalite darboğazlarıdır. Bu, önce gerçek texture varlığı/export/storage zincirini düşük VRAM riskiyle doğrulamak için önerilen ilk ürün dilimidir.
3. **Metin veya görselden genel amaçlı PBR generation:** yerel diffusion/PBR model alternatifi ayrı benchmark gerektirir; model lisansı, VRAM, seam-aware UV conditioning, material map tutarlılığı ve Windows wheel desteği doğrulanmadan Hunyuan Paint’in yerine geçtiği varsayılmamalı.
4. **Harici servis:** kalite ve cihaz belleği sorununu azaltır ama internet, ücret, gizlilik, kimlik bilgisi ve servis bağımlılığı getirir. İlk sürümde opsiyonel adapter olmalı; kullanıcı girdisi açıkça izin verilmeden dışarı gönderilmemeli, yerel üretim için başarı bağımlılığı olmamalıdır.

## Önerilen mimari

M06 JobManager/WorkerManager protokolünü tekrar kullan; `texture-generation` türünün adını koruyup işin gerçek aşamalarını ve sonuç şemasını açık biçimde sürümlendir. Renderer yalnızca iş başlatma, durum/progress/iptal, preview ve onaylanan texture asset kimliklerini görsün. Python/harici süreç main tarafından sabit executable, kontrollü argümanlar ve çalışma klasörü ile başlatılsın. Job çıktıları job-ID’ye bağlı geçici klasöre yazılsın; tamamlanınca içerik, boyut, hash, harita boyutu/formatı, mesh/UV ve GLB parse doğrulaması yapılıp atomik olarak yayınlansın. Fail/iptal durumunda yarım set görünür proje varlığına dönüşmesin.

| Aşama | İşlem ve bağımlılıklar | Darboğaz / kabul edilecek doğrulama |
|---|---|---|
| 1. Model yükleme | Mevcut `GLTFLoader` ve güvenli M06 model erişimi; kaynak GLB salt okunur snapshot olarak kalır. | Büyük GLB parse ve duplicate buffer maliyeti; kaynak hash’inin değişmediği kontrol edilir. |
| 2. UV analizi | Worker/geometry utility ile position/index/UV/material envanteri; UV0 varlığı, bounds, degenerate ve çakışma metrikleri. | GLB alt kümesi/mesh attribute varyantları; rapor üret, model üzerinde değişiklik yapma. |
| 3. UV unwrap | xatlas Python binding’ini izole CPython 3.10 worker’da dene; seam vertex map ve tüm vertex attribute kopyaları korunur; çıktı yeni mesh snapshot’ıdır. | Windows binary/policy uyumu, büyük mesh CPU süresi, vertex artışı, ada padding. Cancel ve deterministik fixture testleri. |
| 4. Texture generation/bake | İlk aşama geometry bake (normal/AO ve basit source projection); sonraki adapter Hunyuan Paint veya opt-in harici sağlayıcı. | Yerel AI VRAM ana engeli; view/projection kaynaklı seam ve örtülme hataları. Her map için gerçek görsel, metadata ve log. |
| 5. PBR map oluşturma | BaseColor, tangent normal, packed MR ve AO; doğrulanmış sRGB/linear dönüşümü, 8-bit PNG başlangıç. | Kanal/renk uzayı karışıklığı, seam bleeding, yüksek çözünürlük bellek artışı. Test fixture piksel/kanal doğrulaması. |
| 6. Three.js materyal entegrasyonu | M07 materyal seçimine map slotları ekle; `Texture.colorSpace`, UV set, disposal ve değişen kaynak URL/hash yönetimi. | GPU texture upload ve webGL context belleği; aynı map’i paylaşan material’larda cache/reference count gerekir. |
| 7. Preview | Mevcut Viewport’ta material preview ve 2D map thumbnails; gerçek çözünürlükte sahne gösterimi. | UI’da büyük data URL/renderer kopyalarından kaçın; küçük thumbnail ve kontrollü object URL yaşam süresi. |
| 8. Undo/Redo | M07 action history’ye `replace texture set` / material map değişimi komutu; byte array’i history’de kopyalamak yerine hash’li asset referansı ve retain/release ömrü. | Undo sırasında silinmiş asset veya GPU texture; history limitinde kaynak yaşam döngüsü test edilmeli. |
| 9. `.my3d` kaydı | V2 uyumluluğu için opsiyonel yeni texture manifest/asset referans alanı; her map hash/size/mime/slot/UV channel ile tanımlanır, güvenli ZIP sınırları uygulanır. Büyük set toplam payload limitini aşarsa açık hata/harici referans veya sonraki format sürümü; limitleri kaldırma yok. | Mevcut 100 MiB entry, 128 MiB arşiv/expanded payload, 256 entry ve ZIP ratio sınırları texture seti için çabuk dar gelebilir. Birden çok ayrı map yerine optimize edilmiş GLB image embedding veya kontrollü paketleme araştırılmalı. |
| 10. GLB export | Mevcut `GLTFExporter` edited scene snapshot’ını dışa aktarır; map image’ları GLB’ye gömülür, doğru material slot’ları/UV attributes yazılır; tekrar `GLTFLoader` ve QC ile round-trip. | M07-06 otomatik testinde texture serialization tarayıcı/Electron ortamında test edilmemiş. Canvas/Blob/ImageBitmap export ortamında doğrulanmalı; mevcut sahne değişmemeli. |

### `.my3d` ve varlık modeli kararı

Mevcut V2’ye eklemeli, opsiyonel metadata alanı geriye dönük uyumu sağlayabilir; eski reader’ın bilinmeyen alanları nasıl ele aldığı doğrulanmadan şema değişikliği kararlaştırılmamalı. Önerilen yeni varlık kaydı `textureSet` (asset id, content hash, dimensions, MIME, map role, color space, UV set, size) olmalı. Proje yönetimi mevcut `archiveAsset` ile aynı ana-process güven sınırında byte’ları okuyup hash doğrulasın. Map’ler GLB içine export edildiğinde, proje için ayrıca PNG’leri saklama gereği ürün kararıyla netleştirilmeli; ilk sürümde kaynak mesh GLB + texture set’i v2 arşivinde ya da yeni textured GLB snapshot’ı olarak tek yoldan tutulmalı, aynı içeriğin ikili kopyası azaltılmalı. Mevcut 128 MiB arşiv sınırı büyük texture’larda bloklayıcı olabilir; bunun çözümü sınırsız ZIP değil, ölçümlü bir üst sınır ve gerekiyorsa açıkça sürümlenmiş format kararıdır.

### Performans ve kaynak yönetimi

Önerilen başlangıç profili: 512² varsayılan; 1K kalite doğrulaması; 2K yalnız benchmark/uyumlu sistemde; 4K ilk milestone kapsamı dışında. Tek 2048² RGBA8 map yaklaşık 16 MiB ham piksel belleği, 4096² ise yaklaşık 64 MiB tutar. Bu yalnızca tek kopya hesabıdır: CPU bitmap, mipmap, GPU texture, exporter buffer ve undo asset’leri ek kopyalar oluşturabilir. MR map’i packed tutmak harita sayısını azaltır. Job sırasında model, raster buffer, GPU staging ve AI activations ayrı ölçülmeli; iş sonunda worker process kapanmalı veya explicit cleanup yapmalı, Three.js texture dispose edilmeli, thumbnail/object URL serbest bırakılmalı.

Hunyuan Paint’in resmi 2.0/2.1 VRAM sayıları 12 GB karta sığmadığından, mevcut RTX 4070’de ilk M08 milestone’ları UV ve non-AI bake/preview/storage/export üzerine kurulmalı. Yerel AI paint’i ancak gerçek 12GB benchmark ile (çözünürlük/view count, peak memory, offload etkisi, OOM recovery) veya en az resmi gereksinimi sağlayan GPU’da hedeflenmeli. 32 GB RAM, CPU tarafında mesh/image buffer ve 512–2K map işlemlerine yardımcı olur; GPU modelini tek başına mümkün kılmaz. Görevler JobManager’ın tek çalışan job, iptal ve aşama progress davranışını sürdürmeli; sahte yüzde yerine `UV analizi`, `Atlas açılıyor`, `Map’ler üretiliyor`, `GLB doğrulanıyor` gibi gerçek aşamalar gösterilmeli.

## M08 yol haritası

| Milestone | Amaç ve ana bileşenler | Bağımlılıklar | Test / başarı koşulu | Zorluk |
|---|---|---|---|---|
| M08-02 — UV/worker feasibility | CPython 3.10 x64 xatlas wheel provenance, Windows policy, JobManager worker protokolü; küçük sabit mesh fixture üzerinde unwrap prototipi. | Ayrı, pinli texture-worker dependency seti; Hunyuan shape venv değiştirilmez. | Uygun mesh’te 0–1 UV, degenerate/collision kontrolü, attribute/seam mapping doğruluğu, cancel ve temiz hata. | Orta |
| M08-03 — UV analysis & unwrap | Mesh UV paneli, analiz raporu, unwrap/atlas resolution-padding ayarları ve yeni mesh snapshot. | M08-02 başarılı. | Fixture GLB round-trip; seam sonrası normals/material/transform korunması; kullanıcıya UV görünümü ve invalid input hata yönetimi. | Yüksek |
| M08-04 — PBR asset foundation & non-AI bake | Map asset şeması, base color aktarım deneyi, geometry normal/AO ve nötr MR üretimi; texture preview. | M08-03, renk uzayı ve map schema kararı. | Her map ölçüsü/hash/kanalı doğru; seams/padding; mevcut 4070’de VRAM gerektirmeyen işlemler; kaynak GLB untouched. | Yüksek |
| M08-05 — Three.js material/undo integration | PBR texture slot’ları, preview ve M07 ortak Undo/Redo asset referansları. | M08-04 asset lifecycle. | Apply/undo/redo/dispose, shared material, model switch ve GL renderer context senaryoları. | Yüksek |
| M08-06 — `.my3d` persistence | Manifest/map hashleri, güvenli arşiv okuma/yazma ve eski projelerle uyum. | Varlık şeması, M06 archive policy. | Save/open/move, bozuk/eksik asset, boyut/ZIP sınırı, v1/v2 fixture uyumu. | Orta-yüksek |
| M08-07 — GLB texture export | GLTFExporter üzerinden GLB içine map embed, reload ve QC kontrolü. | M08-05/06, Electron/Chromium canvas export. | Birden çok material/map, UV1/AO, transparency, color space, tekrar yükleme ve sahne immutability round-trip. | Yüksek |
| M08-08 — AI texture provider benchmark/integration | Hunyuan Paint veya model/servis adapter’ı; capability check, separate environment, VRAM gate. | PBR asset/output contract; uyumlu VRAM cihazına erişim. | Gerçek inference, lisans/checkpoint, peak VRAM/süre, seam ve PBR kalite değerlendirme; 12GB OOM olursa kontrollü bloke. | Çok yüksek |
| M08-09 — Release readiness | Uçtan uca UI, iptal, retry, kaynak temizliği, format/limit ve kullanıcı dokümantasyonu. | Önceki milestone’lar. | Gerçek Electron masaüstü; generate→preview→undo→save/reopen→export→reload; M04/M06 regresyonu yok. | Orta-yüksek |

### Kesin kabul ölçütleri (M08-02 için)

1. Başarılı ve başarısız UV unwrap fixture’ları gerçek CPython 3.10 x64 worker’da çalışır; bağımlılık sürümü ve wheel kaynağı raporlanır.
2. UV koordinatları sonlu, 0–1 aralığında; degenerate yüz/atlas çakışması ölçümleri raporlanır.
3. xatlas’ın seam yüzünden eklediği/reindex ettiği vertex’lerde pozisyon, normal, renk, indeks ve material grupları referans fixture ile doğrulanır.
4. Worker progress/iptal/exit/error mevcut JobManager sözleşmesini izler; Hunyuan shape ortamı ve M04 QC değişmez.
5. Henüz AI texture üretimi veya UI vaat edilmez. 12GB üzerinde Hunyuan Paint’in kapasitesi ayrı gerçek VRAM testi olmadan destekleniyor ilan edilmez.

## Riskler ve teknik kararlar

| Risk | Etki | Önerilen karar |
|---|---|---|
| Vertex color’ın texture atlası sanılması | Kullanıcı yanlış kalite/çıktı beklentisi | Mevcut “palette” davranışını yalnız vertex-color olarak adlandır; swatch’ı map preview diye sunma. |
| xatlas native binding dağıtımı | Windows policy veya ABI kaynaklı kurulum hatası | Ayrı, sürümlü/pinli CPython 3.10 worker; hash/provenance, temiz makine kurulum testi ve kaynak build fallback’i ayrı ele al. |
| Seam’lerde bozuk attribute eşlemesi | Mesh normali/renk/topoloji bozulur | `vmapping`/index mapping ile tüm attribute’ları taşı; manifold ve birden çok primitive fixture ekle. |
| Paint VRAM yetersizliği | OOM/worker crash ve UI kilitlenmesi | Resmi gereksinimlere göre 12GB cihazı Paint desteği için BLOCKED tut; capability kontrolü ve cancel/recovery. |
| Harita renk uzayı/kanal hataları | Dış GLB’de yanlış görünüm | glTF packed MR ve color-space kurallarını tek serializer testinde doğrula. |
| `.my3d` arşiv limiti | Texture seti kaydedilemiyor veya aşırı RAM | Limitleri sınırsız kaldırma; tek GLB asset seçeneği, bounded streaming ve gelecekte format sürüm kararı. |
| Undo/cache bellek sızıntısı | Uzun oturumda RAM/VRAM artışı | History’de blob kopyalama yerine hash’li asset referansı ve ölçülü retain/release. |
| M07 exporter texture serialization belirsizliği | GLB texture map’leri kaybolabilir | Browser/Electron’da GLTFExporter→GLTFLoader round-trip M08-07 çıkış kapısı. |

**Mimari karar:** şekil üretimini, UV unwrap’ı ve PBR paint’i bağımsız ama JobManager ile orkestre edilen worker aşamaları olarak tut. İlk gerçek deliverable, güvenilir UV + küçük texture setinin material/preview/project/export üzerinden kayıpsız dolaşmasıdır. Yüksek VRAM isteyen AI paint’i bu veri hattının arkasına adapter olarak ekle; mevcut Python/Hunyuan shape runtime’ını değiştirme.

## Test ve doğrulama kapsamı

Bu görev salt okunur kod/ortam incelemesi ve rapor yazımıdır. Typecheck, test paketi ve build çalıştırılmadı; kaynak kod değiştirilmedi. Kontrol edilenler: branch/HEAD/status, kaynak araması ve okuması, proje arşiv belgeleri/limitleri, mevcut `runtime/hunyuan3d` Python sürümü ve `xatlas` import keşfi. Bu rapordaki AI texture performansı tasarım değerlendirmesidir; gerçek paint inference/VRAM ölçümü yapılmadı.

## Kaynaklar

- [Tencent Hunyuan3D-2 README](https://github.com/Tencent-Hunyuan/Hunyuan3D-2)
- [Tencent Hunyuan3D-2.1](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1)
- [Hunyuan3D-2.1 Paint README](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/hy3dpaint/README.md)
- [xatlas C++ kütüphanesi](https://github.com/jpcy/xatlas)
- [xatlas Python binding](https://github.com/mworchel/xatlas-python)
- [xatlas PyPI (CPython 3.10 Windows wheel)](https://pypi.org/project/xatlas/)
- [Khronos glTF 2.0 Specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)
- [Three.js MeshStandardMaterial](https://threejs.org/docs/pages/MeshStandardMaterial.html)
- [Three.js GLTFExporter](https://threejs.org/docs/pages/GLTFExporter.html)
