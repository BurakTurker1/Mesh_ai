# M04 — Model Kalite Kontrolü: Teknik Tasarım

**Durum:** Tasarım referansı; M04-Core ve M04-Integration sınırlı GLB analiz akışı uygulanmıştır. Açık sınırlamalar [QUALITY_CONTROL.md](QUALITY_CONTROL.md) içindedir.
**Başlangıç checkpoint'i:** `feature/m03-persistent-job-manager`, `049452187e3cd23facdba167cdc94e0117847a36`.

## 1. Amaç ve kapsam

M04, Mesh AI içinde analiz için seçilmiş/üretilmiş bir 3B varlığın ölçülebilir geometri, topoloji, normal ve materyal/UV durumunu açıklanabilir bulgularla raporlar. İlk sürüm mevcut ve doğrulanmış uygulama akışı olan **GLB** ile sınırlıdır. Kalite analizi onarım yapmaz, kaynak mesh'i değiştirmez ve yalnız bir skorla “iyi/kötü model” kararı vermez.

İlk sürüm genel amaçlı format içe aktarma sistemi geliştirmeyi gerektirmez. Kaynak olarak M02/M03 proje içindeki main process tarafından doğrulanmış GLB kullanılabilir. Kullanıcıdan bağımsız GLB seçerek analiz başlatma ayrıca ürün kararıdır; eklenirse işletim sistemi dosya seçicisi ve main-process yetkilendirmesi gerekir. GLTF JSON, OBJ ve STL ilk sürümde **desteklenmiyor** olarak raporlanır.

## 2. Bugünkü mimari ve mevcut sınırlamalar

- `src/Viewport.tsx` Three.js `GLTFLoader` ile `.glb` baytlarını okur, sahneye koyar, bounding box ile önizleme ölçeği/merkezini ayarlar ve üçgen sayısını yaklaşık gösterir. Bu bir QC parser/raporlayıcısı değildir.
- `electron/main.ts` geometri üretimi sonrasında inline Python `trimesh` betiği çalıştırır. Mevcut rapor vertex, face ve watertight değerlerini toplar; 70 tabanlı sabit bir geometri puanı üretir. Bu skor ölçüm temelli genel kalite kararı için yeterli değildir. TripoSR içindeki benzer kod M03 executor'ının etkin görev akışına bağlı değildir.
- `electron/security.ts` GLB başlığı, uzantı, kanonik yol ve depolama kökünü doğrular. `model:read` library içindeki `.glb` dosyalarını en çok 100 MiB ile okur; bazı main-process model kopyalama/dönüştürme işlemleri 512 MiB sınırına kadar okuyabilir.
- `electron/worker-manager.ts` `shell:false`, sabit `cwd`, abort, timeout, 1 MiB toplam stdout/stderr sınırı ve 32 KiB satır sınırı uygular. `src/job-types.ts` tek completion `result` JSON'unu 16 KiB ile sınırlar. `JobManager` sonuçları 1 MiB ile ve depoyu 32 MiB ile sınırlar.
- Python kurulum betikleri `trimesh`, `pygltflib` ve NumPy içerir. Bunlar mevcut ortamda kurulu kabul edilmemeli; Hunyuan kurulum betiği `runtime/hunyuan3d`, main process ise Hunyuan çağrısı için `runtime/triposr` Python yolunu kullanıyor. M04 runtime önkoşulları ve bu yol eşleşmesi uygulama başlamadan netleştirilmelidir.

## 3. Önerilen bileşenler ve akış

1. **Asset resolver (Electron main):** Renderer yalnız opak `assetId` ve analiz profili gönderir. Main process asset'i etkin proje oturumu/sahiplik kapsamından bulur; `projectId`, renderer dosya yolu veya renderer `projectScopeId` yetki kaynağı olmaz.
2. **Kaynak sabitleme:** Main process asset yolunu kök/uzantı/tür/boyut kontrollerinden geçirir, tek dosya tanıtıcısından bounded read/hash yapar. Analiz worker'ına dosya yolunu değil, main tarafından oluşturulan özel geçici snapshot yolunu verir. Snapshot tamamlanınca silinir. Analiz sırasında kaynak dosyanın değişmesi hash/stat denetimiyle başarısız olmalıdır.
3. **Quality worker:** Yeni M03 türü `model-quality` için main tarafından belirlenen executable/argüman/cwd kullanır. İlk analiz parser'ı GLB sınırları içinde çalışır. Worker güven sınırı değildir; girdi ve çıktı yeniden doğrulanır.
4. **Analyzer:** Geometri/topoloji ile materyal/UV/texture katmanları aynı parse sonucunu kullanır fakat ayrı değerlendirilir. Her ölçüm `measured`, `not_applicable`, `unsupported` veya `failed` olarak işaretlenir. Hesaplanamayan sayı `0` veya tahmin olarak sunulmaz.
5. **Persistent result:** Sonuç M03 job kaydında kalıcıdır. Job ID, analysis ID olarak kullanılabilir; tekrar analiz yeni UUID/job alır. UI küçük, doğrulanmış özeti alır; geometri dizileri veya ham dosya baytları IPC'ye gönderilmez.

### 3.1 Yetkilendirme ve proje kopyaları

Main process'in aktif proje session'ı `projectScopeId` sağlar. `assetId → canonical path + source hash + projectScopeId + origin` eşlemesi main process'te tutulur veya güvenli depoda saklanır. Renderer sadece `assetId` gönderir. Main, analiz/retry/sonuç erişiminde aktif scope ile kaydın scope'unu karşılaştırır ve kaynak hash'ini tekrar doğrular.

İki farklı `.my3d` dosyası aynı mantıksal `projectId` değerine sahip olsa da `ProjectOwnershipRepository` farklı dosya sahipliği kapsamı üretir. Sonuç erişimi yalnız `projectId` ile değil `projectScopeId` ve asset sahipliğiyle yapılır. Save As başka dosyaya yapıldığında yeni scope yeni asset/analiz geçmişi alır; eski dosyanın işi taşınmaz. Scope belirsiz legacy işlere QC sonucu iliştirilmez.

## 4. Veri modelleri

TypeScript ve Python arasında sürümlü JSON sözleşmesi kullanılsın. Python `snake_case` iç yapısı protokol sınırında TypeScript `camelCase` biçimine normalize edilebilir; iki şema tek bir sürüm numarasıyla uyumlu tutulmalıdır.

```ts
type MetricState = 'measured' | 'not_applicable' | 'unsupported' | 'failed';
type Metric<T> = { value: T | null; state: MetricState; unit?: string; method?: string };
type QualitySeverity = 'info' | 'warning' | 'error' | 'critical';
type QualityCategory = 'Geometry' | 'Topology' | 'Normals' | 'UV' | 'Materials' | 'Textures' | 'FileIntegrity';

type QualityFinding = {
  code: string; category: QualityCategory; severity: QualitySeverity;
  title: string; description: string;
  affectedElementCount: number; affectedElementIds: string[]; // capped sample, not full mesh arrays
  suggestedAction: string; isAutomaticallyRepairable: boolean;
};

type QualityAnalysis = {
  schemaVersion: 1; analysisId: string; projectScopeId: string; assetId: string;
  sourceFormat: 'glb'; sourceHash: string; analysisProfile: string;
  analyzerVersion: string; parserVersion: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt?: string; completedAt?: string;
  modelStatistics: Record<string, Metric<number | number[]>>;
  findings: QualityFinding[];
  summary: { completeness: 'complete' | 'partial'; severityCounts: Record<QualitySeverity, number>;
    domainScores: Record<string, number | null>; overallScore: number | null; scoreCoveragePercent: number };
};
```

`projectScopeId` iç depolama/IPC yetki bağlamıdır; renderer'a verilen `JobSummary` veya UI props'larına dahil edilmez. Worker çıktısından gelen scope, asset ID, source hash ve job ID main process'te beklenen değerle eşleşmeden kabul edilmez. Önerilen iş girdisi `{ assetId, sourceFormat: 'glb', sourceHash, analysisProfile }` şeklindedir; path ve scope yoktur. M04 v1'de `isAutomaticallyRepairable` her bulguda `false` olur; alan ileride açıkça desteklenen onarımlar için boolean kalır.

Örnek metric anahtarları: `vertexCount`, `edgeCount`, `faceCount`, `triangleCount`, `boundingBoxMin`, `boundingBoxMax`, `dimensions`, `degenerateFaceCount`, `duplicateVertexCount`, `duplicateFaceCount`, `connectedComponentCount`, `boundaryEdgeCount`, `nonManifoldEdgeCount`, `invalidNormalCount`, `uvPrimitiveCount`, `uvInvalidCoordinateCount`, `materialCount`, `textureReferenceCount`, `missingTextureCount`.

## 5. Geometri ve topoloji ölçümleri

İlk profil GLB mesh primitiflerinin triangle geometri modu ile sınırlıdır. Sayımlar primitive/mesh kimliğini korur; farklı primitive'lerin aynı koordinatları otomatik birleştirilmez. Sahne instance transform'ları bounding box'a uygulanır. Desteklenmeyen primitive modu varsa ilgili ölçümler `unsupported`, analiz `partial` olur.

| Ölçüm | Tanım ve hesaplama | Format/kapsam | Hata/eksik veri | Test yaklaşımı |
|---|---|---|---|---|
| Vertex | Analiz edilen primitive accessor'larındaki position elemanı sayısı; geometrik weld yapılmaz. | GLB triangle primitive | Eksik, yanlış tipli, bounds dışı accessor: parse hatası. | Bilinen küp ve primitive birleştirme fixture'ı. |
| Edge | Primitive içinde üçgen indekslerinden oluşturulan benzersiz, sırasız vertex-index çifti sayısı. | GLB triangle primitive | Bozuk indeks veya unsupported primitive: parse/partial. | Küpte 18; açık karede 5 edge bekle. |
| Face | Kaynak üçgen yüz kayıtlarının sayısı. | Üçgen listeleri için GLB | GLB primitive triangle değilse desteklenmiyor. | Küpte 12, tek üçgende 1. |
| Triangle | Çizilecek üçgen sayısı; ilk profil yalnız triangle listelerini ölçer, dolayısıyla faceCount ile aynıdır. | GLB triangle list | Strip/fan için parser genişletilene kadar `unsupported`; sessiz tahmin yok. | Bilinen indeks dizileri ve mod sınırları. |
| Bounding box / dimensions | Tüm analiz edilen instance vertex'lerinin world transform uygulanmış min/max koordinatları ve `max-min`; birim GLB koordinat birimidir. | GLB sahne + mesh | Boş mesh, NaN/Infinity koordinat veya geçersiz transform: failed/empty finding. | Bilinen eksen boyutlu model, negatif transform ve boş mesh. |
| Degenerate face | Üç vertex pozisyonundan hesaplanan üçgen alanı, profile toleransı `epsilonArea` altında olan yüz. Tolerans profile sürümünde sabitlenir. | GLB triangle list | Non-finite vertex önce FileIntegrity/Geometry parse bulgusu; alan hesaplanamazsa failed. | Collinear ve aynı konumlu vertex fixture'ı. |
| Duplicate vertex | Aynı primitive'de tam eşleşen position değerli farklı indekslerin sayısı; yalnız aday sayımıdır, weld yapılmaz. | GLB primitive pozisyonları | Toleranslı eşleştirme ilk sürümde yok; UV/normal seam'leri otomatik hata sayılmaz. | Tekrarlı position ve seam fixture'ı; seam korunmalı. |
| Duplicate face | Aynı primitive'de aynı üç indeks kümesini kullanan yüz tekrarı; winding normalize edilerek karşılaştırılır. | GLB triangle list | Farklı primitive'ler arası duplicate yüz ilk sürümde hesaplanmaz. | Aynı yüzün ters winding ile yinelendiği fixture. |
| Connected components | Degenerate olmayan üçgenlerin edge adjacency grafında bağlı bileşen sayısı; primitive sınırları arasında vertex welding yok. | GLB triangle list | Bozuk indeksler parse hatası; boş mesh için N/A + `GEO_EMPTY_MESH`. | Ayrık iki küp ve tek bağlı küp. |
| Boundary edges | Geçerli yüzler içinde tek incident yüzü bulunan benzersiz kenar sayısı. | GLB triangle list | Degenerate yüzlerin dışarı alınması raporda açıklanır. | Açık karede 4; kapalı küpte 0. |
| Non-manifold edges | Geçerli yüzler içinde ikiden fazla incident yüze sahip edge sayısı. | GLB triangle list | Non-orientable/winding sorunları ayrı ölçüm değilse unsupported olarak belirtilir. | Üç yüzün ortak kenarı fixture'ı. |
| Invalid normals | Normal accessor değerleri non-finite, uzunluğu sıfıra yakın veya profile toleransına göre unit-length değilse hatalı eleman sayısı. Kaynak normal değiştirilmez. | GLB NORMAL attribute | Normal attribute bulunmaması “eksik” bulgusudur; invalid count 0 diye gösterilmez. | Zero, NaN, non-unit ve geçerli vektörler. |

Eşikler profile sürümünde tanımlanmalı ve rapora yazılmalıdır. Face/edge/vertex numaraları import parser'ının indeks uzayı içindir; UI seçim/highlight desteği yoksa ID'ler yalnız tanı bilgisi olarak gösterilir.

## 6. UV, material ve texture katmanı

Geometri sonuçlarından ayrı bir alt rapor oluşturulur. GLB'nin JSON chunk'ındaki mesh primitive/material/image/texture bağlantıları ve BIN chunk'ındaki `bufferView` sınırları incelenir.

- Her material kullanan primitive için `TEXCOORD_0` varlığı; texture kullanan ama koordinatı olmayan primitive `UV_MISSING_REQUIRED` bulgusu alır. Texture gerektirmeyen vertex-color/geometri için UV yokluğu otomatik hata değildir.
- UV accessor bileşen tipi, count/erişim sınırları ve finite koordinatlar doğrulanır. Sınır dışı değerler ayrı profile kuralı olmadan wrap/clamp hatası sayılmaz.
- Material slot, texture ve image indeksleri GLB JSON referans zincirinde doğrulanır; geçersiz indeks `MAT_INVALID_REFERENCE` veya `TEX_INVALID_REFERENCE` üretir.
- GLB içindeki embedded `bufferView` image için offset/length BIN chunk sınırında denetlenir; MIME türü ve imza eşleşmesi desteklenen türlerde kontrol edilir.
- GLB'de dış URI ile belirtilen texture dosyası için filesystem yolu çözülmez ve okunmaz. `TEX_EXTERNAL_REFERENCE` ile `unsupported`/partial bildirilir. `data:` URI kullanımı yalnızca encoded ve decoded byte limitleriyle açıkça desteklenirse kabul edilir; aksi halde unsupported.
- Eksik texture dosyası kontrolü yalnız doğrulanmış ve sınırlı bir URI çözümleme politikasında yapılabilir. İlk sürüm dış URI'ları açmadığı için “mevcut” olduklarını iddia etmez.
- Unsupported PBR extension'lar `MAT_UNSUPPORTED_FEATURE` ile listelenir; başarı gibi değerlendirilmez.

## 7. Bulgular ve deterministiklik

Her bulgu `code`, `category`, `severity`, `title`, `description`, `affectedElementCount`, `affectedElementIds`, `suggestedAction`, `isAutomaticallyRepairable` taşır. İlk M04 sürümünde otomatik onarım yoktur ve `isAutomaticallyRepairable` her zaman `false` olur.

Örnek kararlı kodlar: `FILE_GLB_INVALID_HEADER`, `FILE_GLB_TRUNCATED`, `FILE_UNSUPPORTED_FORMAT`, `FILE_ACCESSOR_OUT_OF_BOUNDS`, `GEO_EMPTY_MESH`, `GEO_DEGENERATE_FACE`, `GEO_DUPLICATE_VERTEX_CANDIDATE`, `GEO_DUPLICATE_FACE`, `GEO_MULTIPLE_COMPONENTS`, `TOPO_BOUNDARY_EDGE`, `TOPO_NON_MANIFOLD_EDGE`, `NORMAL_INVALID`, `UV_MISSING_REQUIRED`, `UV_INVALID_COORDINATE`, `MAT_INVALID_REFERENCE`, `MAT_UNSUPPORTED_FEATURE`, `TEX_INVALID_REFERENCE`, `TEX_EXTERNAL_REFERENCE`.

Aynı `sourceHash + analysisProfile + analyzerVersion + parserVersion` aynı sayımları ve sıralanmış bulguları üretmelidir. Timestamp, temporary path veya işlem sırası bulgu kimliğine/karşılaştırma hash'ine katılmaz. Eleman kimlikleri primitive namespace'i ve sabit indeks üzerinden kurulur. Her bulgu için tüm indeks listesi saklanmaz; tam sayı sayacı ve sınırlı örnek listesi döner.

## 8. Puanlama

Bugünkü sabit 70 tabanlı yaklaşım kaldırılmalıdır. İlk kullanıcı sürümünde **tek başarı/başarısızlık puanı yerine alan puanları ve kapsama yüzdesi** önerilir. Her check sonucu `pass`, `warning`, `fail` veya `not_evaluated` olur; ağırlıklar profile'da belgelenir:

| Alan | Önerilen ağırlık |
|---|---:|
| Geometry | 30 |
| Topology | 30 |
| Normals | 15 |
| UV | 10 |
| Materials / Textures | 15 |

Uygulanabilir check'lerde `pass=1`, `warning=0.5`, `fail=0`; alan puanı = uygulanabilir check ağırlıklı puan toplamı / uygulanabilir ağırlık toplamı × 100. `not_evaluated` kontroller paydaya girmez; onların ağırlığı `scoreCoveragePercent` içinde eksik kapsam olarak görünür. Uygulanabilir check yoksa alan puanı `null` olur. `critical` bulgu varsa genel gösterge ne olursa olsun sonuç “Geçti” olamaz. Bilgi bulgusu puanı düşürmez ama sayıma katılır.

Karşılaştırma: (a) yalnız severity bulguları en açıklanabilir seçenektir ama özet karşılaştırma zayıftır; (b) tek weighted score kolay okunur ama sorunları saklar; (c) alan puanları + kapsama + severity sayıları daha dengelidir. Öneri (c); puanlar ölçüm profiline göre bilgilendiricidir, evrensel üretim/onarım sertifikası değildir. Kalibrasyon fixture eşikleriyle tamamlanmadan M04 UI'da sayısal puan “kalite geçti” hükmü verilmemelidir.

## 9. Kaynak ve süreç limitleri

İlk limitler konservatif başlangıç değerleridir; gerçekçi ve adversarial fixture benchmark'larında Windows runtime doğrulanmadan artırılmamalıdır.

| Kaynak | M04 başlangıç sınırı | Gerekçe / davranış |
|---|---:|---|
| GLB dosya | 100 MiB | `model:read` üst sınırıyla uyumlu; 512 MiB kullanılan kopyalama yollarını QC parser'ına taşımayın. Önce main-process stat ve sınırlı snapshot read. |
| Vertex | 500.000 | Parser allocation öncesi mümkün olduğunca accessor count doğrula; aşımda parse/analiz durur, `RESOURCE_VERTEX_LIMIT`. |
| Triangle | 1.000.000 | İndeks/adacency tabloları dosyadan çok bellek tüketebilir; aşımda aynı güvenli ret. |
| Parse zamanı | 45 saniye | GLB container/accessor parse için ayrı süre. |
| Analiz zamanı | 60 saniye | Topoloji ve UV/material kontrolü. |
| Toplam job zamanı | 120 saniye | Worker timeout; iş failed olur ve süreç sonlandırılır. |
| Worker stdout | mevcut 1 MiB | Ham geometri yazdırılmaz; kontrol dışı çıktı limiti aşarsa fail. |
| Protocol completion JSON | mevcut 16 KiB | Worker result'i max 12 KiB hedefle; findings tür bazında aggregate, affected ID sample en çok 8. Fazlası kesilerek başarılı gösterilmez, `WORKER_OUTPUT_LIMIT` ile fail. |
| Persisted result / IPC | mevcut 1 MiB | Normal QC sonucu çok daha küçük tutulur; schema ve boyut main process'te tekrar doğrulanır. |
| Bellek | başlangıç hedefi 1.5 GiB peak | Bu yalnız ölçülecek hedef/bütçedir. Mevcut WorkerManager hard memory cap uygulamıyor. Windows'ta Job Object/native limit geliştirilip test edilmeden sert sınır var denemez. |

Vertex/triangle tahminleri parse sonrasında değil, mümkün olan accessor metadata aşamasında denetlenmelidir. PNG/JPEG embedded texture decode yapılacaksa ayrıca image pixel limit gerekir; ilk sürümde tüm texture decode yerine sınırlı imza/MIME denetimi önerilir. Süre, bellek, bozuk accessor ve iptal sonrası temporary snapshot cleanup test edilmelidir.

## 10. UI

Mevcut Türkçe React iş/proje ekranı desenlerini kullanarak Quality Control görünümü eklenir. Seçilen asset ve analiz state, M03 job listesiyle güncellenir. Görünümde Vertex/Edge/Face/Triangle, boyutlar/birim, geometri/topoloji, normal, UV, material/texture, severity sayıları ve finding detayları yer alır. Her değer yanında `ölçüldü`, `uygulanamaz`, `desteklenmiyor` veya `hesaplanamadı` durumu gösterilir.

Progress, iptal ve retry M03 API'sinden gelir. “Yükleniyor” durumunda sonuç uydurulmaz; hata/unsupported durumları boş veya başarılı rapora dönüştürülmez. Sorunlu yüz/edge viewport'ta vurgulanması ilk sürüm kapsamı dışındadır; mevcut `Viewport` yalnız GLB'yi bütün halinde gösterebilir ve seçili mesh indekslerinden oluşan overlay yoktur.

## 11. Açık riskler ve önkoşullar

### M04-Core uygulama notu

`electron/quality-analysis.ts` tasarımdaki ilk GLB kapsamının bir alt kümesini uygular. Mevcut parser üçgen listeleri, scene transform'ları, temel geometri/topoloji, normal, UV ve temel materyal/texture bağlantılarını ölçer. Harici buffer/texture erişimi, sparse accessor ve texture raster decode desteklenmez. Skor kodda domain başına bulgu yok/info=100, warning=50, error/critical=0 şeklindedir; skor politikası ürün profili olarak ayrıca gözden geçirilmelidir. Context içindeki `projectScopeId` yalnız rapor metadatasıdır; main process yetkilendirmesi değildir. Kapsam ve sınırlar [QUALITY_CONTROL.md](QUALITY_CONTROL.md) içinde tutulur.

M04-Integration `model-quality` M03 job türünü ve main-owned resolver/IPC'yi ekler. Kaynak kapsamı yalnızca bu proje session'ındaki doğrulanmış completed geometry job GLB çıktılarıdır; bağımsız import/library asset'leri bu akışa bağlanmadı. CPU analizi worker thread'de yapılır, Windows Electron/asar worker başlatma ve gerçek app yaşam döngüsü doğrulaması Verification aşamasında yapılmalıdır. Mevcut UI rapor sunar; viewport vurgulaması indeks eşleşmesi kanıtlanmadığı için yoktur.

- `trimesh` ve `pygltflib` gerçek hedef runtime'da kurulu/sürümü sabitlenmiş değil; setup path/runtime uyuşmazlığı çözülmeli.
- Inline QC scriptleri test edilebilir ayrı analyzer modülü değildir. Kalite hesapları versioned module/worker'a taşınmalı.
- Mevcut Hunyuan GLB başlık kontrolü QC parser'ından önce file-size/accessor complexity limiti koymuyor.
- Windows child process için hard memory limit uygulanmış değil; zaman aşımı belleği sınırlamaz.
- Three.js'in renderer içindeki `GLTFLoader` parse adımı yalnız GLB'yi açabilse de resource exhaustion riski ve real Electron lifecycle henüz runtime integration test edilmedi.
- GLB external URI politikası, scene/instance/primitive sayım semantiği ve unsupported extension listesi kod öncesi sabitlenmelidir.



## M04-Verification update

The implementation and test outcomes are recorded in QUALITY_CONTROL.md. The Windows Electron app did not start (npm start exit code 1); its CLI version query terminated with 0x80000003. Therefore real Electron main/preload/renderer lifecycle and packaged ASAR worker loading remain unverified. The repository has no Electron Builder/ASAR packaging configuration, so the presence of dist-electron/quality-worker.js only confirms the local build output. The app requires conditional acceptance pending a Windows runtime smoke test.
